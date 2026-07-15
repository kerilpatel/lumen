import { QueryClient, type QueryFunction } from "@tanstack/react-query";
import * as storage from "./storage";

// AI endpoints live on the same Express host. In the deployed sandbox iframe,
// API_BASE is rewritten at deploy time. Locally and in dev it's empty.
const API_BASE = "__PORT_5000__".startsWith("__") ? "" : "__PORT_5000__";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

/**
 * Fetch helper for AI endpoints only (POST /api/ai/chat, POST /api/ai/edit).
 * All persistence happens in the browser via storage.ts — there are no other
 * server routes.
 */
export async function aiRequest(
  url: string,
  data: unknown,
): Promise<Response> {
  const res = await fetch(`${API_BASE}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await throwIfResNotOk(res);
  return res;
}

// ---------- Local query function ----------

function parseDocumentsKey(rest: unknown[]): {
  q?: string;
  folderId?: string | null;
  id?: string;
} {
  // queryKey shapes used in the app:
  //   ["/api/documents"]                              → list all
  //   ["/api/documents", { q: "term" }]              → search
  //   ["/api/documents", { folderId: "..."|null }]   → filter by folder
  //   ["/api/documents", "<id>"]                     → single doc
  if (rest.length === 0) return {};
  const head = rest[0];
  if (typeof head === "string") return { id: head };
  if (head && typeof head === "object") {
    const obj = head as Record<string, unknown>;
    if ("q" in obj) return { q: String(obj.q ?? "") };
    if ("folderId" in obj) {
      const v = obj.folderId;
      return { folderId: v == null ? null : String(v) };
    }
  }
  return {};
}

const localQueryFn: QueryFunction = async ({ queryKey }) => {
  const [root, ...rest] = queryKey as [string, ...unknown[]];
  switch (root) {
    case "/api/folders":
      return storage.listFolders();
    case "/api/documents": {
      const parsed = parseDocumentsKey(rest);
      if (parsed.q && parsed.q.trim().length > 0) {
        return storage.searchDocuments(parsed.q);
      }
      if (parsed.id) {
        const doc = await storage.getDocument(parsed.id);
        if (!doc) throw new Error("404: Document not found");
        return doc;
      }
      if ("folderId" in parsed) {
        return storage.listDocuments(parsed.folderId);
      }
      return storage.listDocuments();
    }
    case "/api/settings":
      return storage.getSettingsWithFlags();
    default:
      throw new Error(`Unknown query key: ${String(root)}`);
  }
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: localQueryFn,
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
