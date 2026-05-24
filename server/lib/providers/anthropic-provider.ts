import Anthropic from "@anthropic-ai/sdk";
import type { LLMProvider, ChatMessage, ChatOptions, ChatImage } from "./types";

type AnthropicTextBlock = { type: "text"; text: string };
type AnthropicImageBlock = {
  type: "image";
  source: {
    type: "base64";
    media_type: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
    data: string;
  };
};
type AnthropicContentBlock = AnthropicTextBlock | AnthropicImageBlock;

function parseDataUrl(dataUrl: string, fallbackMime: string) {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (match) {
    return { mime: match[1], data: match[2] };
  }
  // Raw base64 string with no data: prefix
  return { mime: fallbackMime, data: dataUrl };
}

function toAnthropicImage(img: ChatImage): AnthropicImageBlock | null {
  const { mime, data } = parseDataUrl(img.dataUrl, img.mimeType);
  const allowed: AnthropicImageBlock["source"]["media_type"][] = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
  ];
  if (!allowed.includes(mime as AnthropicImageBlock["source"]["media_type"])) {
    return null;
  }
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: mime as AnthropicImageBlock["source"]["media_type"],
      data,
    },
  };
}

export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic" as const;
  readonly model: string;
  private client: Anthropic;

  constructor(apiKey: string, model: string) {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
    const systemMessages = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");

    const convo = messages
      .filter((m) => m.role !== "system")
      .map((m) => {
        const blocks: AnthropicContentBlock[] = [];
        if (m.images && m.images.length > 0 && m.role === "user") {
          for (const img of m.images) {
            const block = toAnthropicImage(img);
            if (block) blocks.push(block);
          }
        }
        if (m.content && m.content.length > 0) {
          blocks.push({ type: "text", text: m.content });
        }
        if (blocks.length === 0) {
          blocks.push({ type: "text", text: "" });
        }
        return {
          role: m.role as "user" | "assistant",
          content: blocks,
        };
      });

    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: opts.maxTokens ?? 1200,
      temperature: opts.temperature ?? 0.4,
      system: systemMessages || undefined,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: convo as any,
    });

    const text = res.content
      .filter((b) => b.type === "text")
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("");
    return text.trim();
  }
}
