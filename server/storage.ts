import {
  folders,
  documents,
  settings,
  type Folder,
  type Document,
  type Settings,
  type InsertFolder,
  type InsertDocument,
  type UpdateFolder,
  type UpdateDocument,
  type UpdateSettings,
} from "@shared/schema";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import { eq, and, or, like, isNull, desc } from "drizzle-orm";
import { randomUUID } from "node:crypto";

const sqlite = new Database("data.db");
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite);

export interface SearchResult extends Document {
  snippet: string;
}

export interface IStorage {
  // Folders
  listFolders(): Promise<Folder[]>;
  getFolder(id: string): Promise<Folder | undefined>;
  createFolder(data: InsertFolder): Promise<Folder>;
  updateFolder(id: string, data: UpdateFolder): Promise<Folder | undefined>;
  deleteFolder(id: string): Promise<boolean>;

  // Documents
  listDocuments(folderId?: string | null): Promise<Document[]>;
  searchDocuments(q: string): Promise<SearchResult[]>;
  getDocument(id: string): Promise<Document | undefined>;
  createDocument(data: InsertDocument): Promise<Document>;
  updateDocument(id: string, data: UpdateDocument): Promise<Document | undefined>;
  deleteDocument(id: string): Promise<boolean>;

  // Settings
  getSettings(): Promise<Settings>;
  updateSettings(data: UpdateSettings): Promise<Settings>;

  // Workspace
  exportWorkspace(): Promise<{ folders: Folder[]; documents: Document[] }>;
  importWorkspace(data: { folders: Folder[]; documents: Document[] }): Promise<void>;
}

const SETTINGS_ID = "default";

export class DatabaseStorage implements IStorage {
  constructor() {
    this.runMigrations();
    this.seedIfEmpty();
  }

  private runMigrations() {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        folder_id TEXT,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        id TEXT PRIMARY KEY,
        openai_key TEXT,
        anthropic_key TEXT,
        preferred_provider TEXT NOT NULL DEFAULT 'openai',
        preferred_model TEXT NOT NULL DEFAULT 'gpt-4o-mini'
      );
    `);
  }

  private seedIfEmpty() {
    const existing = db.select().from(settings).where(eq(settings.id, SETTINGS_ID)).get();
    if (!existing) {
      db.insert(settings).values({
        id: SETTINGS_ID,
        openaiKey: null,
        anthropicKey: null,
        preferredProvider: "openai",
        preferredModel: "gpt-4o-mini",
      }).run();
    }

    const folderCount = db.select().from(folders).all().length;
    const docCount = db.select().from(documents).all().length;
    if (folderCount === 0 && docCount === 0) {
      const now = new Date();
      const draftsId = randomUUID();
      const notesId = randomUUID();
      const ideasId = randomUUID();
      db.insert(folders).values([
        { id: draftsId, name: "Drafts", parentId: null, createdAt: now },
        { id: notesId, name: "Notes", parentId: null, createdAt: now },
        { id: ideasId, name: "Ideas", parentId: null, createdAt: now },
      ]).run();

      const welcomeContent = `# Welcome to Lumen

Lumen is a calm place to write, think, and reshape your prose with AI as a collaborator — never an overwrite.

## How it works

- **Organize.** Use the sidebar to create folders and documents. Drag none of it: just click _New folder_ or _New document_.
- **Write.** This editor supports full markdown. Use the formatting toolbar, or switch to the **Preview** tab to see live rendering.
- **Augment.** Open the **AI panel** and try _Summarize_, _Rewrite_, _Expand_, or _Q&A_ — using selected text or the whole document.

## The human-in-the-loop guardrail

When you ask Lumen to rewrite or expand, the AI first checks whether your intent is clear. If it's ambiguous — or if executing the action would overwrite too much — you'll see a short **clarification dialog** with up to three questions. Answer them, and Lumen continues. This keeps you in control of your words.

## Bring your own key

Lumen never ships with an API key. Go to **Settings** to paste your OpenAI or Anthropic key. Keys live in this app's local SQLite database — they never leave your server.

> Tip: select a paragraph before clicking an AI action, and Lumen will only operate on the selection.

Happy writing.
`;
      db.insert(documents).values({
        id: randomUUID(),
        folderId: null,
        title: "Welcome to Lumen",
        content: welcomeContent,
        updatedAt: now,
      }).run();
    }
  }

  // ---------- Folders ----------
  async listFolders(): Promise<Folder[]> {
    return db.select().from(folders).all();
  }
  async getFolder(id: string): Promise<Folder | undefined> {
    return db.select().from(folders).where(eq(folders.id, id)).get();
  }
  async createFolder(data: InsertFolder): Promise<Folder> {
    const row = {
      id: randomUUID(),
      name: data.name,
      parentId: data.parentId ?? null,
      createdAt: new Date(),
    };
    return db.insert(folders).values(row).returning().get();
  }
  async updateFolder(id: string, data: UpdateFolder): Promise<Folder | undefined> {
    const patch: Partial<Folder> = {};
    if (data.name !== undefined) patch.name = data.name;
    if (data.parentId !== undefined) patch.parentId = data.parentId;
    return db.update(folders).set(patch).where(eq(folders.id, id)).returning().get();
  }
  async deleteFolder(id: string): Promise<boolean> {
    // Cascade: delete docs in this folder and child folders recursively
    const allFolders = db.select().from(folders).all();
    const toDelete = new Set<string>([id]);
    let added = true;
    while (added) {
      added = false;
      for (const f of allFolders) {
        if (f.parentId && toDelete.has(f.parentId) && !toDelete.has(f.id)) {
          toDelete.add(f.id);
          added = true;
        }
      }
    }
    for (const fid of Array.from(toDelete)) {
      db.delete(documents).where(eq(documents.folderId, fid)).run();
      db.delete(folders).where(eq(folders.id, fid)).run();
    }
    return true;
  }

  // ---------- Documents ----------
  async listDocuments(folderId?: string | null): Promise<Document[]> {
    if (folderId === undefined) {
      return db.select().from(documents).orderBy(desc(documents.updatedAt)).all();
    }
    if (folderId === null) {
      return db.select().from(documents).where(isNull(documents.folderId)).orderBy(desc(documents.updatedAt)).all();
    }
    return db.select().from(documents).where(eq(documents.folderId, folderId)).orderBy(desc(documents.updatedAt)).all();
  }
  async searchDocuments(q: string): Promise<SearchResult[]> {
    const pattern = `%${q}%`;
    const rows = db
      .select()
      .from(documents)
      .where(or(like(documents.title, pattern), like(documents.content, pattern)))
      .orderBy(desc(documents.updatedAt))
      .all();
    const lower = q.toLowerCase();
    return rows.slice(0, 50).map((d) => {
      const idx = d.content.toLowerCase().indexOf(lower);
      let snippet = "";
      if (idx >= 0) {
        const start = Math.max(0, idx - 40);
        const end = Math.min(d.content.length, idx + q.length + 80);
        snippet = (start > 0 ? "…" : "") + d.content.slice(start, end).replace(/\n/g, " ") + (end < d.content.length ? "…" : "");
      } else {
        snippet = d.content.slice(0, 120).replace(/\n/g, " ");
      }
      return { ...d, snippet };
    });
  }
  async getDocument(id: string): Promise<Document | undefined> {
    return db.select().from(documents).where(eq(documents.id, id)).get();
  }
  async createDocument(data: InsertDocument): Promise<Document> {
    const row = {
      id: randomUUID(),
      title: data.title,
      content: data.content ?? "",
      folderId: data.folderId ?? null,
      updatedAt: new Date(),
    };
    return db.insert(documents).values(row).returning().get();
  }
  async updateDocument(id: string, data: UpdateDocument): Promise<Document | undefined> {
    const patch: Partial<Document> = { updatedAt: new Date() };
    if (data.title !== undefined) patch.title = data.title;
    if (data.content !== undefined) patch.content = data.content;
    if (data.folderId !== undefined) patch.folderId = data.folderId;
    return db.update(documents).set(patch).where(eq(documents.id, id)).returning().get();
  }
  async deleteDocument(id: string): Promise<boolean> {
    const res = db.delete(documents).where(eq(documents.id, id)).run();
    return res.changes > 0;
  }

  // ---------- Settings ----------
  async getSettings(): Promise<Settings> {
    const row = db.select().from(settings).where(eq(settings.id, SETTINGS_ID)).get();
    if (row) return row;
    return db.insert(settings).values({
      id: SETTINGS_ID,
      openaiKey: null,
      anthropicKey: null,
      preferredProvider: "openai",
      preferredModel: "gpt-4o-mini",
    }).returning().get();
  }
  async updateSettings(data: UpdateSettings): Promise<Settings> {
    await this.getSettings(); // ensure exists
    const patch: Partial<Settings> = {};
    if (data.openaiKey !== undefined) patch.openaiKey = data.openaiKey;
    if (data.anthropicKey !== undefined) patch.anthropicKey = data.anthropicKey;
    if (data.preferredProvider !== undefined) patch.preferredProvider = data.preferredProvider;
    if (data.preferredModel !== undefined) patch.preferredModel = data.preferredModel;
    return db.update(settings).set(patch).where(eq(settings.id, SETTINGS_ID)).returning().get();
  }

  // ---------- Workspace ----------
  async exportWorkspace() {
    return {
      folders: await this.listFolders(),
      documents: await this.listDocuments(),
    };
  }
  async importWorkspace(data: { folders: Folder[]; documents: Document[] }) {
    for (const f of data.folders ?? []) {
      const exists = db.select().from(folders).where(eq(folders.id, f.id)).get();
      if (exists) {
        db.update(folders).set({ name: f.name, parentId: f.parentId ?? null }).where(eq(folders.id, f.id)).run();
      } else {
        db.insert(folders).values({
          id: f.id,
          name: f.name,
          parentId: f.parentId ?? null,
          createdAt: f.createdAt ? new Date(f.createdAt) : new Date(),
        }).run();
      }
    }
    for (const d of data.documents ?? []) {
      const exists = db.select().from(documents).where(eq(documents.id, d.id)).get();
      if (exists) {
        db.update(documents).set({
          title: d.title,
          content: d.content,
          folderId: d.folderId ?? null,
          updatedAt: d.updatedAt ? new Date(d.updatedAt) : new Date(),
        }).where(eq(documents.id, d.id)).run();
      } else {
        db.insert(documents).values({
          id: d.id,
          title: d.title,
          content: d.content,
          folderId: d.folderId ?? null,
          updatedAt: d.updatedAt ? new Date(d.updatedAt) : new Date(),
        }).run();
      }
    }
  }
}

export const storage = new DatabaseStorage();
