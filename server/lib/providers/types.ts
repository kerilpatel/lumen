export interface ChatImage {
  dataUrl: string;
  mimeType: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: ChatImage[];
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface LLMProvider {
  name: "openai" | "anthropic";
  model: string;
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string>;
}

export interface ClarificationCheck {
  needsClarification: boolean;
  questions: string[];
}
