import type { LLMProvider } from "./types";
import { OpenAIProvider } from "./openai-provider";
import { AnthropicProvider } from "./anthropic-provider";

const DEFAULT_MODELS: Record<"openai" | "anthropic", string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-sonnet-latest",
};

export function getProvider(
  name: "openai" | "anthropic",
  apiKey: string,
  model: string | null | undefined,
): LLMProvider {
  const resolved = (model ?? "").trim() || DEFAULT_MODELS[name];
  if (name === "openai") return new OpenAIProvider(apiKey, resolved);
  return new AnthropicProvider(apiKey, resolved);
}

export * from "./types";
