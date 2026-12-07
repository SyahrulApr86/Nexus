"use client";

import { useEffect, useId, useState } from "react";
import { DEFAULT_BASE_URL, PRESETS, isCommandCode } from "@/lib/ai/url";
import { Bar, nf } from "@/components/workspace/ui";
import { AiError, aiApi, announceSettings, type AiProvider, type AiSettings } from "./ai-api";
import "./ai.css";

/*
 * Settings → AI: bring your own key. Pick a provider (or a preset), paste a key, load the models,
 * save. The key is write-only: after saving, only "•••• last4" is shown, and changing the base URL
 * to another host means entering the key again (the server drops it).
 */

const errorText = (e: unknown) => (e instanceof AiError ? e.message : "That didn’t work. Try again.");

const FIELD = "h-10 w-full rounded-lg border border-control bg-sheet px-3 text-[16px] text-fg placeholder:text-faint md:text-[14px]";
const BUTTON =
  "inline-flex h-9 shrink-0 items-center whitespace-nowrap justify-center rounded-md border border-control px-4 text-[13px] font-medium transition-colors hover:border-fg hover:bg-hover disabled:opacity-50 pointer-coarse:h-11";
const PRIMARY =
  "inline-flex h-9 items-center justify-center rounded-md bg-accent px-4 text-[13px] font-medium text-navy transition-[filter] hover:brightness-95 disabled:opacity-50 pointer-coarse:h-11";

type Draft = {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  zdr: boolean;
  dailyRequests: number;
  dailyTokens: number;
};

const EMPTY: Draft = {
  provider: "anthropic",
  baseUrl: DEFAULT_BASE_URL.anthropic,
  model: "",
  apiKey: "",
  zdr: false,
  dailyRequests: 200,
  dailyTokens: 2_000_000,
};

export function AiSettingsSection() {
  const id = useId();
  const [saved, setSaved] = useState<AiSettings | null>(null);
  const [usage, setUsage] = useState<{ requests: number; tokens: number } | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [models, setModels] = useState<{ id: string; name: string }[]>([]);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    aiApi.settings().then(
      ({ settings, usage }) => {
        if (!live) return;
        setSaved(settings);
        setUsage(usage);
        if (settings)
          setDraft({
            provider: settings.provider,
            baseUrl: settings.baseUrl,
            model: settings.model,
            apiKey: "",
            zdr: settings.zdr,
            dailyRequests: settings.dailyRequests,
            dailyTokens: settings.dailyTokens,
          });
        setLoaded(true);
      },
      (e: unknown) => live && setLoadError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const keyKept = !!saved?.hasKey && !draft.apiKey && sameHost(saved.baseUrl, draft.baseUrl);

  const pickPreset = (pid: string) => {
    const p = PRESETS.find((x) => x.id === pid);
    if (!p) return;
    setDraft((d) => ({ ...d, provider: p.provider, baseUrl: p.baseUrl, zdr: isCommandCode(p.baseUrl) }));
    setModels([]);
  };

  const test = async () => {
    setTesting(true);
    setError(null);
    setStatus("");
    try {
      const r = await aiApi.models({ provider: draft.provider, baseUrl: draft.baseUrl, apiKey: draft.apiKey || undefined, zdr: draft.zdr });
      setModels(r.models);
      if (!draft.model && r.models[0]) set("model", r.models[0].id);
      setStatus(r.models.length ? `Connected. ${nf.format(r.models.length)} models available.` : "Connected, but the provider listed no models. Type a model id.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setStatus("");
    try {
      const r = await aiApi.save({
        provider: draft.provider,
        baseUrl: draft.baseUrl,
        model: draft.model.trim(),
        apiKey: draft.apiKey.trim() || undefined,
        zdr: draft.zdr,
        dailyRequests: draft.dailyRequests,
        dailyTokens: draft.dailyTokens,
      });
      setSaved(r.settings);
      announceSettings();
      setDraft((d) => ({ ...d, apiKey: "", baseUrl: r.settings.baseUrl }));
      setStatus(r.settings.hasKey ? "Saved." : "Saved. Add your API key to start chatting.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const forgetKey = async () => {
    try {
      await aiApi.forgetKey();
      announceSettings();
      setSaved((s) => (s ? { ...s, hasKey: false, keyLast4: null, keyUnreadable: false } : s));
      setStatus("Key removed.");
    } catch (e) {
      setError(errorText(e));
    }
  };

  if (loadError) return <p className="py-4 text-[14px] text-negative">{loadError}</p>;
  if (!loaded)
    return (
      <div className="space-y-3 py-4" aria-busy="true">
        <span className="sr-only">Loading…</span>
        <Bar w="60%" />
        <Bar w="90%" h={36} />
        <Bar w="90%" h={36} />
      </div>
    );

  const presetId = PRESETS.find((p) => p.provider === draft.provider && p.baseUrl === draft.baseUrl)?.id ?? "";

  return (
    <div className="ai-settings space-y-5 py-4 text-[14px]">
      <p className="max-w-prose leading-5 text-muted">
        The assistant uses your own API key, billed to your provider account. Nexus has no key of its own. Your key is stored encrypted on
        this server and is never shown again after you save it.
      </p>

      <fieldset>
        <legend className="mb-2 text-[13px] font-medium text-fg">Provider</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {PRESETS.map((p) => (
            <label key={p.id} className="ai-choice">
              <input type="radio" name={`${id}-preset`} checked={presetId === p.id} onChange={() => pickPreset(p.id)} />
              <span>
                <span className="block font-medium text-fg">{p.label}</span>
                <span className="block text-[12px] leading-4 text-muted">{p.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <label htmlFor={`${id}-format`} className="mb-1.5 block text-[13px] font-medium text-muted">
            API format
          </label>
          <select
            id={`${id}-format`}
            className={FIELD}
            value={draft.provider}
            onChange={(e) => set("provider", e.target.value as AiProvider)}
          >
            <option value="anthropic">Anthropic-compatible</option>
            <option value="openai">OpenAI-compatible</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-url`} className="mb-1.5 block text-[13px] font-medium text-muted">
            Base URL
          </label>
          <input
            id={`${id}-url`}
            className={`${FIELD} ai-mono`}
            value={draft.baseUrl}
            onChange={(e) => {
              set("baseUrl", e.target.value);
              setModels([]);
            }}
            spellCheck={false}
            autoComplete="off"
            inputMode="url"
            translate="no"
          />
        </div>
      </div>

      <div>
        <label htmlFor={`${id}-key`} className="mb-1.5 block text-[13px] font-medium text-muted">
          API key
        </label>
        <div className="flex gap-2">
          <input
            id={`${id}-key`}
            type="password"
            className={FIELD}
            value={draft.apiKey}
            onChange={(e) => set("apiKey", e.target.value)}
            placeholder={keyKept ? `Saved key ••••${saved?.keyLast4 ?? ""} (leave empty to keep it)` : "Paste your key"}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${id}-key-hint`}
          />
          {saved?.hasKey && (
            <button type="button" className={BUTTON} onClick={forgetKey}>
              Remove key
            </button>
          )}
        </div>
        <p id={`${id}-key-hint`} className="mt-1.5 text-[12px] leading-4 text-muted">
          {saved?.keyUnreadable
            ? "Your saved key can’t be read any more (the server’s secret changed). Paste it again."
            : saved?.hasKey && !sameHost(saved.baseUrl, draft.baseUrl)
              ? "The base URL points at another host, so the saved key won’t be used there. Paste a key for it."
              : "Sent only to the base URL above, from this server."}
        </p>
      </div>

      <div>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor={`${id}-model`} className="mb-1.5 block text-[13px] font-medium text-muted">
              Model
            </label>
            <input
              id={`${id}-model`}
              className={`${FIELD} ai-mono`}
              list={`${id}-models`}
              value={draft.model}
              onChange={(e) => set("model", e.target.value)}
              placeholder="e.g. claude-opus-5-5"
              spellCheck={false}
              autoComplete="off"
              translate="no"
            />
            <datalist id={`${id}-models`}>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </datalist>
          </div>
          <button type="button" className={BUTTON} onClick={test} disabled={testing || (!draft.apiKey && !keyKept)}>
            {testing ? "Testing…" : "Test connection"}
          </button>
        </div>
        <p className="mt-1.5 text-[12px] leading-4 text-muted">Test connection checks the key and loads the models you can pick from.</p>
      </div>

      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" checked={draft.zdr} onChange={(e) => set("zdr", e.target.checked)} />
        <span>
          <span className="block font-medium text-fg">Zero data retention</span>
          <span className="block text-[12px] leading-4 text-muted">
            Sends <code className="mcp-inline-code">x-cmd-zdr: 1</code>: Command Code then routes only to providers that keep nothing, or refuses
            the request. Other providers ignore it.
          </span>
        </span>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-req`} className="mb-1.5 block text-[13px] font-medium text-muted">
            Requests per day
          </label>
          <input
            id={`${id}-req`}
            type="number"
            min={1}
            max={10000}
            className={FIELD}
            value={draft.dailyRequests}
            onChange={(e) => set("dailyRequests", Math.max(1, Math.min(10000, Number(e.target.value) || 1)))}
          />
        </div>
        <div>
          <label htmlFor={`${id}-tok`} className="mb-1.5 block text-[13px] font-medium text-muted">
            Tokens per day
          </label>
          <input
            id={`${id}-tok`}
            type="number"
            min={1000}
            max={100000000}
            step={1000}
            className={FIELD}
            value={draft.dailyTokens}
            onChange={(e) => set("dailyTokens", Math.max(1000, Math.min(100_000_000, Number(e.target.value) || 1000)))}
          />
        </div>
      </div>
      {usage && (
        <p className="text-[12px] text-muted tabular">
          Used today: {nf.format(usage.requests)} requests, {nf.format(usage.tokens)} tokens.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={PRIMARY} onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <p role="status" className="text-[13px] text-muted">
          {status}
        </p>
      </div>
      {error && (
        <p role="alert" className="text-[13px] text-negative">
          {error}
        </p>
      )}
    </div>
  );
}

function sameHost(a: string, b: string) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}
