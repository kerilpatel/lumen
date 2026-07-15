import { AlertTriangle, X } from "lucide-react";
import { useState } from "react";
import { useStorageMode } from "@/lib/storageMode";

/**
 * Banner shown when IndexedDB is unavailable and Lumen has fallen back to
 * in-memory storage for the session.
 */
export function StorageBanner() {
  const mode = useStorageMode((s) => s.mode);
  const [dismissed, setDismissed] = useState(false);

  if (mode !== "memory" || dismissed) return null;

  return (
    <div
      className="flex items-start gap-2.5 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-900 dark:text-amber-200"
      data-testid="banner-storage-fallback"
      role="status"
    >
      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
      <div className="flex-1 leading-snug">
        <span className="font-medium">Storage unavailable in this preview.</span>{" "}
        Your work will live only in this tab. Download the project to run
        locally for persistent IndexedDB storage.
      </div>
      <button
        onClick={() => setDismissed(true)}
        className="shrink-0 rounded p-0.5 hover:bg-amber-500/20"
        data-testid="button-dismiss-storage-banner"
        aria-label="Dismiss banner"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
