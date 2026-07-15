import type {
  Folder,
  Document,
  Settings,
  InsertFolder,
  InsertDocument,
  UpdateFolder,
  UpdateDocument,
  UpdateSettings,
} from "@shared/schema";
import { db } from "./db";
import { useStorageMode } from "./storageMode";

export interface SearchResult extends Document {
  snippet: string;
}

export interface WorkspaceExport {
  folders: Folder[];
  documents: Document[];
}

export interface SettingsWithFlags extends Settings {
  hasOpenaiKey: boolean;
  hasAnthropicKey: boolean;
}

const SETTINGS_ID = "default";
const DEFAULT_SETTINGS: Settings = {
  id: SETTINGS_ID,
  openaiKey: null,
  anthropicKey: null,
  preferredProvider: "openai",
  preferredModel: "gpt-4o-mini",
};

function uid(): string {
  // crypto.randomUUID is available in modern browsers
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// ---------- In-memory fallback ----------

interface MemStore {
  folders: Map<string, Folder>;
  documents: Map<string, Document>;
  settings: Settings;
}

const mem: MemStore = {
  folders: new Map(),
  documents: new Map(),
  settings: { ...DEFAULT_SETTINGS },
};

function isMemory(): boolean {
  return useStorageMode.getState().mode === "memory";
}

// ---------- Folders ----------

export async function listFolders(): Promise<Folder[]> {
  if (isMemory()) {
    return Array.from(mem.folders.values());
  }
  return db.folders.toArray();
}

export async function getFolder(id: string): Promise<Folder | undefined> {
  if (isMemory()) return mem.folders.get(id);
  return db.folders.get(id);
}

export async function createFolder(input: InsertFolder): Promise<Folder> {
  const folder: Folder = {
    id: uid(),
    name: input.name,
    parentId: input.parentId ?? null,
    createdAt: new Date(),
  };
  if (isMemory()) {
    mem.folders.set(folder.id, folder);
  } else {
    await db.folders.add(folder);
  }
  return folder;
}

export async function updateFolder(
  id: string,
  patch: UpdateFolder,
): Promise<Folder | undefined> {
  const current = await getFolder(id);
  if (!current) return undefined;
  const next: Folder = {
    ...current,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
  };
  if (isMemory()) {
    mem.folders.set(id, next);
  } else {
    await db.folders.put(next);
  }
  return next;
}

export async function deleteFolder(id: string): Promise<boolean> {
  const all = await listFolders();
  const toDelete = new Set<string>([id]);
  let added = true;
  while (added) {
    added = false;
    for (const f of all) {
      if (f.parentId && toDelete.has(f.parentId) && !toDelete.has(f.id)) {
        toDelete.add(f.id);
        added = true;
      }
    }
  }
  if (isMemory()) {
    for (const fid of toDelete) {
      mem.folders.delete(fid);
      for (const [did, d] of mem.documents) {
        if (d.folderId === fid) mem.documents.delete(did);
      }
    }
  } else {
    const idsArr = Array.from(toDelete);
    await db.transaction("rw", db.folders, db.documents, async () => {
      const docsToDelete = await db.documents
        .where("folderId")
        .anyOf(idsArr)
        .primaryKeys();
      await db.documents.bulkDelete(docsToDelete);
      await db.folders.bulkDelete(idsArr);
    });
  }
  return true;
}

// ---------- Documents ----------

export async function listDocuments(
  folderId?: string | null,
): Promise<Document[]> {
  let rows: Document[];
  if (isMemory()) {
    rows = Array.from(mem.documents.values());
  } else {
    rows = await db.documents.toArray();
  }
  if (folderId === undefined) {
    // all docs
  } else if (folderId === null) {
    rows = rows.filter((d) => d.folderId === null);
  } else {
    rows = rows.filter((d) => d.folderId === folderId);
  }
  rows.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  return rows;
}

export async function searchDocuments(q: string): Promise<SearchResult[]> {
  const query = q.trim();
  if (!query) return [];
  const lower = query.toLowerCase();
  const rows = isMemory()
    ? Array.from(mem.documents.values())
    : await db.documents.toArray();
  const matches = rows.filter(
    (d) =>
      d.title.toLowerCase().includes(lower) ||
      d.content.toLowerCase().includes(lower),
  );
  matches.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  return matches.slice(0, 50).map((d) => {
    const idx = d.content.toLowerCase().indexOf(lower);
    let snippet = "";
    if (idx >= 0) {
      const start = Math.max(0, idx - 40);
      const end = Math.min(d.content.length, idx + query.length + 80);
      snippet =
        (start > 0 ? "…" : "") +
        d.content.slice(start, end).replace(/\n/g, " ") +
        (end < d.content.length ? "…" : "");
    } else {
      snippet = d.content.slice(0, 120).replace(/\n/g, " ");
    }
    return { ...d, snippet };
  });
}

export async function getDocument(id: string): Promise<Document | undefined> {
  if (isMemory()) return mem.documents.get(id);
  return db.documents.get(id);
}

export async function createDocument(
  input: InsertDocument,
): Promise<Document> {
  const doc: Document = {
    id: uid(),
    folderId: input.folderId ?? null,
    title: input.title,
    content: input.content ?? "",
    updatedAt: new Date(),
  };
  if (isMemory()) {
    mem.documents.set(doc.id, doc);
  } else {
    await db.documents.add(doc);
  }
  return doc;
}

export async function updateDocument(
  id: string,
  patch: UpdateDocument,
): Promise<Document | undefined> {
  const current = await getDocument(id);
  if (!current) return undefined;
  const next: Document = {
    ...current,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.content !== undefined ? { content: patch.content } : {}),
    ...(patch.folderId !== undefined ? { folderId: patch.folderId } : {}),
    updatedAt: new Date(),
  };
  if (isMemory()) {
    mem.documents.set(id, next);
  } else {
    await db.documents.put(next);
  }
  return next;
}

export async function deleteDocument(id: string): Promise<boolean> {
  const existed = (await getDocument(id)) !== undefined;
  if (!existed) return false;
  if (isMemory()) {
    mem.documents.delete(id);
  } else {
    await db.documents.delete(id);
  }
  return true;
}

// ---------- Settings ----------

export async function getSettings(): Promise<Settings> {
  if (isMemory()) {
    return { ...mem.settings };
  }
  const row = await db.settings.get(SETTINGS_ID);
  if (row) return row;
  await db.settings.put({ ...DEFAULT_SETTINGS });
  return { ...DEFAULT_SETTINGS };
}

export async function getSettingsWithFlags(): Promise<SettingsWithFlags> {
  const s = await getSettings();
  return {
    ...s,
    hasOpenaiKey: Boolean(s.openaiKey && s.openaiKey.length > 0),
    hasAnthropicKey: Boolean(s.anthropicKey && s.anthropicKey.length > 0),
  };
}

export async function updateSettings(
  patch: UpdateSettings,
): Promise<SettingsWithFlags> {
  const current = await getSettings();
  const next: Settings = {
    ...current,
    ...(patch.openaiKey !== undefined ? { openaiKey: patch.openaiKey } : {}),
    ...(patch.anthropicKey !== undefined
      ? { anthropicKey: patch.anthropicKey }
      : {}),
    ...(patch.preferredProvider !== undefined
      ? { preferredProvider: patch.preferredProvider }
      : {}),
    ...(patch.preferredModel !== undefined
      ? { preferredModel: patch.preferredModel }
      : {}),
  };
  if (isMemory()) {
    mem.settings = next;
  } else {
    await db.settings.put(next);
  }
  return {
    ...next,
    hasOpenaiKey: Boolean(next.openaiKey && next.openaiKey.length > 0),
    hasAnthropicKey: Boolean(next.anthropicKey && next.anthropicKey.length > 0),
  };
}

// ---------- Workspace import/export ----------

export async function exportWorkspace(): Promise<WorkspaceExport> {
  return {
    folders: await listFolders(),
    documents: await listDocuments(),
  };
}

export async function importWorkspace(data: WorkspaceExport): Promise<void> {
  const incomingFolders = Array.isArray(data.folders) ? data.folders : [];
  const incomingDocs = Array.isArray(data.documents) ? data.documents : [];

  const existingFolders = await listFolders();
  const existingDocs = await listDocuments();
  const folderIds = new Set(existingFolders.map((f) => f.id));
  const docIds = new Set(existingDocs.map((d) => d.id));

  // Generate new IDs for collisions; track remapping so doc.folderId stays consistent
  const folderIdMap = new Map<string, string>();
  const normalizedFolders: Folder[] = incomingFolders.map((f) => {
    const original = String(f.id);
    const id = folderIds.has(original) ? uid() : original;
    folderIdMap.set(original, id);
    folderIds.add(id);
    return {
      id,
      name: String(f.name ?? "Untitled folder"),
      parentId: f.parentId == null ? null : String(f.parentId),
      createdAt: f.createdAt ? new Date(f.createdAt as unknown as string) : new Date(),
    };
  });
  // Remap parentIds that point at remapped folders
  for (const f of normalizedFolders) {
    if (f.parentId && folderIdMap.has(f.parentId)) {
      f.parentId = folderIdMap.get(f.parentId)!;
    }
  }

  const normalizedDocs: Document[] = incomingDocs.map((d) => {
    const original = String(d.id);
    const id = docIds.has(original) ? uid() : original;
    docIds.add(id);
    let folderId: string | null = d.folderId == null ? null : String(d.folderId);
    if (folderId && folderIdMap.has(folderId)) folderId = folderIdMap.get(folderId)!;
    return {
      id,
      folderId,
      title: String(d.title ?? "Untitled"),
      content: String(d.content ?? ""),
      updatedAt: d.updatedAt ? new Date(d.updatedAt as unknown as string) : new Date(),
    };
  });

  if (isMemory()) {
    for (const f of normalizedFolders) mem.folders.set(f.id, f);
    for (const d of normalizedDocs) mem.documents.set(d.id, d);
  } else {
    await db.transaction("rw", db.folders, db.documents, async () => {
      if (normalizedFolders.length > 0) await db.folders.bulkPut(normalizedFolders);
      if (normalizedDocs.length > 0) await db.documents.bulkPut(normalizedDocs);
    });
  }
}

// ---------- Seed ----------

const WELCOME_CONTENT = `# Welcome to Lumen

Lumen is a calm place to write, think, and reshape your prose with AI as a collaborator — never an overwrite.

## How it works

- **Organize.** Use the sidebar to create folders and documents. Drag none of it: just click _New folder_ or _New document_.
- **Write.** This editor supports full markdown. Use the formatting toolbar, or switch to the **Preview** tab to see live rendering.
- **Augment.** Open the **AI panel** and try _Summarize_, _Rewrite_, _Expand_, or _Q&A_ — using selected text or the whole document.

## AI Edit mode

Switch the AI panel from **Chat** to **Edit** and describe the change you want — _"make the intro punchier"_, _"convert to bullet points"_, _"add a conclusion section"_. Lumen returns a full rewrite as a **diff preview** so you can review every change before applying. Nothing overwrites your work without your explicit OK.

## Local-first storage

Your folders, documents, and settings live in this browser's IndexedDB. Nothing is sent to a server unless you ask the AI to do something — and even then, only the document context goes (along with your API key) to your chosen provider. Use **Import/Export** to move your workspace between browsers.

## Bring your own key

Lumen never ships with an API key. Go to **Settings** to paste your OpenAI or Anthropic key. Keys live in your browser only.

> Tip: select a paragraph before opening AI Chat, and Lumen will only operate on the selection.

Happy writing.
`;

export async function seedIfEmpty(): Promise<void> {
  // Ensure settings exist
  await getSettings();
  const folders = await listFolders();
  const docs = await listDocuments();
  if (folders.length > 0 || docs.length > 0) return;

  await createFolder({ name: "Drafts", parentId: null });
  await createFolder({ name: "Notes", parentId: null });
  await createFolder({ name: "Ideas", parentId: null });
  await createDocument({
    title: "Welcome to Lumen",
    content: WELCOME_CONTENT,
    folderId: null,
  });
}

/**
 * Initialize storage — probes IndexedDB, sets the storage mode, and seeds defaults.
 * Safe to call multiple times.
 */
export async function initStorage(): Promise<void> {
  const { probeIndexedDB } = await import("./storageMode");
  const setMode = useStorageMode.getState().setMode;
  try {
    const ok = await probeIndexedDB();
    if (ok) {
      // Try opening the real Dexie DB
      try {
        await db.open();
        setMode("persistent");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Dexie open failed";
        setMode("memory", msg);
      }
    } else {
      setMode("memory", "IndexedDB unavailable in this context");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Storage probe failed";
    setMode("memory", msg);
  }
  await seedIfEmpty();
}
