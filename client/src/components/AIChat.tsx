import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  Sparkles,
  FileText,
  HelpCircle,
  Paperclip,
  Send,
  X,
  Loader2,
  Copy,
  ClipboardPaste,
  Check,
  Image as ImageIcon,
  ShieldCheck,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useToast } from "@/hooks/use-toast";
import type { AIChatResponse, ChatImage } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Selection {
  start: number;
  end: number;
  text: string;
}

interface AIChatProps {
  activeDocId: string | null;
  docTitle: string;
  fullDoc: string;
  selection: Selection;
  onClose: () => void;
  onInsertToDoc: (text: string) => void;
}

type ChatRole = "user" | "assistant";

interface ChatMsg {
  id: string;
  role: ChatRole;
  content: string;
  images?: ChatImage[];
  // Assistant-only: pending clarification questions returned by the guardrail.
  clarification?: { questions: string[]; answered: boolean };
  // Pending typing indicator for streaming-feel
  pending?: boolean;
}

type PresetAction = "summarize" | "qa";

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function AIChat({
  activeDocId,
  docTitle,
  fullDoc,
  selection,
  onClose,
  onInsertToDoc,
}: AIChatProps) {
  const { toast } = useToast();
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [attachedImages, setAttachedImages] = useState<ChatImage[]>([]);
  const [pendingPreset, setPendingPreset] = useState<PresetAction | null>(null);
  const [contextMode, setContextMode] = useState<"selection" | "fullDoc" | "none">(
    selection.text.trim().length > 0 ? "selection" : "fullDoc",
  );
  const [clarificationDraft, setClarificationDraft] = useState<Record<string, string[]>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasSelection = selection.text.trim().length > 0;

  // When selection appears, prefer selection. When selection disappears, fall back to full doc.
  useEffect(() => {
    if (hasSelection) setContextMode("selection");
    else if (contextMode === "selection") setContextMode("fullDoc");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSelection]);

  // Transient: clear conversation when active doc changes.
  useEffect(() => {
    setMessages([]);
    setInput("");
    setAttachedImages([]);
    setPendingPreset(null);
    setClarificationDraft({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId]);

  // Smooth scroll to bottom on new messages.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, messages[messages.length - 1]?.content, messages[messages.length - 1]?.pending]);

  // Autosize textarea (cap ~6 rows).
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    const max = 6 * 22 + 16; // ~6 lines
    ta.style.height = Math.min(ta.scrollHeight, max) + "px";
  }, [input]);

  const sendChat = useMutation({
    mutationFn: async (vars: {
      payload: {
        messages: { role: ChatRole; content: string; images?: ChatImage[] }[];
        context: { selectedText?: string; fullDoc?: string; docTitle?: string };
        presetAction?: PresetAction;
        clarificationAnswers?: string[];
      };
    }): Promise<AIChatResponse> => {
      const res = await apiRequest("POST", "/api/ai/chat", vars.payload);
      return res.json();
    },
  });

  function buildContext() {
    return {
      selectedText: contextMode === "selection" && hasSelection ? selection.text : undefined,
      fullDoc: contextMode === "fullDoc" ? fullDoc : undefined,
      docTitle: docTitle || undefined,
    };
  }

  async function runRequest(opts: {
    history: ChatMsg[];
    presetAction?: PresetAction;
    clarificationAnswers?: string[];
  }) {
    const assistantId = uid();
    setMessages((prev) => [
      ...prev,
      { id: assistantId, role: "assistant", content: "", pending: true },
    ]);

    try {
      const data = await sendChat.mutateAsync({
        payload: {
          messages: opts.history.map((m) => ({
            role: m.role,
            content: m.content,
            images: m.images,
          })),
          context: buildContext(),
          presetAction: opts.presetAction,
          clarificationAnswers: opts.clarificationAnswers,
        },
      });

      if (data.needsClarification && data.questions && data.questions.length > 0) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  pending: false,
                  content: "I want to make sure I get this right — a couple of quick questions:",
                  clarification: { questions: data.questions!, answered: false },
                }
              : m,
          ),
        );
        setClarificationDraft((d) => ({
          ...d,
          [assistantId]: data.questions!.map(() => ""),
        }));
        return;
      }

      const result = data.result ?? "";
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, content: result, pending: false } : m)),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Chat failed";
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      toast({ title: "AI chat failed", description: message, variant: "destructive" });
    } finally {
      setPendingPreset(null);
    }
  }

  async function handleSend(opts?: { presetAction?: PresetAction; overrideText?: string }) {
    const text = (opts?.overrideText ?? input).trim();
    if (!text && attachedImages.length === 0) return;
    if (sendChat.isPending) return;

    const userMsg: ChatMsg = {
      id: uid(),
      role: "user",
      content: text,
      images: attachedImages.length > 0 ? attachedImages : undefined,
    };
    const history = [...messages.filter((m) => !m.pending), userMsg];
    setMessages(history);
    setInput("");
    setAttachedImages([]);
    setPendingPreset(opts?.presetAction ?? null);

    await runRequest({ history, presetAction: opts?.presetAction });
  }

  function handleAnswerClarification(assistantId: string) {
    const answers = clarificationDraft[assistantId] ?? [];
    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId && m.clarification
          ? { ...m, clarification: { ...m.clarification, answered: true } }
          : m,
      ),
    );
    // The follow-up message is the most recent user message that triggered clarif.
    // We send the same conversation but with clarificationAnswers attached.
    const history = messages.filter((m) => !m.pending);
    runRequest({ history, clarificationAnswers: answers });
  }

  function insertPreset(kind: PresetAction) {
    const tpl =
      kind === "summarize"
        ? hasSelection
          ? "Summarize the selected text."
          : "Summarize this document."
        : "I have a question about this document: ";
    setInput(tpl);
    setTimeout(() => textareaRef.current?.focus(), 0);
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const incoming = Array.from(files);

    if (attachedImages.length + incoming.length > MAX_IMAGES) {
      toast({
        title: "Max 4 images per message.",
        description: "Remove some images before adding more.",
        variant: "destructive",
      });
      return;
    }

    const accepted: ChatImage[] = [];
    for (const f of incoming) {
      if (!ALLOWED_MIMES.includes(f.type)) {
        toast({
          title: "Unsupported image format.",
          description: `${f.name}: only PNG, JPEG, WEBP, and GIF are supported.`,
          variant: "destructive",
        });
        continue;
      }
      if (f.size > MAX_IMAGE_BYTES) {
        toast({
          title: "Image too large (max 5MB).",
          description: f.name,
          variant: "destructive",
        });
        continue;
      }
      try {
        const dataUrl = await readAsDataUrl(f);
        accepted.push({ dataUrl, mimeType: f.type });
      } catch {
        toast({
          title: "Could not read image.",
          description: f.name,
          variant: "destructive",
        });
      }
    }
    if (accepted.length > 0) {
      setAttachedImages((prev) => [...prev, ...accepted]);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleCopy(text: string, id: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedId(id);
        setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1200);
      })
      .catch(() => {
        toast({ title: "Could not copy", variant: "destructive" });
      });
  }

  const sendDisabled =
    sendChat.isPending ||
    (input.trim().length === 0 && attachedImages.length === 0);

  const selectionCharCount = selection.text.length;

  return (
    <div className="flex flex-col h-full bg-card/30 border-l border-border">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
        <div className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary/15 text-primary">
          <Sparkles className="h-3.5 w-3.5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold leading-tight">Lumen AI</div>
          <div className="text-[11px] text-muted-foreground leading-tight flex items-center gap-1.5">
            <span className="inline-block h-1 w-1 rounded-full bg-muted-foreground/60" />
            <span>ephemeral · clears on close</span>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={onClose}
          data-testid="button-close-ai-chat"
          aria-label="Close AI chat"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Quick action chips */}
      <div className="px-4 pt-3 pb-2 flex gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 gap-1.5 text-xs rounded-full"
          onClick={() => insertPreset("summarize")}
          disabled={sendChat.isPending}
          data-testid="chip-preset-summarize"
        >
          <FileText className="h-3 w-3" /> Summarize
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 gap-1.5 text-xs rounded-full"
          onClick={() => insertPreset("qa")}
          disabled={sendChat.isPending}
          data-testid="chip-preset-qa"
        >
          <HelpCircle className="h-3 w-3" /> Q&A
        </Button>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto lumen-scroll px-3 py-3 space-y-3"
        data-testid="container-chat-messages"
      >
        {messages.length === 0 && (
          <EmptyChatState hasSelection={hasSelection} selectionLen={selectionCharCount} />
        )}
        {messages.map((m) => (
          <ChatBubble
            key={m.id}
            msg={m}
            onCopy={(t) => handleCopy(t, m.id)}
            copied={copiedId === m.id}
            onInsertToDoc={onInsertToDoc}
            clarificationDraft={clarificationDraft[m.id]}
            onClarificationChange={(idx, val) => {
              setClarificationDraft((d) => {
                const arr = [...(d[m.id] ?? [])];
                arr[idx] = val;
                return { ...d, [m.id]: arr };
              });
            }}
            onClarificationSubmit={() => handleAnswerClarification(m.id)}
          />
        ))}
      </div>

      {/* Composer */}
      <div className="border-t border-border bg-background/40 px-3 pt-2 pb-3">
        {/* Context row */}
        <div className="flex items-center gap-1.5 flex-wrap mb-2" data-testid="row-chat-context">
          {hasSelection && (
            <ContextChip
              label={`Selection · ${selectionCharCount} chars`}
              active={contextMode === "selection"}
              onClick={() => setContextMode(contextMode === "selection" ? "none" : "selection")}
              testId="chip-context-selection"
            />
          )}
          <ContextChip
            label="Full document"
            active={contextMode === "fullDoc"}
            onClick={() => setContextMode(contextMode === "fullDoc" ? "none" : "fullDoc")}
            testId="chip-context-fulldoc"
          />
          {attachedImages.length > 0 && (
            <span className="text-[10px] text-muted-foreground uppercase tracking-wider ml-auto">
              {attachedImages.length}/{MAX_IMAGES} images
            </span>
          )}
        </div>

        {/* Image thumbnails */}
        {attachedImages.length > 0 && (
          <div className="flex gap-1.5 mb-2 flex-wrap" data-testid="row-image-attachments">
            {attachedImages.map((img, i) => (
              <div key={i} className="relative h-12 w-12 rounded-md overflow-hidden border border-border bg-muted">
                <img src={img.dataUrl} alt="" className="h-full w-full object-cover" />
                <button
                  onClick={() => setAttachedImages((p) => p.filter((_, idx) => idx !== i))}
                  className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-foreground text-background flex items-center justify-center hover:bg-foreground/80"
                  aria-label="Remove image"
                  data-testid={`button-remove-image-${i}`}
                >
                  <X className="h-2.5 w-2.5" strokeWidth={3} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Composer row */}
        <div className="relative rounded-lg border border-border bg-background focus-within:ring-1 focus-within:ring-ring transition-shadow">
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Ask Lumen anything about this document…"
            rows={1}
            className="resize-none border-0 focus-visible:ring-0 shadow-none text-sm min-h-[40px] py-2.5 pr-[78px] lumen-scroll"
            data-testid="textarea-chat-input"
          />
          <div className="absolute right-1.5 bottom-1.5 flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept={ALLOWED_MIMES.join(",")}
              multiple
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
              data-testid="input-attach-images"
            />
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => fileInputRef.current?.click()}
              disabled={sendChat.isPending || attachedImages.length >= MAX_IMAGES}
              data-testid="button-attach-image"
              aria-label="Attach image"
            >
              <Paperclip className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              className="h-7 w-7"
              onClick={() => handleSend({ presetAction: pendingPreset ?? undefined })}
              disabled={sendDisabled}
              data-testid="button-send-chat"
              aria-label="Send"
            >
              {sendChat.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
            </Button>
          </div>
        </div>

        <div className="mt-1.5 px-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <ShieldCheck className="h-3 w-3" />
          <span>Press Enter to send · Shift+Enter for newline</span>
        </div>
      </div>
    </div>
  );
}

function EmptyChatState({
  hasSelection,
  selectionLen,
}: {
  hasSelection: boolean;
  selectionLen: number;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4">
      <div className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary mb-3">
        <Sparkles className="h-4 w-4" />
      </div>
      <div className="text-sm font-medium">Talk to Lumen</div>
      <p className="text-[12px] text-muted-foreground mt-1 leading-relaxed max-w-[260px]">
        Ask questions, brainstorm, or workshop a passage.{" "}
        {hasSelection
          ? `Your selection (${selectionLen} chars) will be sent as context.`
          : "Your full document will be sent as context."}
      </p>
    </div>
  );
}

function ContextChip({
  label,
  active,
  onClick,
  testId,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider transition-colors",
        active
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
      )}
      data-testid={testId}
      type="button"
    >
      {active && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
      {label}
    </button>
  );
}

function ChatBubble({
  msg,
  onCopy,
  copied,
  onInsertToDoc,
  clarificationDraft,
  onClarificationChange,
  onClarificationSubmit,
}: {
  msg: ChatMsg;
  onCopy: (text: string) => void;
  copied: boolean;
  onInsertToDoc: (text: string) => void;
  clarificationDraft?: string[];
  onClarificationChange: (idx: number, val: string) => void;
  onClarificationSubmit: () => void;
}) {
  if (msg.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1" data-testid={`msg-user-${msg.id}`}>
        {msg.images && msg.images.length > 0 && (
          <div className="flex gap-1 flex-wrap justify-end max-w-[85%]">
            {msg.images.map((img, i) => (
              <img
                key={i}
                src={img.dataUrl}
                alt=""
                className="h-16 w-16 object-cover rounded-md border border-border"
              />
            ))}
          </div>
        )}
        {msg.content && (
          <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary text-primary-foreground px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap break-words">
            {msg.content}
          </div>
        )}
      </div>
    );
  }

  // Assistant
  return (
    <div className="flex flex-col items-start gap-1.5" data-testid={`msg-assistant-${msg.id}`}>
      <div className="max-w-[92%] rounded-2xl rounded-bl-md bg-muted/60 px-3 py-2 text-[13px] leading-relaxed">
        {msg.pending ? (
          <TypingDots />
        ) : (
          <>
            <article className="lumen-prose !text-[13px] !max-w-none lumen-chat-prose">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content || " "}</ReactMarkdown>
            </article>

            {msg.clarification && !msg.clarification.answered && (
              <div className="mt-2 space-y-2">
                {msg.clarification.questions.map((q, i) => (
                  <div key={i} className="space-y-1">
                    <div className="text-[11px] text-muted-foreground">
                      {i + 1}. {q}
                    </div>
                    <Input
                      value={clarificationDraft?.[i] ?? ""}
                      onChange={(e) => onClarificationChange(i, e.target.value)}
                      className="h-7 text-xs bg-background"
                      placeholder="Your answer…"
                      data-testid={`input-clarification-${msg.id}-${i}`}
                    />
                  </div>
                ))}
                <Button
                  size="sm"
                  className="h-7 text-xs gap-1.5"
                  onClick={onClarificationSubmit}
                  data-testid={`button-answer-continue-${msg.id}`}
                >
                  <Check className="h-3 w-3" /> Answer & continue
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {!msg.pending && msg.content && !msg.clarification && (
        <div className="flex gap-1 pl-1">
          <button
            onClick={() => onCopy(msg.content)}
            className="text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground flex items-center gap-1 px-1.5 py-0.5 rounded hover-elevate"
            data-testid={`button-copy-${msg.id}`}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? "Copied" : "Copy"}
          </button>
          <button
            onClick={() => onInsertToDoc(msg.content)}
            className="text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground flex items-center gap-1 px-1.5 py-0.5 rounded hover-elevate"
            data-testid={`button-insert-doc-${msg.id}`}
          >
            <ClipboardPaste className="h-3 w-3" /> Insert into doc
          </button>
        </div>
      )}
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex items-center gap-1 py-1" data-testid="typing-indicator">
      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60 animate-[lumenDot_1.2s_ease-in-out_infinite]" style={{ animationDelay: "0s" }} />
      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60 animate-[lumenDot_1.2s_ease-in-out_infinite]" style={{ animationDelay: "0.15s" }} />
      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60 animate-[lumenDot_1.2s_ease-in-out_infinite]" style={{ animationDelay: "0.3s" }} />
    </div>
  );
}

// Suppress unused import warning for ImageIcon (kept available for future use)
void ImageIcon;
