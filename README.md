# Lumen — AI Docs Editor

A local-first, AI-augmented markdown workspace. Google Drive-like folder/document organization, a markdown editor with formatting toolbar and GitHub-style Write/Preview tabs, BYOK AI actions (Summarize / Rewrite / Expand / Q&A / Edit) with a human-in-the-loop guardrail, and full workspace import/export.

**All your data lives in your browser.** No server database, no account, no cloud.

## Stack

- **Frontend:** React + Vite + TypeScript + Tailwind CSS + shadcn/ui + TanStack Query (hash routing via wouter)
- **Storage:** Dexie (IndexedDB) for folders, documents, and settings — entirely browser-local
- **Backend:** Tiny Express proxy that forwards AI requests to your chosen provider (the only server-side responsibility)
- **AI:** Official `openai` and `@anthropic-ai/sdk` packages (BYOK; the API key is sent per-request in the body)

## Run locally

Requires Node 20+.

```bash
npm install
npm run dev
```

Open http://localhost:5050.

> **macOS note:** the default port is 5050 (not 5000) to avoid colliding with the AirPlay Receiver / Control Center service on macOS. Override with `PORT=<port> npm run dev`.

## Build for production

```bash
npm run build
NODE_ENV=production node dist/index.cjs
```

## Architecture

- `shared/schema.ts` — Plain TypeScript types + Zod schemas (folders, documents, settings, chat & edit request shapes)
- `client/src/lib/db.ts` — Dexie schema (`folders`, `documents`, `settings` tables)
- `client/src/lib/storage.ts` — Async CRUD + search + workspace export/import + seed; falls back to an in-memory store if IndexedDB is unavailable
- `client/src/lib/storageMode.ts` — Zustand store + runtime IndexedDB probe
- `client/src/lib/queryClient.ts` — TanStack Query routes dispatched through the local storage adapter; `aiRequest` posts to the server's AI proxy
- `server/routes.ts` — Only `POST /api/ai/chat`, `POST /api/ai/edit`, and `GET /api/health`. Provider credentials are read from each request body.
- `server/lib/providers/` — `LLMProvider` interface with OpenAI + Anthropic implementations, the guardrail check, and action prompts
- `client/src/pages/` — `Editor.tsx` (main workspace) and `Settings.tsx` (BYOK keys + model)
- `client/src/components/` — `Sidebar`, `MarkdownEditor`, `EditorToolbar`, `AIChat` (with Chat / Edit modes + diff preview), `StorageBanner`, `ImportExport`, `Logo`

## BYOK & data

- **API keys are stored in your browser's IndexedDB.** They never leave your machine except as the auth header on outbound AI requests.
- **All workspace data lives in IndexedDB.** Nothing is uploaded; nothing is shared between browsers or devices.
- Use **Import / Export** to back up or move your workspace as a single JSON file.
- If your browser blocks IndexedDB (private/preview sandboxes), Lumen automatically falls back to an in-memory workspace and shows a banner — download the project and run locally for real persistence.

## AI actions

Five AI actions are available, all in the right-hand panel:

- **Chat mode** — Summarize / Rewrite / Expand / Q&A, plus free-form chat with the whole document or a selection as context.
- **Edit mode** — Describe a change and Lumen returns a complete rewrite of the document. You see a **diff preview** above the composer with Apply (green) and Discard buttons; after applying, a 5-second Undo toast restores the previous content.

Every AI action runs through a safety gate first: the model is asked whether intent is ambiguous, context is insufficient, or the action would substantially overwrite content. If yes, you answer up to three clarifying questions before the action runs. Edit mode always forces the guardrail since it overwrites the document.

## Known limitations

- Single device. Without an export/import round-trip, your workspace doesn't follow you to another browser or computer.
- Browser preview sandboxes that block IndexedDB will fall back to in-memory storage that disappears on refresh.
