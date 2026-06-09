# Ask Domo

A Gemini-Enterprise-style conversational AI assistant that runs as a Domo custom app (client-side React + Vite + `ryuu.js`). Ask natural-language questions; the assistant answers from **datasets** (NL→SQL) or **documents** (RAG over filesets), choosing automatically. Each answer is a card with **Answer · Data · Source** tabs (the table + generated SQL, or the source files, live as peer tabs — never inline with the prose).

## Architecture

```
React UI (App.tsx, components/)
  └─ services/
       chatService     orchestrates: route → data pipeline | doc pipeline | chat
       aiRouter        LLM classifier: data | doc | chat (+ picks the dataset)
       domoService     spine — /domo/ai/v1/text/generation, /text/sql, fileset RAG
       discoveryService    instance-wide DATASETS via the Code Engine proxy
       appdbService    ChatThreads (history) + QuestionLog (analytics)
       identity        signed-in user (greeting + log)
codeEngine/ask-domo-catalog/   the server-side dataset catalog+query proxy
```

**Why a Code Engine proxy?** A sandboxed custom app (via `domo.post`) can only reach `/domo/ai/*`, AppDB, and *manifest-mapped* dataset aliases — it **cannot enumerate datasets**. Filesets, by contrast, *are* discoverable from the sandbox (`/domo/files/v1/filesets/search`). So documents are instance-wide for free; **datasets need the CE proxy** (`listDatasets` / `getSchema` / `runSql`) to be instance-wide without baking IDs into the manifest.

## Data persistence (AppDB)

- `ChatThreads` — one doc per conversation (`title`, timestamps, `userId`, `messagesJson`). Powers the sidebar history.
- `QuestionLog` — one doc per question asked (`userId`, `userName`, `text`, `route`, `datasetUsed`, `sql`, `latencyMs`, `threadId`, `timestamp`). Flat, for analytics.

## Local dev

```bash
npm install
npm run typecheck   # tsc --noEmit
npm run build       # vite build -> dist/
npm run dev         # local dev server (needs proxyId in manifest, see below)
```

## Deploy to `domo-elliott-leonard` (initial build)

> Target instance: **domo-elliott-leonard.domo.com** (single-user dev instance — CE service-identity governance risk is moot here; revisit before any multi-tenant use).

1. **Create the AppDB collections** `ChatThreads` and `QuestionLog` (Domo UI, or `cli/appdb-collection-create`). They're declared in `public/manifest.json` but must also exist + be wired to the card (gotchas #4).

2. **Create the Code Engine package** `ask-domo-catalog` with the three functions in `codeEngine/ask-domo-catalog/functions.js` (contract in `package-spec.json`; create uses `inputs`, not `parameters`). **Release v1.0.0** (`POST /api/codeengine/v2/packages/{id}/versions/1.0.0/release`). Copy the resulting `packageId` into all three `packagesMapping` entries in `public/manifest.json` (replace `REPLACE_WITH_PACKAGE_ID`).

3. **Publish the app** (Go CLI):
   ```bash
   domo auth login --token   # select domo-elliott-leonard
   npm run build
   cd dist                   # publish from INSIDE dist (gotchas: publish-from-dist)
   domo app publish --build-dir .
   ```
   `public/manifest.json` now pins `id: 7a17cc57-1b5b-4c95-b6c6-93606090dc46` (the published design on domo-elliott-leonard) so re-publishing **updates** this design rather than creating a duplicate. **If you ever publish to a different instance, delete that `id` first** (cross-instance 403 gotcha).

### Deployments

| Instance | Design id | CE package id (v1.0.0) | Card / proxyId | Manifest |
|---|---|---|---|---|
| domo-elliott-leonard | `7a17cc57-1b5b-4c95-b6c6-93606090dc46` | `495fe700-e170-4962-98f9-f934484d7f84` | `78a66afb-9dad-4997-a53c-61b05b15c2cb` | `public/manifest.json` |
| modocorp | `f2e2698b-a63b-419f-8b39-02237a9c100d` | `8540dbe2-54e7-48ff-a61d-7ade0ce3d24f` | `29055040-2bbd-4c8d-b99a-aabd5866d06a` | `manifest.modocorp.json` |
| everydayhealth | `c5b94f49-08a8-44e6-918f-006ba8aefd1d` | `30ae5aee-b364-40e9-82b1-d1ae2754b31b` (v1.0.2, all 4 fns) | `7431bf07-3433-42c2-b93f-cefd04f3c3e6` | `manifest.everydayhealth.json` |

> **`searchDatasets` must be exported (CE v1.0.2, everydayhealth):** the picker's name search silently returned nothing because `searchDatasets` was defined in `functions.js` but missing from `module.exports` (only `listDatasets`/`getSchema`/`runSql` were exported). On the LAMBDA runtime an unexported-but-manifest-declared function fails at call time with `"Function searchDatasets not found in package, is it private?"` — browse worked only because `listDatasets` was exported. Always cross-check `module.exports` against the manifest `functions[]`. Test a CE function headlessly: `POST /api/codeengine/v2/packages/{id}/versions/{ver}/functions/{name}` (sync; returns `status`/`result`/`stderr`).

> **Large-instance browse fix (CE v1.0.1, everydayhealth):** the old `listDatasets` browse path (no query) looped the entire catalog. On everydayhealth (~3,261 datasets) that's 66 serial calls / ~140s → it exceeded the CE execution timeout, so the app's dataset load never resolved and the starter-recommendations spinner hung forever. v1.0.1 returns the **200 most-recently-created datasets in one `/api/data/ui/v3/datasources/search` call** (`fieldSorts: [{field:"create_date", sortOrder:"DESC"}]`, ~1.9s). Relevance search (`searchDatasets`) still covers the full catalog, so data-question recall is unchanged. Rolling this to elliott/modocorp = `deploy_search_fn.py <inst> <pkgId> <newVer>` + bump that card's context `packageMapping` version.

**Re-publishing:** each instance has its own design id + CE packageId, so use that instance's manifest. For modocorp: `npm run build` → copy `manifest.modocorp.json` to `dist/manifest.json` → `domo app publish --build-dir ./dist --profile modocorp.domo.com`. For everydayhealth: same flow with `manifest.everydayhealth.json` → `--profile everydayhealth.domo.com`. (`public/manifest.json` is the elliott-leonard manifest; `domo app publish --build-dir ./dist` from a normal build targets elliott-leonard.) Always `domo auth login <server>` / pass `--profile` so the CLI doesn't drift to the wrong instance.

**First-time deploy to a NEW instance** (how everydayhealth was stood up, 2026-06-08): (1) `codeEngine/deploy_fresh_package.py <instanceKey> 1.0.0` creates + releases `ask-domo-catalog` fresh with all four functions in a single v1.0.0 (no 1.0.6/1.0.7 history) — note `environment` must be `LAMBDA` (not the older `NODEJS` enum elliott reports); (2) build a `manifest.<instance>.json` with **no** `id`/`proxyId` and `packagesMapping` pointing at the new packageId @ 1.0.0; (3) build → copy to `dist/manifest.json` → publish → pin the returned design `id`; (4) `codeEngine/create_card.py <instanceKey> manifest.<instance>.json "Ask Domo"` creates the context (collections + `packageMapping` bound up front) + card and prints the `proxyId` + provisioned collection UUIDs; pin the `proxyId`.

**Code Engine wiring (important):** the CE package must be bound on the **card context** `packageMapping`, not only in the design manifest. A card created with `packageMapping: []` will NOT resolve `domo.post('/domo/codeengine/v2/packages/{alias}')` even though the published manifest has `packagesMapping`. Bind it at context-create time (modocorp) or PUT the context afterward (elliott-leonard). See the `create-app-card` skill.

4. **Create a card instance**, map the two collections in the UI, and (for local dev) paste the card's `proxyId` into `public/manifest.json`.

5. Ask a data question ("revenue by region…") and a doc question ("refund policy…") to exercise both paths.

## Notes / scope (v1)

- The Gemini sidebar (Search / Library / **Agents** / pins) is **look-and-feel only** — inert in v1. Functional: New chat, Chats history (AppDB), the composer.
- The `@mention` / `/tools` placeholder text and the "Auto" model pill are **decorative** in v1.
- No token streaming (AI service is request/response) → a "thinking" indicator, then the full answer.
