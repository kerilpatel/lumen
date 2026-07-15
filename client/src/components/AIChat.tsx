import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { aiRequest } from "@/lib/queryClient";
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
  MessageSquare,
  Pencil,
  Undo2,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import ReactDiffViewer, { DiffMethod } from "react-diff-viewer-continued";
import { useToast } from "@/hooks/use-toast";
import type { AIChatResponse, AIEditResponse, ChatImage, SettingsWithFlags } from "@/lib/types";
import { MAX_IMAGES, MAX_IMAGE_BYTES } from "@shared/schema";
import { useTheme } from "@/lib/theme";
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
  onApplyEdit: (newContent: string) => void;
}

type ChatRole = "user" | "assistant";
type Mode = "chat" | "edit";

interface ChatMsg {
  id: string;
  role: ChatRole;
  content: string;
  images?: ChatImage[];
  clarification?: { questions: string[]; answered: boolean };
  pending?: boolean;
  // Edit-mode artifacts
  editTurn?: {
    instruction: string;
    previousContent: string;
    newContent: string;
    applied: boolean;
    discarded: boolean;
  };
}

type PresetAction = "summarize" | "qa";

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
  onApplyEdit,
}: AIChatProps) {
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>("chat");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [attachedImages, setAttachedImages] = useState<ChatImage[]>([]);
  const [pendingPreset, setPendingPreset] = useState<PresetAction | null>(null);
  const [contextMode, setContextMode] = useState<"selection" | "fullDoc" | "none">(
    selection.text.trim().length > 0 ? "selection" : "fullDoc",
  );
  const [clarificationDraft, setClarificationDraft] = useState<Record<string, string[]>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Edit-mode active proposal (the one above the composer)
  const [pendingEdit, setPendingEdit] = useState<{
    msgId: string;
    instruction: string;
    previousContent: string;
    newContent: string;
  } | null>(null);
  // Undo snapshot after Apply
  const [undoSnapshot, setUndoSnapshot] = useState<{
    previousContent: string;
    appliedAt: number;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const settingsQ = useQuery<SettingsWithFlags>({ queryKey: ["/api/settings"] });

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
    setPendingEdit(null);
    setUndoSnapshot(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId]);

  // Auto-expire the undo snapshot after 5s.
  useEffect(() => {
    if (!undoSnapshot) return;
    const t = setTimeout(() => setUndoSnapshot(null), 5000);
    return () => clearTimeout(t);
  }, [undoSnapshot]);

  // Smooth scroll to bottom on new messages.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, messages[messages.length - 1]?.content, messages[messages.length - 1]?.pending, pendingEdit]);

  // Autosize textarea (cap ~6 rows).
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    const max = 6 * 22 + 16; // ~6 lines
    ta.style.height = Math.min(ta.scrollHeight, max) + "px";
  }, [input]);

  const credsReady = useMemo(() => {
    if (!settingsQ.data) return false;
    return settingsQ.data.preferredProvider === "openai"
      ? settingsQ.data.hasOpenaiKey
      : settingsQ.data.hasAnthropicKey;
  }, [settingsQ.data]);

  function buildCreds() {
    const s = settingsQ.data;
    if (!s) throw new Error("Settings not loaded");
    const apiKey = s.preferredProvider === "openai" ? s.openaiKey : s.anthropicKey;
    if (!apiKey) {
      throw new Error(`Add your ${s.preferredProvider} API key in Settings before using AI.`);
    }
    return {
      provider: s.preferredProvider,
      apiKey,
      model: s.preferredModel || (s.preferredProvider === "openai" ? "gpt-4o-mini" : "claude-3-5-sonnet-latest"),
    };
  }

  // ---------- Chat mode ----------

  const sendChat = useMutation({
    mutationFn: async (vars: {
      payload: {
        messages: { role: ChatRole; content: string; images?: ChatImage[] }[];
        context: { selectedText?: string; fullDoc?: string; docTitle?: string };
        presetAction?: PresetAction;
        clarificationAnswers?: string[];
      };
    }): Promise<AIChatResponse> => {
      const creds = buildCreds();
      const res = await aiRequest("/api/ai/chat", { ...vars.payload, creds });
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

  async function runChatRequest(opts: {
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

  async function handleSendChat(opts?: { presetAction?: PresetAction; overrideText?: string }) {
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

    await runChatRequest({ history, presetAction: opts?.presetAction });
  }

  function handleAnswerChatClarification(assistantId: string) {
    const answers = clarificationDraft[assistantId] ?? [];
    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId && m.clarification
          ? { ...m, clarification: { ...m.clarification, answered: true } }
          : m,
      ),
    );
    const history = messages.filter((m) => !m.pending);
    runChatRequest({ history, clarificationAnswers: answers });
  }

  // ---------- Edit mode ----------

  const sendEdit = useMutation({
    mutationFn: async (vars: {
      instruction: string;
      currentDoc: string;
      docTitle?: string;
      images?: ChatImage[];
      clarificationAnswers?: string[];
    }): Promise<AIEditResponse> => {
      const creds = buildCreds();
      const res = await aiRequest("/api/ai/edit", { ...vars, creds });
      return res.json();
    },
  });

  async function runEditRequest(opts: {
    instruction: string;
    images?: ChatImage[];
    clarificationAnswers?: string[];
    userMsgId: string; // the chat-transcript msg associated with this edit turn
  }) {
    const assistantId = uid();
    setMessages((prev) => [
      ...prev,
      { id: assistantId, role: "assistant", content: "", pending: true },
    ]);

    try {
      const data = await sendEdit.mutateAsync({
        instruction: opts.instruction,
        currentDoc: fullDoc,
        docTitle: docTitle || undefined,
        images: opts.images && opts.images.length > 0 ? opts.images : undefined,
        clarificationAnswers: opts.clarificationAnswers,
      });

      if (data.needsClarification && data.questions && data.questions.length > 0) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  pending: false,
                  content: "Before I rewrite the document — quick questions:",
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

      const newContent = data.newContent ?? "";
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                pending: false,
                content: "Proposed edit ready — review the diff below.",
                editTurn: {
                  instruction: opts.instruction,
                  previousContent: fullDoc,
                  newContent,
                  applied: false,
                  discarded: false,
                },
              }
            : m,
        ),
      );
      setPendingEdit({
        msgId: assistantId,
        instruction: opts.instruction,
        previousContent: fullDoc,
        newContent,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Edit failed";
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      toast({ title: "AI edit failed", description: message, variant: "destructive" });
    }
    void opts.userMsgId;
  }

  async function handleSendEdit() {
    const text = input.trim();
    if (!text) return;
    if (sendEdit.isPending) return;
    // If a diff is currently displayed, clear it — new instruction supersedes.
    if (pendingEdit) setPendingEdit(null);

    const userMsg: ChatMsg = {
      id: uid(),
      role: "user",
      content: text,
      images: attachedImages.length > 0 ? attachedImages : undefined,
    };
    setMessages((prev) => [...prev.filter((m) => !m.pending), userMsg]);
    const imgs = attachedImages;
    setInput("");
    setAttachedImages([]);

    await runEditRequest({ instruction: text, images: imgs, userMsgId: userMsg.id });
  }

  function handleAnswerEditClarification(assistantId: string) {
    const answers = clarificationDraft[assistantId] ?? [];
    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId && m.clarification
          ? { ...m, clarification: { ...m.clarification, answered: true } }
          : m,
      ),
    );
    // The instruction is the most recent user message in the transcript.
    const lastUser = [...messages].reverse().find((m) => m.role === "user" && !m.pending);
    const instruction = lastUser?.content ?? "";
    const imgs = lastUser?.images;
    if (!instruction) return;
    runEditRequest({
      instruction,
      images: imgs,
      clarificationAnswers: answers,
      userMsgId: lastUser?.id ?? "",
    });
  }

  function handleApplyEdit() {
    if (!pendingEdit) return;
    onApplyEdit(pendingEdit.newContent);
    setUndoSnapshot({ previousContent: pendingEdit.previousContent, appliedAt: Date.now() });
    setMessages((prev) =>
      prev.map((m) =>
        m.id === pendingEdit.msgId && m.editTurn
          ? { ...m, editTurn: { ...m.editTurn, applied: true } }
          : m,
      ),
    );
    setPendingEdit(null);
    toast({ title: "Document updated", description: "Click Undo within 5s to revert." });
  }

  function handleDiscardEdit() {
    if (!pendingEdit) return;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === pendingEdit.msgId && m.editTurn
          ? { ...m, editTurn: { ...m.editTurn, discarded: true } }
          : m,
      ),
    );
    setPendingEdit(null);
  }

  function handleUndo() {
    if (!undoSnapshot) return;
    onApplyEdit(undoSnapshot.previousContent);
    setUndoSnapshot(null);
    toast({ title: "Reverted to previous version" });
  }

  // ---------- Shared ----------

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

  const isPending = mode === "chat" ? sendChat.isPending : sendEdit.isPending;
  const sendDisabled =
    isPending ||
    (mode === "chat"
      ? input.trim().length === 0 && attachedImages.length === 0
      : input.trim().length === 0);

  const selectionCharCount = selection.text.length;
  const placeholder =
    mode === "chat"
      ? "Ask Lumen anything about this document…"
      : "Describe the edit you want…";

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

      {/* Mode toggle */}
      <div className="px-4 pt-3 pb-1">
        <div className="inline-flex rounded-full border border-border bg-muted/40 p-0.5 text-xs">
          <ModeTab
            label="Chat"
            icon={<MessageSquare className="h-3 w-3" />}
            active={mode === "chat"}
            onClick={() => setMode("chat")}
            testId="tab-mode-chat"
          />
          <ModeTab
            label="Edit"
            icon={<Pencil className="h-3 w-3" />}
            active={mode === "edit"}
            onClick={() => setMode("edit")}
            testId="tab-mode-edit"
          />
        </div>
      </div>

      {/* Quick action chips (chat mode only) */}
      {mode === "chat" && (
        <div className="px-4 pt-3 pb-2 flex gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 gap-1.5 text-xs rounded-full"
            onClick={() => insertPreset("summarize")}
            disabled={isPending}
            data-testid="chip-preset-summarize"
          >
            <FileText className="h-3 w-3" /> Summarize
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 gap-1.5 text-xs rounded-full"
            onClick={() => insertPreset("qa")}
            disabled={isPending}
            data-testid="chip-preset-qa"
          >
            <HelpCircle className="h-3 w-3" /> Q&A
          </Button>
        </div>
      )}

      {mode === "edit" && (
        <div className="px-4 pt-3 pb-1 text-[11px] text-muted-foreground leading-snug" data-testid="text-edit-mode-help">
          AI will rewrite the entire document. You'll see a diff before applying.
        </div>
      )}

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto lumen-scroll px-3 py-3 space-y-3"
        data-testid="container-chat-messages"
      >
        {messages.length === 0 && (
          <EmptyChatState mode={mode} hasSelection={hasSelection} selectionLen={selectionCharCount} />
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
            onClarificationSubmit={() =>
              mode === "edit" ? handleAnswerEditClarification(m.id) : handleAnswerChatClarification(m.id)
            }
          />
        ))}
      </div>

      {/* Diff preview (edit mode) */}
      {pendingEdit && (
        <DiffPreview
          previousContent={pendingEdit.previousContent}
          newContent={pendingEdit.newContent}
          onApply={handleApplyEdit}
          onDiscard={handleDiscardEdit}
        />
      )}

      {/* Undo bar */}
      {undoSnapshot && (
        <div
          className="border-t border-border bg-primary/10 px-3 py-2 flex items-center gap-2"
          data-testid="row-undo-edit"
        >
          <Check className="h-3.5 w-3.5 text-primary shrink-0" />
          <span className="text-xs flex-1">Document updated.</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-xs gap-1"
            onClick={handleUndo}
            data-testid="button-undo-edit"
          >
            <Undo2 className="h-3 w-3" /> Undo
          </Button>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-border bg-background/40 px-3 pt-2 pb-3">
        {/* Context row — chat mode only */}
        {mode === "chat" && (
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
        )}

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
                if (mode === "chat") {
                  handleSendChat({ presetAction: pendingPreset ?? undefined });
                } else {
                  handleSendEdit();
                }
              }
            }}
            placeholder={placeholder}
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
              disabled={isPending || attachedImages.length >= MAX_IMAGES}
              data-testid="button-attach-image"
              aria-label="Attach image"
            >
              <Paperclip className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              className="h-7 w-7"
              onClick={() => (mode === "chat" ? handleSendChat({ presetAction: pendingPreset ?? undefined }) : handleSendEdit())}
              disabled={sendDisabled}
              data-testid="button-send-chat"
              aria-label="Send"
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
            </Button>
          </div>
        </div>

        {!credsReady && settingsQ.data && (
          <div className="mt-1.5 px-1 text-[10px] text-amber-600 dark:text-amber-400" data-testid="text-no-key-warning">
            No API key for {settingsQ.data.preferredProvider}. Set one in Settings.
          </div>
        )}
        <div className="mt-1.5 px-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <ShieldCheck className="h-3 w-3" />
          <span>
            {mode === "chat"
              ? "Press Enter to send · Shift+Enter for newline"
              : "Enter to request edit · Diff preview before any change"}
          </span>
        </div>
      </div>
    </div>
  );
}

function ModeTab({
  label,
  icon,
  active,
  onClick,
  testId,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      onClick={onClick}
      data-testid={testId}
      data-active={active ? "true" : "false"}
      className={cn(
        "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors",
        active
          ? "bg-background shadow-sm text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
      type="button"
    >
      {icon}
      {label}
    </button>
  );
}

function EmptyChatState({
  mode,
  hasSelection,
  selectionLen,
}: {
  mode: Mode;
  hasSelection: boolean;
  selectionLen: number;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4">
      <div className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary mb-3">
        {mode === "chat" ? <Sparkles className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
      </div>
      <div className="text-sm font-medium">
        {mode === "chat" ? "Talk to Lumen" : "Describe an edit"}
      </div>
      <p className="text-[12px] text-muted-foreground mt-1 leading-relaxed max-w-[260px]">
        {mode === "chat" ? (
          <>
            Ask questions, brainstorm, or workshop a passage.{" "}
            {hasSelection
              ? `Your selection (${selectionLen} chars) will be sent as context.`
              : "Your full document will be sent as context."}
          </>
        ) : (
          <>Try: <em>"Make the intro punchier"</em>, <em>"convert to bullet points"</em>, or <em>"add a conclusion section"</em>. You'll review a diff before any changes apply.</>
        )}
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

function DiffPreview({
  previousContent,
  newContent,
  onApply,
  onDiscard,
}: {
  previousContent: string;
  newContent: string;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  // react-diff-viewer-continued style override for our color palette.
  const styles = useMemo(
    () => ({
      variables: {
        light: {
          diffViewerBackground: "hsl(var(--background))",
          diffViewerColor: "hsl(var(--foreground))",
          addedBackground: "rgba(34, 197, 94, 0.10)",
          addedColor: "hsl(var(--foreground))",
          removedBackground: "rgba(239, 68, 68, 0.10)",
          removedColor: "hsl(var(--foreground))",
          wordAddedBackground: "rgba(34, 197, 94, 0.30)",
          wordRemovedBackground: "rgba(239, 68, 68, 0.30)",
          addedGutterBackground: "rgba(34, 197, 94, 0.18)",
          removedGutterBackground: "rgba(239, 68, 68, 0.18)",
          gutterBackground: "hsl(var(--muted))",
          gutterBackgroundDark: "hsl(var(--muted))",
          highlightBackground: "hsl(var(--accent))",
          highlightGutterBackground: "hsl(var(--accent))",
          codeFoldGutterBackground: "hsl(var(--muted))",
          codeFoldBackground: "hsl(var(--muted))",
          emptyLineBackground: "hsl(var(--background))",
          gutterColor: "hsl(var(--muted-foreground))",
          addedGutterColor: "hsl(var(--foreground))",
          removedGutterColor: "hsl(var(--foreground))",
          codeFoldContentColor: "hsl(var(--muted-foreground))",
          diffViewerTitleBackground: "hsl(var(--muted))",
          diffViewerTitleColor: "hsl(var(--foreground))",
          diffViewerTitleBorderColor: "hsl(var(--border))",
        },
        dark: {
          diffViewerBackground: "hsl(var(--background))",
          diffViewerColor: "hsl(var(--foreground))",
          addedBackground: "rgba(34, 197, 94, 0.12)",
          addedColor: "hsl(var(--foreground))",
          removedBackground: "rgba(239, 68, 68, 0.12)",
          removedColor: "hsl(var(--foreground))",
          wordAddedBackground: "rgba(34, 197, 94, 0.35)",
          wordRemovedBackground: "rgba(239, 68, 68, 0.35)",
          addedGutterBackground: "rgba(34, 197, 94, 0.22)",
          removedGutterBackground: "rgba(239, 68, 68, 0.22)",
          gutterBackground: "hsl(var(--muted))",
          gutterBackgroundDark: "hsl(var(--muted))",
          highlightBackground: "hsl(var(--accent))",
          highlightGutterBackground: "hsl(var(--accent))",
          codeFoldGutterBackground: "hsl(var(--muted))",
          codeFoldBackground: "hsl(var(--muted))",
          emptyLineBackground: "hsl(var(--background))",
          gutterColor: "hsl(var(--muted-foreground))",
          addedGutterColor: "hsl(var(--foreground))",
          removedGutterColor: "hsl(var(--foreground))",
          codeFoldContentColor: "hsl(var(--muted-foreground))",
          diffViewerTitleBackground: "hsl(var(--muted))",
          diffViewerTitleColor: "hsl(var(--foreground))",
          diffViewerTitleBorderColor: "hsl(var(--border))",
        },
      },
      contentText: { fontSize: "11.5px", lineHeight: "1.5", fontFamily: "var(--font-mono, ui-monospace, monospace)" },
      gutter: { fontSize: "10px", minWidth: "32px", padding: "0 6px" },
      line: { padding: 0 },
    }),
    [],
  );

  return (
    <div className="border-t border-border bg-muted/30 px-3 pt-2 pb-2" data-testid="diff-preview">
      <div className="flex items-center justify-between mb-1.5 px-0.5">
        <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">
          Proposed edit
        </div>
        <div className="flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-xs"
            onClick={onDiscard}
            data-testid="button-discard-edit"
          >
            Discard
          </Button>
          <Button
            size="sm"
            className="h-6 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
            onClick={onApply}
            data-testid="button-apply-edit"
          >
            <Check className="h-3 w-3 mr-1" /> Apply
          </Button>
        </div>
      </div>
      <div className="max-h-64 overflow-auto rounded-md border border-border lumen-scroll bg-background">
        <ReactDiffViewer
          oldValue={previousContent}
          newValue={newContent}
          splitView={false}
          hideLineNumbers={false}
          useDarkTheme={isDark}
          compareMethod={DiffMethod.WORDS}
          styles={styles}
        />
      </div>
    </div>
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

            {msg.editTurn && (
              <div className="mt-1.5 text-[11px] text-muted-foreground italic">
                {msg.editTurn.applied
                  ? "Applied to document."
                  : msg.editTurn.discarded
                    ? "Discarded."
                    : "Awaiting your review above."}
              </div>
            )}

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
      {!msg.pending && msg.content && !msg.clarification && !msg.editTurn && (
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
