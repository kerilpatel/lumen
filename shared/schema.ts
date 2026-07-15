import { z } from "zod";

// ---------- Domain types (browser-side storage shape) ----------

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: Date;
}

export interface Document {
  id: string;
  folderId: string | null;
  title: string;
  content: string;
  updatedAt: Date;
}

export interface Settings {
  id: string; // singleton 'default'
  openaiKey: string | null;
  anthropicKey: string | null;
  preferredProvider: "openai" | "anthropic";
  preferredModel: string;
}

// ---------- Zod validators (used by the IndexedDB adapter at runtime) ----------

export const insertFolderSchema = z.object({
  name: z.string().min(1),
  parentId: z.string().nullable().optional(),
});
export const updateFolderSchema = z.object({
  name: z.string().min(1).optional(),
  parentId: z.string().nullable().optional(),
});

export const insertDocumentSchema = z.object({
  folderId: z.string().nullable().optional(),
  title: z.string().min(1),
  content: z.string().optional(),
});
export const updateDocumentSchema = z.object({
  title: z.string().min(1).optional(),
  content: z.string().optional(),
  folderId: z.string().nullable().optional(),
});

export const updateSettingsSchema = z.object({
  openaiKey: z.string().nullable().optional(),
  anthropicKey: z.string().nullable().optional(),
  preferredProvider: z.enum(["openai", "anthropic"]).optional(),
  preferredModel: z.string().optional(),
});

export type InsertFolder = z.infer<typeof insertFolderSchema>;
export type UpdateFolder = z.infer<typeof updateFolderSchema>;
export type InsertDocument = z.infer<typeof insertDocumentSchema>;
export type UpdateDocument = z.infer<typeof updateDocumentSchema>;
export type UpdateSettings = z.infer<typeof updateSettingsSchema>;

// ---------- AI chat — multi-turn conversation with context + optional image attachments ----------

// Shared with the client (AIChat.tsx) so the UI's own limits and the server's
// enforcement of them can't drift apart.
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// Base64 inflates raw bytes by ~4/3; add slack for the data-URL prefix and encoding overhead.
const MAX_DATA_URL_LENGTH = Math.ceil(MAX_IMAGE_BYTES * 1.4);

export const chatImageSchema = z.object({
  dataUrl: z.string().min(1).max(MAX_DATA_URL_LENGTH, "Image too large"),
  mimeType: z.string().min(1),
});
export const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().default(""),
  images: z.array(chatImageSchema).max(MAX_IMAGES).optional(),
});

export const providerCredsSchema = z.object({
  provider: z.enum(["openai", "anthropic"]),
  apiKey: z.string().min(1),
  model: z.string().min(1),
});

export const chatRequestSchema = z.object({
  messages: z.array(chatMessageSchema).min(1).max(100),
  context: z
    .object({
      selectedText: z.string().optional(),
      fullDoc: z.string().optional(),
      docTitle: z.string().optional(),
    })
    .default({}),
  presetAction: z.enum(["summarize", "qa"]).optional(),
  clarificationAnswers: z.array(z.string()).optional(),
  creds: providerCredsSchema,
});

export const editRequestSchema = z.object({
  instruction: z.string().min(1),
  currentDoc: z.string().default(""),
  docTitle: z.string().optional(),
  images: z.array(chatImageSchema).max(MAX_IMAGES).optional(),
  clarificationAnswers: z.array(z.string()).optional(),
  creds: providerCredsSchema,
});

export type ChatImage = z.infer<typeof chatImageSchema>;
export type ChatMessageInput = z.infer<typeof chatMessageSchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ProviderCreds = z.infer<typeof providerCredsSchema>;
export type EditRequest = z.infer<typeof editRequestSchema>;
