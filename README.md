# Lumen — AI Docs Editor

A local-first, AI-augmented markdown workspace. Google Drive-like folder/document organization, a markdown editor with formatting toolbar and GitHub-style Write/Preview tabs, BYOK AI actions (Summarize / Rewrite / Expand / Q&A) with a human-in-the-loop guardrail, and full workspace import/export.

## Stack

- **Frontend:** React + Vite + TypeScript + Tailwind CSS + shadcn/ui + TanStack Query (hash routing via wouter)
- **Backend:** Express + Drizzle ORM + SQLite (better-sqlite3)
- **AI:** Official `openai` and `@anthropic-ai/sdk` packages (BYOK, server-side calls)

## Run locally

Requires Node 20+.

```bash
npm install
npm run dev
```

Open http://localhost:5050 (override with `PORT=xxxx npm run dev`).

## Build for production

```bash
npm run build
NODE_ENV=production node dist/index.cjs
```

## Architecture

- `shared/schema.ts` — Drizzle tables + Zod schemas (folders, documents, settings) shared between client and server
- `server/routes.ts` — REST routes for folders, documents, settings, AI execute, import/export
- `server/storage.ts` — storage layer over SQLite (CRUD, search, cascading delete, first-load seed)
- `server/lib/providers/` — `LLMProvider` interface with OpenAI + Anthropic implementations, guardrail, and action prompts
- `client/src/pages/` — `Editor.tsx` (main workspace) and `Settings.tsx` (BYOK keys + model)
- `client/src/components/` — `Sidebar`, `MarkdownEditor`, `EditorToolbar`, `AIPanel`, `ClarificationDialog`, `ImportExport`, `Logo`

## BYOK & data

- API keys are stored in the local SQLite database (`data.db`) and only used server-side. The browser never sees them after saving.
- All workspace data (folders, documents) is persisted in `data.db` next to the server process.

## Human-in-the-loop

Every AI action runs through a safety gate first: the model is asked whether intent is ambiguous, context is insufficient, or the action would substantially overwrite content. If yes, the user answers up to three clarifying questions before the action runs. Rewrite/Expand results are never auto-applied — they land in a preview pane with Apply/Discard buttons.

## Known limitations

- Single-user, no auth. Anyone with the URL shares the same database.
- The deployed sandbox blocks browser storage APIs (localStorage/IndexedDB), which is why persistence lives in server-side SQLite.
