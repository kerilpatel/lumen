import { RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Paperclip,
  Undo2,
  Redo2,
  Bold,
  Italic,
  Heading,
  Strikethrough,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  Code,
  Table,
  Link as LinkIcon,
  Image as ImageIcon,
  Search,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { FindReplaceBar } from "./FindReplaceBar";

interface EditorToolbarProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string, cursor?: { start: number; end: number }) => void;
}

interface HistoryEntry {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const MAX_HISTORY = 50;

export function EditorToolbar({ textareaRef, value, onChange }: EditorToolbarProps) {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [findOpen, setFindOpen] = useState(false);

  const historyRef = useRef<HistoryEntry[]>([]);
  const futureRef = useRef<HistoryEntry[]>([]);
  const lastValueRef = useRef(value);

  // Track history on external value changes
  useEffect(() => {
    if (value !== lastValueRef.current) {
      const ta = textareaRef.current;
      historyRef.current.push({
        value: lastValueRef.current,
        selectionStart: ta?.selectionStart ?? 0,
        selectionEnd: ta?.selectionEnd ?? 0,
      });
      if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift();
      // Only clear future when the change is not from undo/redo
      // (undo/redo restore lastValueRef before mutating value)
      lastValueRef.current = value;
    }
  }, [value, textareaRef]);

  const applyEdit = useCallback(
    (next: string, selStart: number, selEnd: number) => {
      // Clear redo stack on any new edit
      futureRef.current = [];
      lastValueRef.current = next;
      onChange(next, { start: selStart, end: selEnd });
      // Restore cursor after React updates the textarea
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(selStart, selEnd);
      });
    },
    [onChange, textareaRef],
  );

  const getSelection = () => {
    const ta = textareaRef.current;
    if (!ta) return { start: 0, end: 0 };
    return { start: ta.selectionStart, end: ta.selectionEnd };
  };

  const wrap = (open: string, close: string = open) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const { start, end } = getSelection();
    const selected = value.slice(start, end);
    const before = value.slice(0, start);
    const after = value.slice(end);
    const next = `${before}${open}${selected}${close}${after}`;
    const newStart = start + open.length;
    const newEnd = newStart + selected.length;
    applyEdit(next, newStart, newEnd);
  };

  const insertAtCursor = (text: string, cursorOffsetFromInsertStart?: { start: number; end: number }) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const { start, end } = getSelection();
    const before = value.slice(0, start);
    const after = value.slice(end);
    const next = `${before}${text}${after}`;
    const insertStart = start;
    const newStart = cursorOffsetFromInsertStart
      ? insertStart + cursorOffsetFromInsertStart.start
      : insertStart + text.length;
    const newEnd = cursorOffsetFromInsertStart
      ? insertStart + cursorOffsetFromInsertStart.end
      : newStart;
    applyEdit(next, newStart, newEnd);
  };

  // Operate on selected lines: prefix each line, returning the new value & range
  const prefixLines = (prefix: string | ((index: number) => string)) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const { start, end } = getSelection();
    // Expand to full lines
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    let lineEnd = value.indexOf("\n", end);
    if (lineEnd === -1) lineEnd = value.length;
    const block = value.slice(lineStart, lineEnd);
    const lines = block.split("\n");
    const newLines = lines.map((ln, i) => `${typeof prefix === "function" ? prefix(i) : prefix}${ln}`);
    const newBlock = newLines.join("\n");
    const next = value.slice(0, lineStart) + newBlock + value.slice(lineEnd);
    const newStart = lineStart;
    const newEnd = lineStart + newBlock.length;
    applyEdit(next, newStart, newEnd);
  };

  // Heading: cycle ## → ### → # → none for current line
  const toggleHeading = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const { start } = getSelection();
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    let lineEnd = value.indexOf("\n", start);
    if (lineEnd === -1) lineEnd = value.length;
    const line = value.slice(lineStart, lineEnd);
    const match = line.match(/^(#{1,3})\s/);
    let newLine: string;
    let cursorShift = 0;
    if (!match) {
      newLine = `## ${line}`;
      cursorShift = 3;
    } else if (match[1] === "##") {
      newLine = line.replace(/^##\s/, "### ");
      cursorShift = 1;
    } else if (match[1] === "###") {
      newLine = line.replace(/^###\s/, "# ");
      cursorShift = -2;
    } else {
      // single # -> none
      newLine = line.replace(/^#\s/, "");
      cursorShift = -2;
    }
    const next = value.slice(0, lineStart) + newLine + value.slice(lineEnd);
    const newPos = Math.max(lineStart, start + cursorShift);
    applyEdit(next, newPos, newPos);
  };

  const toggleCode = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const { start, end } = getSelection();
    const selected = value.slice(start, end);
    if (selected.includes("\n")) {
      const before = value.slice(0, start);
      const after = value.slice(end);
      const insert = "```\n" + selected + "\n```";
      const next = before + insert + after;
      applyEdit(next, start + 4, start + 4 + selected.length);
    } else {
      wrap("`");
    }
  };

  const insertTable = () => {
    const tpl =
      "\n| Column 1 | Column 2 | Column 3 |\n| -------- | -------- | -------- |\n| Cell     | Cell     | Cell     |\n| Cell     | Cell     | Cell     |\n";
    insertAtCursor(tpl);
  };

  const insertLink = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const { start, end } = getSelection();
    const selected = value.slice(start, end);
    if (selected.length === 0) {
      // Insert [text](url) and select "text"
      const text = "[text](url)";
      const before = value.slice(0, start);
      const after = value.slice(end);
      const next = before + text + after;
      applyEdit(next, start + 1, start + 5); // selects "text"
    } else {
      const before = value.slice(0, start);
      const after = value.slice(end);
      const inserted = `[${selected}](url)`;
      const next = before + inserted + after;
      // Select "url"
      const urlStart = start + selected.length + 3;
      applyEdit(next, urlStart, urlStart + 3);
    }
  };

  const insertImage = () => {
    insertAtCursor("![alt](url)", { start: 2, end: 5 });
  };

  const undo = () => {
    const past = historyRef.current.pop();
    if (!past) return;
    futureRef.current.push({
      value,
      selectionStart: textareaRef.current?.selectionStart ?? 0,
      selectionEnd: textareaRef.current?.selectionEnd ?? 0,
    });
    if (futureRef.current.length > MAX_HISTORY) futureRef.current.shift();
    lastValueRef.current = past.value;
    onChange(past.value, { start: past.selectionStart, end: past.selectionEnd });
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(past.selectionStart, past.selectionEnd);
    });
  };

  const redo = () => {
    const fut = futureRef.current.pop();
    if (!fut) return;
    historyRef.current.push({
      value,
      selectionStart: textareaRef.current?.selectionStart ?? 0,
      selectionEnd: textareaRef.current?.selectionEnd ?? 0,
    });
    if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift();
    lastValueRef.current = fut.value;
    onChange(fut.value, { start: fut.selectionStart, end: fut.selectionEnd });
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(fut.selectionStart, fut.selectionEnd);
    });
  };

  // Attach (paperclip) → import .md inserted at cursor
  const handleAttachClick = () => {
    fileInputRef.current?.click();
  };
  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      insertAtCursor(text);
      // Also create a new doc as the import flow did before? The spec says "insert file contents at cursor".
      // We just insert; document autosave will persist.
      toast({ title: `Inserted "${file.name}"` });
    } catch (err) {
      toast({
        title: "Import failed",
        description: err instanceof Error ? err.message : "",
        variant: "destructive",
      });
    }
  };

  // Find/replace
  const handleFindNavigate = (start: number, end: number) => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(start, end);
  };
  const handleFindReplace = (next: string, cursor: { start: number; end: number }) => {
    applyEdit(next, cursor.start, cursor.end);
  };

  // Keyboard shortcuts on the textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      if (!meta) return;
      const k = e.key.toLowerCase();
      if (k === "b") {
        e.preventDefault();
        wrap("**");
      } else if (k === "i") {
        e.preventDefault();
        wrap("*");
      } else if (k === "k") {
        e.preventDefault();
        insertLink();
      } else if (k === "f") {
        e.preventDefault();
        setFindOpen(true);
      } else if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        redo();
      }
    };
    ta.addEventListener("keydown", onKeyDown);
    return () => ta.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textareaRef, value]);

  const Separator = () => (
    <div className="mx-1 h-5 w-px bg-border/70" aria-hidden="true" />
  );

  type ToolButtonProps = {
    label: string;
    shortcut?: string;
    onClick: () => void;
    testId: string;
    children: React.ReactNode;
  };
  const ToolButton = ({ label, shortcut, onClick, testId, children }: ToolButtonProps) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground hover:bg-muted"
          onClick={onClick}
          data-testid={testId}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">
        {label}
        {shortcut && <span className="ml-1.5 text-muted-foreground">{shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  );

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = isMac ? "⌘" : "Ctrl+";

  return (
    <div
      className="relative flex items-center gap-0.5 px-3 py-1.5 border-b border-border bg-background"
      data-testid="editor-toolbar"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".md,text/markdown,text/plain"
        className="hidden"
        onChange={handleFileChosen}
        data-testid="input-toolbar-attach"
      />
      <ToolButton label="Attach markdown file" onClick={handleAttachClick} testId="button-toolbar-attach">
        <Paperclip className="h-4 w-4" />
      </ToolButton>
      <Separator />
      <ToolButton label="Undo" shortcut={`${mod}Z`} onClick={undo} testId="button-toolbar-undo">
        <Undo2 className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Redo" shortcut={`${mod}⇧Z`} onClick={redo} testId="button-toolbar-redo">
        <Redo2 className="h-4 w-4" />
      </ToolButton>
      <Separator />
      <ToolButton label="Bold" shortcut={`${mod}B`} onClick={() => wrap("**")} testId="button-toolbar-bold">
        <Bold className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Italic" shortcut={`${mod}I`} onClick={() => wrap("*")} testId="button-toolbar-italic">
        <Italic className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Heading" onClick={toggleHeading} testId="button-toolbar-heading">
        <Heading className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Strikethrough" onClick={() => wrap("~~")} testId="button-toolbar-strikethrough">
        <Strikethrough className="h-4 w-4" />
      </ToolButton>
      <Separator />
      <ToolButton label="Bulleted list" onClick={() => prefixLines("- ")} testId="button-toolbar-bullet-list">
        <List className="h-4 w-4" />
      </ToolButton>
      <ToolButton
        label="Numbered list"
        onClick={() => prefixLines((i) => `${i + 1}. `)}
        testId="button-toolbar-numbered-list"
      >
        <ListOrdered className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Task list" onClick={() => prefixLines("- [ ] ")} testId="button-toolbar-task-list">
        <ListChecks className="h-4 w-4" />
      </ToolButton>
      <Separator />
      <ToolButton label="Quote" onClick={() => prefixLines("> ")} testId="button-toolbar-quote">
        <Quote className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Code" onClick={toggleCode} testId="button-toolbar-code">
        <Code className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Table" onClick={insertTable} testId="button-toolbar-table">
        <Table className="h-4 w-4" />
      </ToolButton>
      <Separator />
      <ToolButton label="Link" shortcut={`${mod}K`} onClick={insertLink} testId="button-toolbar-link">
        <LinkIcon className="h-4 w-4" />
      </ToolButton>
      <ToolButton label="Image" onClick={insertImage} testId="button-toolbar-image">
        <ImageIcon className="h-4 w-4" />
      </ToolButton>
      <Separator />
      <ToolButton
        label="Find and replace"
        shortcut={`${mod}F`}
        onClick={() => setFindOpen((o) => !o)}
        testId="button-toolbar-find"
      >
        <Search className="h-4 w-4" />
      </ToolButton>

      {findOpen && (
        <FindReplaceBar
          content={value}
          onNavigate={handleFindNavigate}
          onReplace={handleFindReplace}
          onClose={() => setFindOpen(false)}
        />
      )}
    </div>
  );
}
