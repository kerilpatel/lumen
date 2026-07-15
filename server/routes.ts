import type { Express, Response } from "express";
import type { Server } from "node:http";
import rateLimit from "express-rate-limit";
import { chatRequestSchema, editRequestSchema } from "@shared/schema";
import { getProvider } from "./lib/providers";
import { checkClarification } from "./lib/providers/guardrail";
import type { ChatMessage, LLMProvider } from "./lib/providers/types";

// Interactive use (clicking Summarize/Edit, chatting) never comes close to this;
// it exists to stop a script from hammering the proxy or running up someone's
// provider bill via repeated large-image requests.
const aiLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

function fail(res: Response, status: number, message: string) {
  return res.status(status).json({ message });
}

function buildChatSystemPrompt(
  context: { selectedText?: string; fullDoc?: string; docTitle?: string },
  presetAction?: "summarize" | "qa",
  clarificationAnswers?: string[],
): string {
  const base =
    "You are Lumen — an editorial AI assistant embedded in a markdown document editor. Be precise, faithful to the source, and write in clean Markdown. Keep answers concise unless the user asks for depth. When the user asks about THIS document, ground every claim in the provided context block and quote short verbatim phrases where helpful. Never invent facts that aren't supported by the document or the conversation.";

  const preset =
    presetAction === "summarize"
      ? "\n\nThe user clicked the SUMMARIZE preset. Lead with a one-sentence TL;DR, then 3–6 bullet points of the key takeaways."
      : presetAction === "qa"
        ? "\n\nThe user clicked the Q&A preset. Answer questions using ONLY the document; if the answer isn't in the document, say so plainly."
        : "";

  const ctxParts: string[] = [];
  if (context.docTitle) ctxParts.push(`Document title: ${context.docTitle}`);
  if (context.selectedText && context.selectedText.trim().length > 0) {
    ctxParts.push(
      `Selected text (${context.selectedText.length} chars):\n"""\n${context.selectedText.slice(0, 4000)}${
        context.selectedText.length > 4000 ? "\n…[truncated]" : ""
      }\n"""`,
    );
  }
  if (context.fullDoc && context.fullDoc.trim().length > 0) {
    ctxParts.push(
      `Full document:\n"""\n${context.fullDoc.slice(0, 12000)}${
        context.fullDoc.length > 12000 ? "\n…[truncated]" : ""
      }\n"""`,
    );
  }
  const ctx = ctxParts.length > 0 ? `\n\n--- DOCUMENT CONTEXT ---\n${ctxParts.join("\n\n")}\n--- END CONTEXT ---` : "";

  const clarif =
    clarificationAnswers && clarificationAnswers.filter((a) => a.trim()).length > 0
      ? `\n\nUser clarifications:\n${clarificationAnswers.map((a, i) => `${i + 1}. ${a}`).join("\n")}`
      : "";

  return base + preset + ctx + clarif;
}

const EDIT_SYSTEM = `You are an editor. Return ONLY the complete updated document body in Markdown. No preamble, no explanation, no code fences, no surrounding quotes. The output you produce will REPLACE the current document verbatim. Preserve the author's voice unless the instruction explicitly asks you to change tone. Keep the structure clean (proper headings, lists, paragraphs).`;

function buildEditUserPrompt(
  instruction: string,
  currentDoc: string,
  docTitle: string | undefined,
  clarificationAnswers?: string[],
): string {
  const clarif =
    clarificationAnswers && clarificationAnswers.filter((a) => a.trim()).length > 0
      ? `\n\nClarifications from the author:\n${clarificationAnswers.map((a, i) => `${i + 1}. ${a}`).join("\n")}`
      : "";
  return `Instruction: ${instruction}${clarif}

${docTitle ? `Document title: ${docTitle}\n` : ""}Current document body (Markdown):
"""
${currentDoc}
"""

Return ONLY the rewritten document body in Markdown. Nothing else.`;
}

function stripCodeFence(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("```")) {
    s = s.replace(/^```(?:markdown|md)?\s*\n?/i, "");
    s = s.replace(/\n?```\s*$/i, "");
  }
  return s.trim();
}

function instantiateProvider(
  res: Response,
  creds: { provider: "openai" | "anthropic"; apiKey: string; model: string },
): LLMProvider | null {
  try {
    return getProvider(creds.provider, creds.apiKey, creds.model);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to initialize provider";
    fail(res, 500, message);
    return null;
  }
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  // ---------- AI Chat ----------
  app.post("/api/ai/chat", aiLimiter, async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    const { messages, context, presetAction, clarificationAnswers, creds } = parsed.data;

    const provider = instantiateProvider(res, creds);
    if (!provider) return;

    const latestUser = [...messages].reverse().find((m) => m.role === "user");
    const latestUserContent = latestUser?.content ?? "";
    const hasSelection = Boolean(context.selectedText && context.selectedText.trim().length > 0);

    // Guardrail — intent-based, only on first turn (no clarif answers yet).
    if (!clarificationAnswers || clarificationAnswers.length === 0) {
      try {
        const check = await checkClarification({
          latestUserMessage: latestUserContent,
          presetAction,
          hasSelection,
          fullDocLength: (context.fullDoc ?? "").length,
          provider,
        });
        if (check.needsClarification) {
          return res.json({ needsClarification: true, questions: check.questions });
        }
      } catch (err) {
        console.warn("Guardrail soft-failed:", err);
      }
    }

    const sys = buildChatSystemPrompt(context, presetAction, clarificationAnswers);

    const chatMessages: ChatMessage[] = [
      { role: "system", content: sys },
      ...messages.map((m) => ({
        role: m.role,
        content: m.content,
        images: m.images,
      })),
    ];

    try {
      const result = await provider.chat(chatMessages, {
        temperature: 0.4,
        maxTokens: 1500,
      });
      return res.json({ result });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Chat failed";
      return fail(res, 500, message);
    }
  });

  // ---------- AI Edit (whole-document rewrite with diff preview) ----------
  app.post("/api/ai/edit", aiLimiter, async (req, res) => {
    const parsed = editRequestSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    const { instruction, currentDoc, docTitle, images, clarificationAnswers, creds } = parsed.data;

    const provider = instantiateProvider(res, creds);
    if (!provider) return;

    // Guardrail — forced on edit mode (content overwrite), skipped if user already answered clarifications.
    if (!clarificationAnswers || clarificationAnswers.length === 0) {
      try {
        const check = await checkClarification({
          latestUserMessage: instruction,
          presetAction: undefined,
          hasSelection: false,
          fullDocLength: currentDoc.length,
          provider,
        });
        if (check.needsClarification) {
          return res.json({ needsClarification: true, questions: check.questions });
        }
      } catch (err) {
        console.warn("Edit guardrail soft-failed:", err);
      }
    }

    const userPrompt = buildEditUserPrompt(instruction, currentDoc, docTitle, clarificationAnswers);

    const editMessages: ChatMessage[] = [
      { role: "system", content: EDIT_SYSTEM },
      {
        role: "user",
        content: userPrompt,
        images: images && images.length > 0 ? images : undefined,
      },
    ];

    try {
      const raw = await provider.chat(editMessages, {
        temperature: 0.3,
        maxTokens: 4000,
      });
      const newContent = stripCodeFence(raw);
      return res.json({ newContent });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Edit failed";
      return fail(res, 500, message);
    }
  });

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  return httpServer;
}
