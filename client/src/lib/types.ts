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
  ChatImage,
  ChatMessageInput,
  ChatRequest,
  ProviderCreds,
  EditRequest,
} from "@shared/schema";

export type { SettingsWithFlags, SearchResult } from "./storage";

export interface AIChatResponse {
  result?: string;
  needsClarification?: boolean;
  questions?: string[];
}

export interface AIEditResponse {
  newContent?: string;
  needsClarification?: boolean;
  questions?: string[];
}
