import { Info, X } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useStorageMode } from "@/lib/storageMode";
import type { Document } from "@/lib/types";

const DISMISS_KEY = "lumen-backup-nudge-dismissed";

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * One-time (not recurring) nudge shown once a browser has real IndexedDB data,
 * pointing at Import/Export as a backup mechanism — IndexedDB can be wiped by
 * private-mode limits, storage pressure, or the user clearing site data, with
 * no warning otherwise. Mutually exclusive with StorageBanner by construction
 * (persistent vs memory mode).
 */
export function BackupNudge() {
  const mode = useStorageMode((s) => s.mode);
  const [dismissed, setDismissed] = useState(readDismissed);
  const docsQ = useQuery<Document[]>({
    queryKey: ["/api/documents"],
    enabled: mode === "persistent",
  });

  if (mode !== "persistent" || dismissed) return null;
  if (!docsQ.data || docsQ.data.length === 0) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore — e.g. private browsing storage restrictions */
    }
  };

  return (
    <div
      className="flex items-start gap-2.5 border-b border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-900 dark:text-sky-200"
      data-testid="banner-backup-nudge"
      role="status"
    >
      <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
      <div className="flex-1 leading-snug">
        <span className="font-medium">Your documents live only in this browser.</span>{" "}
        Use Import / Export (top toolbar) to back them up.
      </div>
      <button
        onClick={dismiss}
        className="shrink-0 rounded p-0.5 hover:bg-sky-500/20"
        data-testid="button-dismiss-backup-nudge"
        aria-label="Dismiss banner"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
