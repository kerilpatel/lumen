import type { Express, Request, Response } from "express";
import type { Server } from "node:http";
import { storage } from "./storage";
import {
  insertFolderSchema,
  updateFolderSchema,
  insertDocumentSchema,
  updateDocumentSchema,
  updateSettingsSchema,
  chatRequestSchema,
} from "@shared/schema";
import { getProvider } from "./lib/providers";
import { checkClarification } from "./lib/providers/guardrail";
import type { ChatMessage } from "./lib/providers/types";

function fail(res: Response, status: number, message: string) {
  return res.status(status).json({ message });
}

function buildSystemPrompt(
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

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  // ---------- Folders ----------
  app.get("/api/folders", async (_req, res) => {
    res.json(await storage.listFolders());
  });

  app.post("/api/folders", async (req, res) => {
    const parsed = insertFolderSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    res.json(await storage.createFolder(parsed.data));
  });

  app.patch("/api/folders/:id", async (req, res) => {
    const parsed = updateFolderSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    const updated = await storage.updateFolder(req.params.id, parsed.data);
    if (!updated) return fail(res, 404, "Folder not found");
    res.json(updated);
  });

  app.delete("/api/folders/:id", async (req, res) => {
    await storage.deleteFolder(req.params.id);
    res.json({ ok: true });
  });

  // ---------- Documents ----------
  app.get("/api/documents", async (req: Request, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q.length > 0) {
      return res.json(await storage.searchDocuments(q));
    }
    let folderId: string | null | undefined = undefined;
    if (typeof req.query.folderId === "string") {
      folderId = req.query.folderId === "" || req.query.folderId === "null" ? null : req.query.folderId;
    }
    res.json(await storage.listDocuments(folderId));
  });

  app.get("/api/documents/:id", async (req, res) => {
    const doc = await storage.getDocument(req.params.id);
    if (!doc) return fail(res, 404, "Document not found");
    res.json(doc);
  });

  app.post("/api/documents", async (req, res) => {
    const parsed = insertDocumentSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    res.json(await storage.createDocument(parsed.data));
  });

  app.patch("/api/documents/:id", async (req, res) => {
    const parsed = updateDocumentSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    const updated = await storage.updateDocument(req.params.id, parsed.data);
    if (!updated) return fail(res, 404, "Document not found");
    res.json(updated);
  });

  app.delete("/api/documents/:id", async (req, res) => {
    await storage.deleteDocument(req.params.id);
    res.json({ ok: true });
  });

  // ---------- Settings ----------
  app.get("/api/settings", async (_req, res) => {
    const s = await storage.getSettings();
    // Return a "has key" flag for UX without exposing keys to network logs
    res.json({
      ...s,
      hasOpenaiKey: Boolean(s.openaiKey && s.openaiKey.length > 0),
      hasAnthropicKey: Boolean(s.anthropicKey && s.anthropicKey.length > 0),
    });
  });

  app.put("/api/settings", async (req, res) => {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    const updated = await storage.updateSettings(parsed.data);
    res.json({
      ...updated,
      hasOpenaiKey: Boolean(updated.openaiKey && updated.openaiKey.length > 0),
      hasAnthropicKey: Boolean(updated.anthropicKey && updated.anthropicKey.length > 0),
    });
  });

  // ---------- AI Chat ----------
  app.post("/api/ai/chat", async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.message);
    const { messages, context, presetAction, clarificationAnswers } = parsed.data;

    const settings = await storage.getSettings();
    const providerName = settings.preferredProvider as "openai" | "anthropic";
    const apiKey = providerName === "openai" ? settings.openaiKey : settings.anthropicKey;
    if (!apiKey) {
      return fail(
        res,
        400,
        `No API key configured for ${providerName}. Add your key in Settings.`,
      );
    }

    let provider;
    try {
      provider = getProvider(providerName, apiKey, settings.preferredModel);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to initialize provider";
      return fail(res, 500, message);
    }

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

    // Build system prompt with document context block.
    const sys = buildSystemPrompt(context, presetAction, clarificationAnswers);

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

  // ---------- Workspace import/export ----------
  app.post("/api/export/workspace", async (_req, res) => {
    res.json(await storage.exportWorkspace());
  });

  app.post("/api/import/workspace", async (req, res) => {
    const body = req.body as { folders?: unknown; documents?: unknown };
    if (!body || typeof body !== "object") return fail(res, 400, "Invalid payload");
    await storage.importWorkspace({
      folders: Array.isArray(body.folders) ? (body.folders as never[]) : [],
      documents: Array.isArray(body.documents) ? (body.documents as never[]) : [],
    });
    res.json({ ok: true });
  });

  return httpServer;
}
