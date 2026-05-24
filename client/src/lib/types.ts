// Frontend re-exports & augmentations for shared types
export type {
  Folder,
  Document,
  Settings,
  InsertFolder,
  InsertDocument,
  UpdateFolder,
  UpdateDocument,
  UpdateSettings,
  ChatRequest,
  ChatImage,
  ChatMessageInput,
} from "@shared/schema";

export interface SettingsWithFlags {
  id: string;
  openaiKey: string | null;
  anthropicKey: string | null;
  preferredProvider: "openai" | "anthropic";
  preferredModel: string;
  hasOpenaiKey: boolean;
  hasAnthropicKey: boolean;
}

export interface SearchResult {
  id: string;
  folderId: string | null;
  title: string;
  content: string;
  updatedAt: string | number | Date;
  snippet: string;
}

export interface AIChatResponse {
  result?: string;
  needsClarification?: boolean;
  questions?: string[];
}
