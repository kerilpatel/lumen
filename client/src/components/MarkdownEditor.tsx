import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { EditorToolbar } from "./EditorToolbar";

interface MarkdownEditorProps {
  content: string;
  onChange: (next: string) => void;
  onSelectionChange?: (selection: { start: number; end: number; text: string }) => void;
}

export function MarkdownEditor({ content, onChange, onSelectionChange }: MarkdownEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [local, setLocal] = useState(content);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const skipSync = useRef(false);

  // Sync external changes only when not editing locally
  useEffect(() => {
    if (!skipSync.current) setLocal(content);
    skipSync.current = false;
  }, [content]);

  useEffect(() => {
    setLocal(content);
  }, [content]);

  const handleSelection = () => {
    const ta = textareaRef.current;
    if (!ta || !onSelectionChange) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    onSelectionChange({ start, end, text: ta.value.slice(start, end) });
  };

  const handleToolbarChange = (next: string, cursor?: { start: number; end: number }) => {
    skipSync.current = true;
    setLocal(next);
    onChange(next);
    if (cursor && onSelectionChange) {
      onSelectionChange({ start: cursor.start, end: cursor.end, text: next.slice(cursor.start, cursor.end) });
    }
  };

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as "write" | "preview")}
      className="flex flex-col h-full w-full"
    >
      <div className="flex items-center px-4 pt-2 border-b border-border bg-background shrink-0">
        <TabsList className="bg-transparent h-9 p-0 gap-1">
          <TabsTrigger
            value="write"
            className="data-[state=active]:bg-muted data-[state=active]:shadow-none rounded-md px-3 h-8 text-xs"
            data-testid="tab-write"
          >
            Write
          </TabsTrigger>
          <TabsTrigger
            value="preview"
            className="data-[state=active]:bg-muted data-[state=active]:shadow-none rounded-md px-3 h-8 text-xs"
            data-testid="tab-preview"
          >
            Preview
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent
        value="write"
        className="flex-1 flex flex-col min-h-0 m-0 data-[state=inactive]:hidden"
        forceMount
        data-testid="content-write"
      >
        <EditorToolbar
          textareaRef={textareaRef}
          value={local}
          onChange={handleToolbarChange}
        />
        <div className="flex-1 overflow-auto lumen-scroll">
          <div className="mx-auto max-w-[720px] px-8 py-10 h-full">
            <textarea
              ref={textareaRef}
              className="lumen-textarea"
              value={local}
              onChange={(e) => {
                const next = e.target.value;
                skipSync.current = true;
                setLocal(next);
                onChange(next);
              }}
              onSelect={handleSelection}
              onKeyUp={handleSelection}
              onMouseUp={handleSelection}
              placeholder="Start writing in markdown…"
              spellCheck
              data-testid="textarea-editor"
            />
          </div>
        </div>
      </TabsContent>

      <TabsContent
        value="preview"
        className="flex-1 m-0 overflow-auto lumen-scroll data-[state=inactive]:hidden"
        data-testid="content-preview"
      >
        <div className="mx-auto max-w-[720px] px-8 py-10">
          <article className="lumen-prose" data-testid="markdown-preview">
            {local.trim().length === 0 ? (
              <p className="text-muted-foreground italic">Nothing to preview yet. Start writing in the Write tab.</p>
            ) : (
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{local}</ReactMarkdown>
            )}
          </article>
        </div>
      </TabsContent>
    </Tabs>
  );
}
