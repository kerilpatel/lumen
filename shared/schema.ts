import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const folders = sqliteTable("folders", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  parentId: text("parent_id"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const documents = sqliteTable("documents", {
  id: text("id").primaryKey(),
  folderId: text("folder_id"),
  title: text("title").notNull(),
  content: text("content").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const settings = sqliteTable("settings", {
  id: text("id").primaryKey(), // singleton 'default'
  openaiKey: text("openai_key"),
  anthropicKey: text("anthropic_key"),
  preferredProvider: text("preferred_provider").notNull().default("openai"),
  preferredModel: text("preferred_model").notNull().default("gpt-4o-mini"),
});

export const insertFolderSchema = createInsertSchema(folders).omit({
  id: true,
  createdAt: true,
});
export const updateFolderSchema = z.object({
  name: z.string().min(1).optional(),
  parentId: z.string().nullable().optional(),
});

export const insertDocumentSchema = createInsertSchema(documents).omit({
  id: true,
  updatedAt: true,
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

export type Folder = typeof folders.$inferSelect;
export type InsertFolder = z.infer<typeof insertFolderSchema>;
export type UpdateFolder = z.infer<typeof updateFolderSchema>;

export type Document = typeof documents.$inferSelect;
export type InsertDocument = z.infer<typeof insertDocumentSchema>;
export type UpdateDocument = z.infer<typeof updateDocumentSchema>;

export type Settings = typeof settings.$inferSelect;
export type UpdateSettings = z.infer<typeof updateSettingsSchema>;

// AI chat — multi-turn conversation with context + optional image attachments.
export const chatImageSchema = z.object({
  dataUrl: z.string().min(1),
  mimeType: z.string().min(1),
});
export const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().default(""),
  images: z.array(chatImageSchema).optional(),
});
export const chatRequestSchema = z.object({
  messages: z.array(chatMessageSchema).min(1),
  context: z
    .object({
      selectedText: z.string().optional(),
      fullDoc: z.string().optional(),
      docTitle: z.string().optional(),
    })
    .default({}),
  presetAction: z.enum(["summarize", "qa"]).optional(),
  clarificationAnswers: z.array(z.string()).optional(),
});
export type ChatImage = z.infer<typeof chatImageSchema>;
export type ChatMessageInput = z.infer<typeof chatMessageSchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
