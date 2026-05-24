import OpenAI from "openai";
import type { LLMProvider, ChatMessage, ChatOptions } from "./types";

/**
 * OpenAI provider using the Responses API (`client.responses.create`).
 *
 * Input shape: each message is `{ role, content: [...content items] }`
 *   - user/system: content items use `{ type: "input_text", text }` and
 *     `{ type: "input_image", image_url }` for images.
 *   - assistant: content items use `{ type: "output_text", text }`.
 *
 * Text is read from `res.output_text` (convenience accessor) when present.
 */
export class OpenAIProvider implements LLMProvider {
  readonly name = "openai" as const;
  readonly model: string;
  private client: OpenAI;

  constructor(apiKey: string, model: string) {
    this.client = new OpenAI({ apiKey });
    this.model = model;
  }

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
    const input = messages.map((m) => {
      if (m.role === "assistant") {
        return {
          role: "assistant" as const,
          content: [{ type: "output_text" as const, text: m.content }],
        };
      }
      // system & user
      const items: Array<
        | { type: "input_text"; text: string }
        | { type: "input_image"; image_url: string; detail?: "auto" | "low" | "high" }
      > = [];
      if (m.content && m.content.length > 0) {
        items.push({ type: "input_text", text: m.content });
      }
      if (m.images && m.images.length > 0) {
        for (const img of m.images) {
          items.push({ type: "input_image", image_url: img.dataUrl, detail: "auto" });
        }
      }
      // OpenAI requires at least one item per message
      if (items.length === 0) items.push({ type: "input_text", text: "" });
      return {
        role: m.role as "system" | "user",
        content: items,
      };
    });

    // The SDK types for `input` are broad; cast to any to keep the
    // call site readable without pulling in deeply nested namespace types.
    const res = await this.client.responses.create({
      model: this.model,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      input: input as any,
      temperature: opts.temperature ?? 0.4,
      max_output_tokens: opts.maxTokens ?? 1200,
    });

    // Prefer the convenience accessor, fall back to scanning structured output.
    const text =
      (res as unknown as { output_text?: string }).output_text ??
      extractFromOutput(res);
    return (text ?? "").trim();
  }
}

// Fallback parser if `output_text` is unavailable.
function extractFromOutput(res: unknown): string {
  const out = (res as { output?: unknown }).output;
  if (!Array.isArray(out)) return "";
  const parts: string[] = [];
  for (const item of out) {
    if (!item || typeof item !== "object") continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (c && typeof c === "object") {
        const t = (c as { type?: string; text?: string }).type;
        const text = (c as { text?: string }).text;
        if ((t === "output_text" || t === "text") && typeof text === "string") {
          parts.push(text);
        }
      }
    }
  }
  return parts.join("");
}
