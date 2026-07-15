import { create } from "zustand";

export type StorageMode = "persistent" | "memory" | "unknown";

interface StorageModeState {
  mode: StorageMode;
  error: string | null;
  setMode: (mode: StorageMode, error?: string | null) => void;
}

export const useStorageMode = create<StorageModeState>((set) => ({
  mode: "unknown",
  error: null,
  setMode: (mode, error = null) => set({ mode, error }),
}));

/**
 * Probe IndexedDB availability by opening a tiny temporary database and
 * performing a write/read cycle. Returns true if storage works in this context.
 */
export async function probeIndexedDB(): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  return new Promise((resolve) => {
    let resolved = false;
    const settle = (v: boolean) => {
      if (!resolved) {
        resolved = true;
        resolve(v);
      }
    };

    try {
      const req = indexedDB.open("__lumen_probe__", 1);
      const timeout = setTimeout(() => settle(false), 1500);

      req.onupgradeneeded = () => {
        try {
          req.result.createObjectStore("kv");
        } catch {
          /* ignore */
        }
      };
      req.onerror = () => {
        clearTimeout(timeout);
        settle(false);
      };
      req.onblocked = () => {
        clearTimeout(timeout);
        settle(false);
      };
      req.onsuccess = () => {
        clearTimeout(timeout);
        try {
          const dbRef = req.result;
          const tx = dbRef.transaction("kv", "readwrite");
          const store = tx.objectStore("kv");
          store.put("ok", "probe");
          const getReq = store.get("probe");
          getReq.onsuccess = () => {
            const ok = getReq.result === "ok";
            dbRef.close();
            try {
              indexedDB.deleteDatabase("__lumen_probe__");
            } catch {
              /* ignore */
            }
            settle(ok);
          };
          getReq.onerror = () => {
            dbRef.close();
            settle(false);
          };
        } catch {
          settle(false);
        }
      };
    } catch {
      settle(false);
    }
  });
}
