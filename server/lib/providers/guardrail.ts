import type { ClarificationCheck, LLMProvider } from "./types";

const GUARDRAIL_SYSTEM = `You are a safety gate for an AI writing assistant. Examine the user's latest message in the context of the conversation. Decide whether running this request RIGHT NOW would substantially overwrite, replace, or destroy the user's existing document content without enough clarity on intent.

Triggers (be cautious):
- The user explicitly asked to "rewrite", "replace", "overwrite", or "reword" the entire document or a large block.
- The user gave a very short instruction that implies a full content swap but gave no tone, length, or audience guidance.

Do NOT trigger for:
- Read-only questions ("summarize", "what does this say about X", "explain", general chat).
- Requests for edits to a small specific selection.
- Anything that wouldn't replace the user's writing wholesale.

Return JSON {"needsClarification": true, "questions": [up to 3 short clarifying questions]} ONLY when triggered. Otherwise {"needsClarification": false, "questions": []}. Always return raw JSON \u2014 no prose, no markdown fences.`;

function extractJson(raw: string): unknown {
  let s = raw.trim();
  if (s.startsWith("```")) {
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  }
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  return JSON.parse(s);
}

interface GuardrailInput {
  latestUserMessage: string;
  presetAction?: "summarize" | "qa";
  hasSelection: boolean;
  fullDocLength: number;
  provider: LLMProvider;
}

export async function checkClarification(input: GuardrailInput): Promise<ClarificationCheck> {
  const { latestUserMessage, presetAction, hasSelection, fullDocLength, provider } = input;

  // Soft-skip for explicit read-only preset actions.
  if (presetAction === "summarize" || presetAction === "qa") {
    return { needsClarification: false, questions: [] };
  }

  const userMsg = `Latest user message:
"""
${latestUserMessage.slice(0, 2000)}${latestUserMessage.length > 2000 ? "\n\u2026[truncated]" : ""}
"""

Context flags:
- has selection: ${hasSelection ? "yes" : "no"}
- full document length: ${fullDocLength} chars

Decide whether to ask clarifying questions. Output JSON only.`;

  let raw: string;
  try {
    raw = await provider.chat(
      [
        { role: "system", content: GUARDRAIL_SYSTEM },
        { role: "user", content: userMsg },
      ],
      { temperature: 0.1, maxTokens: 300 },
    );
  } catch (err) {
    console.warn("Guardrail check failed:", err);
    return { needsClarification: false, questions: [] };
  }

  try {
    const parsed = extractJson(raw) as { needsClarification?: unknown; questions?: unknown };
    const needs = Boolean(parsed.needsClarification);
    const questions = Array.isArray(parsed.questions)
      ? parsed.questions.filter((q): q is string => typeof q === "string").slice(0, 3)
      : [];
    return { needsClarification: needs && questions.length > 0, questions };
  } catch {
    return { needsClarification: false, questions: [] };
  }
}
