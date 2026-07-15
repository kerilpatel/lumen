import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChevronUp, ChevronDown, X } from "lucide-react";

interface Match {
  start: number;
  end: number;
}

interface FindReplaceBarProps {
  content: string;
  onNavigate: (start: number, end: number) => void;
  onReplace: (next: string, cursor: { start: number; end: number }) => void;
  onClose: () => void;
}

function findMatches(content: string, query: string): Match[] {
  if (!query) return [];
  const lower = content.toLowerCase();
  const q = query.toLowerCase();
  const matches: Match[] = [];
  let idx = 0;
  while (true) {
    const found = lower.indexOf(q, idx);
    if (found === -1) break;
    matches.push({ start: found, end: found + query.length });
    idx = found + query.length;
  }
  return matches;
}

/**
 * Lightweight find/replace overlay for the plain-textarea markdown editor.
 * Plain case-insensitive substring matching only — no regex mode, single
 * document — that's the right-sized scope for this editor.
 */
export function FindReplaceBar({ content, onNavigate, onReplace, onClose }: FindReplaceBarProps) {
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const matches = useMemo(() => findMatches(content, findQuery), [content, findQuery]);

  useEffect(() => {
    findInputRef.current?.focus();
    findInputRef.current?.select();
  }, []);

  useEffect(() => {
    setMatchIndex(0);
  }, [findQuery, content]);

  useEffect(() => {
    if (matches.length === 0) return;
    const m = matches[matchIndex % matches.length];
    onNavigate(m.start, m.end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchIndex, matches]);

  const goNext = () => {
    if (matches.length === 0) return;
    setMatchIndex((i) => (i + 1) % matches.length);
  };
  const goPrev = () => {
    if (matches.length === 0) return;
    setMatchIndex((i) => (i - 1 + matches.length) % matches.length);
  };

  // onReplace ultimately routes through the toolbar's applyEdit, which itself
  // schedules a requestAnimationFrame that refocuses the textarea (to restore
  // cursor position after toolbar actions like Bold). That would steal focus
  // back out of the find bar right after we reclaim it — including breaking
  // Escape-to-close, since a disabled "Replace All" button (once no matches
  // remain) also drops focus. Refocus one frame later so we win that race.
  const refocusFindInput = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        findInputRef.current?.focus();
      });
    });
  };

  const replaceOne = () => {
    if (matches.length === 0) return;
    const m = matches[matchIndex % matches.length];
    const next = content.slice(0, m.start) + replaceQuery + content.slice(m.end);
    const cursorEnd = m.start + replaceQuery.length;
    onReplace(next, { start: cursorEnd, end: cursorEnd });
    refocusFindInput();
  };

  const replaceAll = () => {
    if (matches.length === 0) return;
    let result = "";
    let cursor = 0;
    for (const m of matches) {
      result += content.slice(cursor, m.start) + replaceQuery;
      cursor = m.end;
    }
    result += content.slice(cursor);
    onReplace(result, { start: 0, end: 0 });
    refocusFindInput();
  };

  return (
    <div
      className="absolute top-full right-3 z-20 mt-1 flex items-center gap-1 rounded-md border border-border bg-popover shadow-md px-2 py-1.5"
      data-testid="find-replace-bar"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (e.shiftKey) goPrev();
          else goNext();
        }
      }}
    >
      <Input
        ref={findInputRef}
        value={findQuery}
        onChange={(e) => setFindQuery(e.target.value)}
        placeholder="Find…"
        className="h-7 w-36 text-xs"
        data-testid="input-find"
      />
      <span className="text-[10px] text-muted-foreground w-10 text-center tabular-nums">
        {matches.length > 0 ? `${(matchIndex % matches.length) + 1}/${matches.length}` : "0/0"}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={goPrev}
        disabled={matches.length === 0}
        data-testid="button-find-prev"
        aria-label="Previous match"
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={goNext}
        disabled={matches.length === 0}
        data-testid="button-find-next"
        aria-label="Next match"
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </Button>
      <div className="mx-1 h-5 w-px bg-border/70" aria-hidden="true" />
      <Input
        value={replaceQuery}
        onChange={(e) => setReplaceQuery(e.target.value)}
        placeholder="Replace…"
        className="h-7 w-32 text-xs"
        data-testid="input-replace"
      />
      <Button
        variant="ghost"
        size="sm"
        className="h-7 text-xs px-2"
        onClick={replaceOne}
        disabled={matches.length === 0}
        data-testid="button-replace-one"
      >
        Replace
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 text-xs px-2"
        onClick={replaceAll}
        disabled={matches.length === 0}
        data-testid="button-replace-all"
      >
        All
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={onClose}
        data-testid="button-find-close"
        aria-label="Close find and replace"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
