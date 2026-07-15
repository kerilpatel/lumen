import Dexie, { type Table } from "dexie";
import type { Folder, Document, Settings } from "@shared/schema";

/**
 * LumenDB — browser-side IndexedDB store for folders, documents, and settings.
 * Data is local to the user's browser; nothing is persisted server-side.
 */
export class LumenDB extends Dexie {
  folders!: Table<Folder, string>;
  documents!: Table<Document, string>;
  settings!: Table<Settings, string>;

  constructor() {
    super("LumenDB");
    this.version(1).stores({
      folders: "id, parentId, name, createdAt",
      documents: "id, folderId, title, updatedAt",
      settings: "id",
    });
  }
}

export const db = new LumenDB();
