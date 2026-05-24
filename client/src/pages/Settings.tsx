import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowLeft, ShieldCheck, Eye, EyeOff, Check } from "lucide-react";
import { Logo } from "@/components/Logo";
import type { SettingsWithFlags } from "@/lib/types";
import { useToast } from "@/hooks/use-toast";

const MODEL_PLACEHOLDERS = {
  openai: "e.g. gpt-4o, gpt-4o-mini, o1-preview",
  anthropic: "e.g. claude-3-5-sonnet-20241022, claude-opus-4-20250514",
};

export default function Settings() {
  const { toast } = useToast();
  const settingsQ = useQuery<SettingsWithFlags>({ queryKey: ["/api/settings"] });

  const [openaiKey, setOpenaiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [showOpenai, setShowOpenai] = useState(false);
  const [showAnthropic, setShowAnthropic] = useState(false);
  const [provider, setProvider] = useState<"openai" | "anthropic">("openai");
  const [model, setModel] = useState("");

  useEffect(() => {
    if (settingsQ.data) {
      setProvider(settingsQ.data.preferredProvider);
      setModel(settingsQ.data.preferredModel);
    }
  }, [settingsQ.data]);

  const saveMutation = useMutation({
    mutationFn: async (payload: Partial<{ openaiKey: string | null; anthropicKey: string | null; preferredProvider: "openai" | "anthropic"; preferredModel: string }>) => {
      const res = await apiRequest("PUT", "/api/settings", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings"] });
      toast({ title: "Settings saved", description: "Your changes are stored in the local database." });
    },
    onError: (err) => {
      toast({ title: "Save failed", description: err instanceof Error ? err.message : "", variant: "destructive" });
    },
  });

  const handleSaveProvider = () => {
    saveMutation.mutate({ preferredProvider: provider, preferredModel: model.trim() });
  };
  const handleSaveOpenai = () => {
    saveMutation.mutate({ openaiKey: openaiKey || null });
    setOpenaiKey("");
  };
  const handleSaveAnthropic = () => {
    saveMutation.mutate({ anthropicKey: anthropicKey || null });
    setAnthropicKey("");
  };
  const handleClearOpenai = () => saveMutation.mutate({ openaiKey: null });
  const handleClearAnthropic = () => saveMutation.mutate({ anthropicKey: null });

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex items-center gap-2 px-3 h-12 border-b border-border bg-background/80 backdrop-blur-sm">
        <Link href="/">
          <Button variant="ghost" size="sm" className="h-8 gap-1.5" data-testid="button-back-to-editor">
            <ArrowLeft className="h-4 w-4" /> Back
          </Button>
        </Link>
        <div className="flex items-center gap-1.5 text-primary ml-2">
          <Logo size={20} />
          <span className="font-semibold text-[15px] tracking-tight text-foreground" style={{ fontFamily: "var(--font-serif)" }}>Lumen</span>
        </div>
        <div className="flex-1" />
      </header>

      <main className="mx-auto max-w-2xl px-6 py-10 space-y-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ fontFamily: "var(--font-serif)" }}>Settings</h1>
          <p className="text-sm text-muted-foreground mt-1.5 leading-relaxed">
            Bring your own API key. Lumen uses it server-side to call your chosen provider. Keys are stored in this app's local SQLite database — they are never sent anywhere except the provider you select.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Provider & model</CardTitle>
            <CardDescription>Which LLM should handle AI actions and the safety check.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs uppercase tracking-wider text-muted-foreground">Provider</Label>
                <Select value={provider} onValueChange={(v) => setProvider(v as "openai" | "anthropic")}>
                  <SelectTrigger data-testid="select-provider"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai" data-testid="select-provider-openai">OpenAI</SelectItem>
                    <SelectItem value="anthropic" data-testid="select-provider-anthropic">Anthropic</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs uppercase tracking-wider text-muted-foreground">Model</Label>
                <Input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={MODEL_PLACEHOLDERS[provider]}
                  spellCheck={false}
                  autoComplete="off"
                  data-testid="input-model"
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed -mt-2" data-testid="text-model-help">
              Enter the exact model identifier from your provider's docs. Defaults to <code className="px-1 py-0.5 rounded bg-muted text-[11px]">gpt-4o-mini</code> (OpenAI) / <code className="px-1 py-0.5 rounded bg-muted text-[11px]">claude-3-5-sonnet-latest</code> (Anthropic) if left blank.
            </p>
            <Button onClick={handleSaveProvider} disabled={saveMutation.isPending} data-testid="button-save-provider">
              Save provider settings
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              OpenAI key
              {settingsQ.data?.hasOpenaiKey && <span className="inline-flex items-center gap-1 text-[11px] text-primary font-normal" data-testid="badge-openai-set"><Check className="h-3 w-3" /> Saved</span>}
            </CardTitle>
            <CardDescription>Used when provider is set to OpenAI. Get a key at platform.openai.com.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <Input
                type={showOpenai ? "text" : "password"}
                value={openaiKey}
                onChange={(e) => setOpenaiKey(e.target.value)}
                placeholder={settingsQ.data?.hasOpenaiKey ? "•••••••••• (key stored — type new to replace)" : "sk-…"}
                data-testid="input-openai-key"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => setShowOpenai((s) => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                data-testid="button-toggle-openai-visibility"
                aria-label="Toggle visibility"
              >
                {showOpenai ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleSaveOpenai} disabled={!openaiKey || saveMutation.isPending} data-testid="button-save-openai">Save key</Button>
              {settingsQ.data?.hasOpenaiKey && (
                <Button variant="ghost" onClick={handleClearOpenai} disabled={saveMutation.isPending} data-testid="button-clear-openai">Clear</Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              Anthropic key
              {settingsQ.data?.hasAnthropicKey && <span className="inline-flex items-center gap-1 text-[11px] text-primary font-normal" data-testid="badge-anthropic-set"><Check className="h-3 w-3" /> Saved</span>}
            </CardTitle>
            <CardDescription>Used when provider is set to Anthropic. Get a key at console.anthropic.com.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <Input
                type={showAnthropic ? "text" : "password"}
                value={anthropicKey}
                onChange={(e) => setAnthropicKey(e.target.value)}
                placeholder={settingsQ.data?.hasAnthropicKey ? "•••••••••• (key stored — type new to replace)" : "sk-ant-…"}
                data-testid="input-anthropic-key"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => setShowAnthropic((s) => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                data-testid="button-toggle-anthropic-visibility"
                aria-label="Toggle visibility"
              >
                {showAnthropic ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleSaveAnthropic} disabled={!anthropicKey || saveMutation.isPending} data-testid="button-save-anthropic">Save key</Button>
              {settingsQ.data?.hasAnthropicKey && (
                <Button variant="ghost" onClick={handleClearAnthropic} disabled={saveMutation.isPending} data-testid="button-clear-anthropic">Clear</Button>
              )}
            </div>
          </CardContent>
        </Card>

        <div className="flex items-start gap-2.5 rounded-md bg-muted/60 border border-border px-4 py-3 text-xs leading-relaxed text-muted-foreground" data-testid="notice-storage">
          <ShieldCheck className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <div>
            <div className="font-medium text-foreground mb-0.5">Where your keys live</div>
            Keys are persisted in Lumen's local SQLite database (<code className="px-1 py-0.5 rounded bg-background text-[11px]">data.db</code>) on the server that hosts this app. They never reach your browser after being saved and are only transmitted to the provider you select when you run an AI action.
          </div>
        </div>
      </main>
    </div>
  );
}
