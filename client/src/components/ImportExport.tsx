import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Download, Upload } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { queryClient } from "@/lib/queryClient";
import * as storage from "@/lib/storage";
import { useToast } from "@/hooks/use-toast";
import type { Document } from "@/lib/types";

interface ImportExportProps {
  currentDoc: Document | null;
}

export function ImportExport({ currentDoc }: ImportExportProps) {
  const { toast } = useToast();
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const mdInputRef = useRef<HTMLInputElement | null>(null);

  const triggerDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const exportWorkspace = async () => {
    try {
      const data = await storage.exportWorkspace();
      triggerDownload(
        `lumen-workspace-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(data, null, 2),
        "application/json",
      );
      toast({ title: "Workspace exported" });
    } catch (err) {
      toast({ title: "Export failed", description: err instanceof Error ? err.message : "", variant: "destructive" });
    }
  };

  const exportCurrentMd = () => {
    if (!currentDoc) {
      toast({ title: "No document open" });
      return;
    }
    const safe = currentDoc.title.replace(/[^\w\-]+/g, "_") || "document";
    triggerDownload(`${safe}.md`, currentDoc.content, "text/markdown");
  };

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await storage.importWorkspace({
        folders: Array.isArray(parsed.folders) ? parsed.folders : [],
        documents: Array.isArray(parsed.documents) ? parsed.documents : [],
      });
      queryClient.invalidateQueries({ queryKey: ["/api/folders"] });
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      toast({ title: "Workspace imported" });
    } catch (err) {
      toast({ title: "Import failed", description: err instanceof Error ? err.message : "", variant: "destructive" });
    }
  };

  const handleMdImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const title = file.name.replace(/\.md$/i, "").replace(/_/g, " ");
      await storage.createDocument({ title, content: text, folderId: null });
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      toast({ title: `Imported "${title}"` });
    } catch (err) {
      toast({ title: "Import failed", description: err instanceof Error ? err.message : "", variant: "destructive" });
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-8 gap-1.5" data-testid="button-import-export">
            <Download className="h-3.5 w-3.5" />
            <span className="text-xs">Import / Export</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">Export</DropdownMenuLabel>
          <DropdownMenuItem onClick={exportWorkspace} data-testid="menu-export-workspace">
            <Download className="h-3.5 w-3.5 mr-2" /> Workspace as JSON
          </DropdownMenuItem>
          <DropdownMenuItem onClick={exportCurrentMd} disabled={!currentDoc} data-testid="menu-export-md">
            <Download className="h-3.5 w-3.5 mr-2" /> Current doc as .md
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">Import</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => jsonInputRef.current?.click()} data-testid="menu-import-json">
            <Upload className="h-3.5 w-3.5 mr-2" /> Workspace JSON
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => mdInputRef.current?.click()} data-testid="menu-import-md">
            <Upload className="h-3.5 w-3.5 mr-2" /> Markdown (.md)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <input
        ref={jsonInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleJsonImport}
        data-testid="input-import-json"
      />
      <input
        ref={mdInputRef}
        type="file"
        accept=".md,text/markdown,text/plain"
        className="hidden"
        onChange={handleMdImport}
        data-testid="input-import-md"
      />
    </>
  );
}
