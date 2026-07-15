import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link, useParams, useLocation } from "wouter";
import { queryClient } from "@/lib/queryClient";
import * as storage from "@/lib/storage";
import type { Document } from "@/lib/types";
import { Sidebar } from "@/components/Sidebar";
import { MarkdownEditor } from "@/components/MarkdownEditor";
import { AIChat } from "@/components/AIChat";
import { ImportExport } from "@/components/ImportExport";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  PanelLeft,
  PanelRight,
  Settings as SettingsIcon,
  Sun,
  Moon,
  Sparkles,
} from "lucide-react";
import { useTheme } from "@/lib/theme";
import { useIsMobile } from "@/hooks/use-mobile";

export default function Editor() {
  const params = useParams<{ id?: string }>();
  const [, navigate] = useLocation();
  const { theme, toggle: toggleTheme } = useTheme();

  const isMobile = useIsMobile();
  const [showSidebar, setShowSidebar] = useState(!isMobile);
  const [showAI, setShowAI] = useState(!isMobile);

  useEffect(() => {
    // When mobile detection settles, close panels
    if (isMobile) {
      setShowSidebar(false);
      setShowAI(false);
    }
  }, [isMobile]);
  const [selection, setSelection] = useState<{ start: number; end: number; text: string }>({ start: 0, end: 0, text: "" });
  const [localContent, setLocalContent] = useState("");
  const [localTitle, setLocalTitle] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const isHydratingRef = useRef(false);

  // Fetch all documents to determine the default selected doc when no id
  const docsListQ = useQuery<Document[]>({ queryKey: ["/api/documents"] });
  const activeId = params.id ?? docsListQ.data?.[0]?.id ?? null;

  const docQ = useQuery<Document>({
    queryKey: ["/api/documents", activeId],
    enabled: !!activeId,
  });

  // When active doc changes, hydrate local editor state
  useEffect(() => {
    if (docQ.data) {
      isHydratingRef.current = true;
      setLocalContent(docQ.data.content);
      setLocalTitle(docQ.data.title);
      setSaveState("idle");
    }
  }, [docQ.data?.id]);

  const patchDoc = useMutation({
    mutationFn: (vars: { id: string; data: { title?: string; content?: string } }) =>
      storage.updateDocument(vars.id, vars.data),
    onSuccess: () => {
      setSaveState("saved");
      queryClient.invalidateQueries({ queryKey: ["/api/documents"], exact: false });
    },
  });

  // Debounced autosave for content
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (isHydratingRef.current) {
      isHydratingRef.current = false;
      return;
    }
    if (!activeId || !docQ.data) return;
    if (localContent === docQ.data.content) return;
    setSaveState("saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      patchDoc.mutate({ id: activeId, data: { content: localContent } });
    }, 700);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localContent, activeId]);

  // Debounced title save
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!activeId || !docQ.data) return;
    if (localTitle === docQ.data.title) return;
    if (titleTimer.current) clearTimeout(titleTimer.current);
    titleTimer.current = setTimeout(() => {
      patchDoc.mutate({ id: activeId, data: { title: localTitle || "Untitled" } });
    }, 700);
    return () => {
      if (titleTimer.current) clearTimeout(titleTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localTitle, activeId]);

  const wordCount = useMemo(() => {
    const w = localContent.trim().split(/\s+/).filter(Boolean).length;
    return w;
  }, [localContent]);

  // Insert AI chat output at the current selection/cursor in the doc.
  const handleInsertFromChat = (text: string) => {
    const insert = text.endsWith("\n") ? text : text + "\n";
    if (selection.text.length > 0) {
      // Replace selection
      const before = localContent.slice(0, selection.start);
      const after = localContent.slice(selection.end);
      setLocalContent(before + insert + after);
    } else if (selection.start > 0 || selection.end > 0) {
      // Insert at cursor
      const pos = selection.end;
      const before = localContent.slice(0, pos);
      const after = localContent.slice(pos);
      const prefix = before.length > 0 && !before.endsWith("\n") ? "\n\n" : "";
      setLocalContent(before + prefix + insert + after);
    } else {
      // Append at end
      const sep = localContent.length > 0 && !localContent.endsWith("\n") ? "\n\n" : "";
      setLocalContent(localContent + sep + insert);
    }
  };

  const selectDoc = (id: string) => navigate(`/d/${id}`);

  return (
    <div className="flex flex-col h-full w-full bg-background text-foreground overflow-hidden">
      {/* Top bar */}
      <header className="flex items-center gap-2 px-3 h-12 border-b border-border bg-background/80 backdrop-blur-sm shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => setShowSidebar((s) => !s)}
          data-testid="button-toggle-sidebar"
          aria-label="Toggle sidebar"
        >
          <PanelLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-1.5 text-primary">
          <Logo size={20} />
          <span className="font-semibold text-[15px] tracking-tight text-foreground" style={{ fontFamily: "var(--font-serif)" }}>Lumen</span>
        </div>
        <div className="flex-1 flex justify-center px-4">
          {activeId && docQ.data && (
            <Input
              value={localTitle}
              onChange={(e) => setLocalTitle(e.target.value)}
              placeholder="Untitled"
              className="max-w-md h-8 text-center text-sm border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:bg-muted/40"
              data-testid="input-doc-title"
            />
          )}
        </div>
        <div className="flex items-center gap-1">
          {activeId && (
            <span className="text-[11px] text-muted-foreground mr-2 hidden sm:inline" data-testid="text-save-state">
              {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : ""}
              {wordCount > 0 && saveState !== "saving" ? ` · ${wordCount} words` : ""}
            </span>
          )}
          <ImportExport currentDoc={docQ.data ?? null} />
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={toggleTheme}
            data-testid="button-toggle-theme"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <Link href="/settings">
            <Button variant="ghost" size="icon" className="h-8 w-8" data-testid="button-open-settings" aria-label="Open settings">
              <SettingsIcon className="h-4 w-4" />
            </Button>
          </Link>
          <Button
            variant={showAI ? "secondary" : "ghost"}
            size="icon"
            className="h-8 w-8"
            onClick={() => setShowAI((s) => !s)}
            data-testid="button-toggle-ai"
            aria-label="Toggle AI panel"
          >
            <PanelRight className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 flex overflow-hidden relative">
        {showSidebar && (
          <aside
            className={`${isMobile ? "absolute inset-y-0 left-0 z-30 w-72 shadow-xl" : "w-64"} shrink-0 border-r border-border bg-sidebar`}
            data-testid="aside-sidebar"
          >
            <Sidebar
              activeDocId={activeId}
              onSelectDoc={(id) => {
                selectDoc(id);
                if (isMobile) setShowSidebar(false);
              }}
            />
          </aside>
        )}

        <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {docsListQ.isLoading || (activeId && docQ.isLoading) ? (
            <EditorLoadingState />
          ) : activeId && docQ.data ? (
            <MarkdownEditor
              key={activeId}
              content={localContent}
              onChange={setLocalContent}
              onSelectionChange={setSelection}
            />
          ) : (
            <EmptyEditorState onNew={async () => {
              const doc = await storage.createDocument({ title: "Untitled", content: "", folderId: null });
              queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
              navigate(`/d/${doc.id}`);
            }} />
          )}
        </main>

        {showAI && (
          <aside
            className={`${isMobile ? "absolute inset-y-0 right-0 z-30 w-80 shadow-xl" : "w-80"} shrink-0`}
            data-testid="aside-ai"
          >
            <AIChat
              activeDocId={activeId}
              docTitle={localTitle}
              fullDoc={localContent}
              selection={selection}
              onClose={() => setShowAI(false)}
              onInsertToDoc={handleInsertFromChat}
              onApplyEdit={(newContent) => setLocalContent(newContent)}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function EditorLoadingState() {
  return (
    <div className="flex-1 flex items-center justify-center px-6" data-testid="text-editor-loading">
      <span className="text-xs text-muted-foreground">Loading…</span>
    </div>
  );
}

function EmptyEditorState({ onNew }: { onNew: () => void }) {
  return (
    <div className="flex-1 flex items-center justify-center px-6">
      <div className="max-w-md text-center space-y-4">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary mx-auto">
          <Sparkles className="h-5 w-5" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ fontFamily: "var(--font-serif)" }}>
          Nothing open yet
        </h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Select a document from the sidebar, or create a new one to start writing.
        </p>
        <Button onClick={onNew} data-testid="button-new-document-empty">
          New document
        </Button>
      </div>
    </div>
  );
}
