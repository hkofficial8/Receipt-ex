### 2026-10-12 - Receipt extraction service

- **What**: A standalone function, `extractReceipt(imageBytes, mimeType)`, sends a receipt image to Gemini with an explicit JSON schema, checks the reply with Zod, and returns merchant, date, totals, and line items as integer paise. Failures are classified `ExtractionError`s. Prisma money columns are now nullable integers in paise so a later save can store the same numbers. Routes were not changed.
- **Why**: Nothing previously turned an image into structured data. Isolating extraction means it can be tested with one script before a route exists, and a later worker can call the same function. Each layer owns only its own failures.
- **Flow**:
  1. `scripts/try-extraction.ts` reads a local image and picks a MIME type from the extension.
  2. `extractReceipt` rejects empty bytes or an unsupported MIME type before any network call.
  3. `lib/gemini.ts` awaits one Gemini `generateContent` call (up to 30 seconds) with `responseMimeType: "application/json"` and `responseJsonSchema`. Node is not blocked while that HTTPS request is in flight. Nothing is saved if it fails.
  4. The service rejects an empty, blocked, or truncated reply, then `parseExtraction` runs `JSON.parse` and Zod.
  5. `rupeeStringToPaise` converts printed rupee strings with string math. Arithmetic mismatches become warnings, not failures.

```mermaid
sequenceDiagram
    participant Script as tryExtraction
    participant Svc as extractionService
    participant Lib as libGemini
    participant API as GeminiAPI
    participant Zod as extractionSchema
    participant Money as utilsMoney

    Script->>Svc: extractReceipt(bytes, mimeType)
    Svc->>Lib: generateContent with responseJsonSchema
    Note over Lib,API: Await HTTPS, up to 30s. Abort becomes GEMINI_TIMEOUT.
    API-->>Svc: JSON text
    Svc->>Zod: safeParse after JSON.parse
    Svc->>Money: rupeeStringToPaise
    Svc-->>Script: ExtractedReceipt or ExtractionError
```

- **Decisions**:
  - **Decision**: Model returns rupee decimal strings; our code converts to integer paise
  - **Context**: Money has to be exact, and the model is bad at multiplying
  - **Options considered**: A. Ask Gemini for paise integers (it will mis-multiply). B. Ask for floats and `Math.round(x * 100)` (binary float edges). C. Ask for strings like `"1234.50"` and parse them with string math.
  - **Chosen**: C. The model only reads what is printed. Arithmetic stays in `utils/money.ts`, where it is unit-tested.
  - **Tradeoffs**: One small parser to maintain. Worth it, because a wrong total is the bug an interviewer will ask about.
  - **Revisit when**: A receipt uses a currency with more than two decimal places, or we need negative line items for discounts.

  - **Decision**: Explicit Gemini JSON schema, then Zod
  - **Context**: "Reply in JSON" still returns markdown, missing keys, and extra prose. A response schema only constrains shape, not our rules.
  - **Options considered**: A. Prompt-only JSON. B. Generate the Gemini schema from Zod. C. Hand-write a JSON schema beside the Zod schema.
  - **Chosen**: C, sent as `responseMimeType` plus `responseJsonSchema`. The public docs show `responseFormat`, but `@google/genai` 2.28.0 does not accept that field on `generateContent`. `responseJsonSchema` is the field this package actually sends, and it is still an explicit schema rather than a prompt request. Zod `safeParse` runs after `JSON.parse`.
  - **Tradeoffs**: Two schemas can drift. They live in one file so the drift is visible. Generating the schema from Zod was skipped because Gemini accepts only a subset of JSON Schema.
  - **Revisit when**: A newer SDK documents `responseFormat` on `generateContent` and a live call proves it is accepted.

  - **Decision**: An unreadable total is null, not a hard failure
  - **Context**: Rejecting a mostly good extraction throws away a paid API call. Phase 3 can let the user fill the total in.
  - **Options considered**: A. Reject the whole receipt. B. Return `totalPaise: null`.
  - **Chosen**: B. A nonsense string such as `"abc"` still fails validation. Blank strings are treated as unreadable.
  - **Tradeoffs**: A saved receipt can exist without a total. Whether that row is acceptable is the receipt service's decision, not this one's.
  - **Revisit when**: The product requires a total before a receipt can be stored.

  - **Decision**: Classified `ExtractionError` with `code` and `retryable`, no HTTP status
  - **Context**: Gemini timeouts, bad JSON, and validation failures are different problems. The controller and a later queue worker need to tell them apart without this service knowing about HTTP or BullMQ.
  - **Options considered**: A. Throw generic `Error`. B. Return HTTP status codes from the service. C. A small code union plus a retryable flag.
  - **Chosen**: C. Codes: `GEMINI_TIMEOUT`, `GEMINI_RATE_LIMITED`, `GEMINI_UNAVAILABLE`, `GEMINI_REQUEST_REJECTED`, `EMPTY_RESPONSE`, `INVALID_JSON`, `SCHEMA_VALIDATION_FAILED`, `UNSUPPORTED_INPUT`.
  - **Tradeoffs**: The controller mapping does not exist yet. The flag is a boolean, so "retry once" is the caller's policy.
  - **Revisit when**: The upload route or the Phase 2 worker is built.

  - **Decision**: Prisma money columns are nullable integers in paise
  - **Context**: The extraction result is integer paise. The old `Decimal` columns were rupees, so a later insert would have had to convert again.
  - **Options considered**: A. Leave `Decimal` until the receipt service. B. Migrate `total`, `price`, and add `subtotal` and `tax` to `Int` now.
  - **Chosen**: B. `quantity` stays `Decimal` because weight can be fractional. Existing decimals, if any, convert with `ROUND(column * 100)`.
  - **Tradeoffs**: The database shape changed before any route writes these columns. `GET /api/receipts` was not edited; it will return the new integers.
  - **Revisit when**: We need a currency other than INR, or fractional paise.

- **Code changes**:
  - `server/src/utils/money.ts`: `rupeeStringToPaise`.
  - `server/src/utils/money.test.ts`: conversion and rejection cases.
  - `server/src/extraction/extraction.errors.ts`: `ExtractionError`.
  - `server/src/extraction/extraction.schema.ts`: hand-written Gemini JSON schema, Zod schema, output type.
  - `server/src/extraction/extraction.service.ts`: `extractReceipt`, `parseExtraction`, warning checks, SDK error classification.
  - `server/src/extraction/extraction.parse.test.ts`: valid JSON, null total, bad JSON, bad amounts, input guard.
  - `server/src/lib/gemini.ts`: the only reader of `GEMINI_API_KEY`.
  - `server/scripts/try-extraction.ts`: one-image smoke test.
  - `server/prisma/schema.prisma` and `server/prisma/migrations/20261012003000_money_as_integer_paise/migration.sql`: paise columns. Migration applied.
  - `server/tsconfig.json`: `"types": ["node"]`.
  - `server/.env.example`, `server/.gitignore`, `server/package.json`: key name, model name, `samples/` ignore, test and `extract:try` scripts.
  - `server/src/index.ts` was not edited. `tsc` still fails there on the unfinished `multer` block.

- **Key Concepts/APIs Used**: Gemini structured output (`responseJsonSchema`), Zod `safeParse`, integer paise, classified errors, `AbortSignal.timeout`.

- **New env vars / dependencies**: `GEMINI_API_KEY`, `GEMINI_MODEL`. Packages: `@google/genai`, `zod`.

- **Interview Prep**:
  1. *Walk me through extraction?* → Hint: bytes in, validated receipt out. Gemini's schema constrains shape, Zod enforces our rules, paise conversion is our code, failures are classified and retryable or not.
  2. *Why not trust the JSON schema alone?* → Hint: schema guarantees keys and types. `"total": "abc"` can still be a string. Zod and the money parser reject that. An unreadable total is null on purpose.
  3. *Why not the simpler "ask for JSON in the prompt"?* → Hint: prompt-only JSON returns fences and missing keys. An explicit schema removes that class of failure. We still validate, because the model can be confidently wrong. Arithmetic warnings are how we show that without throwing away the receipt.

### 2026-10-12 - Synchronous receipt processing

- **What**: `POST /api/receipts` stores the image, inserts a `PROCESSING` receipt owned by an anonymous cookie, waits for Gemini, then saves `DONE` or `FAILED`. List and detail return only that browser's rows. A final database failure still returns the receipt id.
- **Why**: The row has to exist before the slow Gemini call, and one browser must not read another's receipts. Phase 1 stays synchronous. No queue.
- **Flow**:
  1. Multer rejects a missing, oversized, or wrong-type file with 400. Nothing is stored.
  2. The receipt service uploads the Multer buffer, then inserts `PROCESSING` with the storage key and `sessionId`.
  3. If the insert fails, it deletes the object and returns 500 with no id. Gemini is not called.
  4. `extractReceipt` runs on the same buffer (up to 60 seconds). The HTTP request stays open.
  5. Success writes the receipt and items in one transaction and returns 201 `DONE`. `ExtractionError` marks `FAILED`, keeps the image, and returns 201 with `errorCode`.
  6. If that final write fails twice, the row stays `PROCESSING` and the response is 500 with the id.

```mermaid
sequenceDiagram
    participant Browser
    participant Multer
    participant Controller as receipts.controller
    participant Service as receipt.service
    participant Storage as lib.storage
    participant DB as Prisma
    participant Extract as extraction.service

    Browser->>Multer: POST image
    Multer->>Controller: buffer or 400
    Controller->>Service: processUpload
    Service->>Storage: putObject
    Service->>DB: create PROCESSING
    Service->>Extract: extractReceipt buffer
    Extract-->>Service: receipt or ExtractionError
    Service->>DB: DONE or FAILED
    Controller-->>Browser: 201, or 500 with id if the row exists
```

- **Decisions**:
  - **Decision**: Insert `PROCESSING` and skip a `PENDING` update
  - **Context**: The browser never reads a status that lasts only until the next line. `PENDING` is the queued state for Phase 2.
  - **Options considered**: A. Extract, then insert once. B. Insert `PENDING`, then update to `PROCESSING`. C. Insert `PROCESSING`, then one final update.
  - **Chosen**: C. The row exists before Gemini. A crash leaves `PROCESSING`, which means the outcome is unknown.
  - **Tradeoffs**: A stuck `PROCESSING` row is possible. Phase 1 does not retry it.
  - **Revisit when**: A worker claims jobs. The route will insert `PENDING` and return 202. `extractReceipt` stays the same.

  - **Decision**: Anonymous `receipt_session` cookie owns every receipt
  - **Context**: `GET /api/receipts` returned every row. Waiting for a history page would ship that leak.
  - **Options considered**: A. Leave the list global. B. Real login. C. An httpOnly UUID cookie stored on the row.
  - **Chosen**: C. List filters on `sessionId`. Detail requires id and `sessionId`, and answers 404 for both missing and not-owned.
  - **Tradeoffs**: Clearing cookies hides old receipts. There is no account yet. The id is unguessable, not signed.
  - **Revisit when**: Phase 3 adds login. Rows can be attached to a user id.

  - **Decision**: 201 means the row was saved. 500 with an id means the row exists but the final outcome was not written.
  - **Context**: Gemini can succeed and the last Postgres write can still fail. Saying nothing was saved would cause a second upload.
  - **Options considered**: A. 500 with no body details. B. 201 for `DONE` and `FAILED`, and 500 plus `{ id, status: "PROCESSING" }` when the row exists. C. 202 and polling.
  - **Chosen**: B. No id is included only when storage or the insert failed. `FAILED` is still 201 because the image and the error code were saved.
  - **Tradeoffs**: The client must read `status` on a 201. A 500 with an id is an incomplete receipt, not a missing one.
  - **Revisit when**: The UI starts polling. The same `status` field is what it would poll.

  - **Decision**: Upload, then insert. Delete the object if the insert fails.
  - **Context**: Storage and Postgres cannot share one transaction. `imagePath` is required.
  - **Options considered**: A. Insert a row first with no key. B. Upload, insert, and best-effort delete on insert failure. C. Ignore orphans.
  - **Chosen**: B. Gemini does not run unless the row exists.
  - **Tradeoffs**: A failed delete leaves an orphaned object. The key is logged. That is acceptable at this size.
  - **Revisit when**: Orphaned objects become a storage-cost problem.

- **Code changes**:
  - `server/prisma/schema.prisma` and `server/prisma/migrations/20261012083000_receipt_status_and_session/migration.sql`: `status`, `errorCode`, `sessionId`. Migration applied.
  - `server/src/session.ts`: httpOnly cookie. Invalid values are replaced.
  - `server/src/lib/storage.ts`: Supabase Storage upload and delete. Service-role key stays on the server.
  - `server/src/receipts/upload.ts`: Multer memory storage, 5 MB, jpeg/png/webp/heic/heif.
  - `server/src/receipts/receipt.service.ts`: orchestration. Gemini gets the Multer buffer. The final save is tried twice.
  - `server/src/receipts/receipt.presenter.ts`: drops `sessionId` and `imagePath`. Adds `retryable` from the error code.
  - `server/src/receipts/receipts.controller.ts`: 400, 201, 404, and the two 500 shapes.
  - `server/src/index.ts`: CORS with credentials, receipts router. The broken Multer block is gone.
  - `server/src/extraction/extraction.errors.ts`: `retryableForCode`.
  - Tests for the cookie, the presenter, the failure paths, and the HTTP bodies.

- **Key Concepts/APIs Used**: anonymous session cookie, receipt status, compensating delete, synchronous request held open across Storage and Gemini.

- **New env vars / dependencies**: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `CLIENT_ORIGIN`. No new packages. Storage uses `fetch`.

- **Interview Prep**:
  1. *Walk me through one upload?* → Hint: Multer, storage, insert `PROCESSING`, Gemini on the buffer already in memory, then `DONE` or `FAILED` before the response. The request stays open for the Gemini wait.
  2. *Why create the row before Gemini?* → Hint: a database failure after a successful extraction would throw away a paid result. The row is also what a later retry and the history list use.
  3. *Why a cookie instead of returning every receipt?* → Hint: the list and the detail query both require `sessionId`. Another browser gets 404, including for an id it guessed. Login can replace the cookie later without changing `extractReceipt`.

### 2026-10-16 - Receipt Extractor frontend (Phase 1 UI)

- **What**: Replaced the default Vite starter page with the real single-page app. A user drops or picks a receipt image, sees a local preview and a spinner while the server works, then sees the extracted fields next to the image. A history list shows this browser's saved receipts, and clicking one loads it into the results area. Results are read-only. The style is near-black with an amber accent, a serif headline, and shadcn/ui components. Only the three existing routes are used. No backend, API, or schema changes.
- **Why**: The backend could upload, extract, list, and return a receipt, but there was no way to use it from a browser. This is the Phase 1 "working end to end" screen. Editing is left out on purpose because there is no update route yet (Phase 3).
- **Flow**:
  1. `UploadDropzone` (or the header button) passes a `File` to `useReceiptUpload.choose`, which checks type and size in the browser first. A rejected file never leaves the browser.
  2. `choose` creates an object URL for the preview, sets the phase to `uploading`, and calls `lib/api.uploadReceipt`.
  3. `uploadReceipt` sends multipart `POST /api/receipts` with `credentials: "include"` and a 90-second timeout. The request stays open while the server stores the image and waits on Gemini (up to about 60 seconds). `ProcessingCard` shows a spinner and skeleton rows meanwhile.
  4. The reply is classified as `receipt` (201, `DONE` or `FAILED`), `incomplete` (500 with an id), or `error`. The hook moves to `done`, `extractionFailed`, `incomplete`, or `requestError`.
  5. After every reply the hook calls `useReceiptHistory.refresh`, which re-fetches `GET /api/receipts`.
  6. Clicking a history row awaits `GET /api/receipts/:id` and shows the receipt with a document placeholder, because the API returns no image URL.

```mermaid
sequenceDiagram
    participant Zone as UploadDropzone
    participant Hook as useReceiptUpload
    participant Api as lib/api
    participant Server as "POST /api/receipts"
    participant History as useReceiptHistory

    Zone->>Hook: choose(file)
    Hook->>Hook: validate type and size, createObjectURL
    Hook->>Api: uploadReceipt(file)
    Api->>Server: multipart, credentials include
    Note over Api,Server: Await up to about 60s. Spinner and skeleton shown.
    alt 201
        Server-->>Hook: Receipt DONE or FAILED
    else 500 with id
        Server-->>Hook: incomplete, offer Check again
    else 400, 500, timeout, or network
        Server-->>Hook: requestError, offer Try again
    end
    Hook->>History: refresh, GET /api/receipts
```

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> idle: client check fails
    idle --> uploading: file accepted
    uploading --> done: 201 DONE
    uploading --> extractionFailed: 201 FAILED
    uploading --> incomplete: 500 with id
    uploading --> requestError: 400, 500, timeout, network
    extractionFailed --> uploading: Retry, only if retryable and file in memory
    requestError --> uploading: Try again
    incomplete --> done: Check again finds DONE
    done --> idle: Upload another
    extractionFailed --> idle: Upload another
```

- **Components and why each exists**:
  - `App.tsx`: owns the layout and connects the two hooks. Renders the dropzone when idle and the `Workspace` switch otherwise, so results appear in the same spot the user was looking at.
  - `site-header`: logo, in-page anchors (History only when rows exist), theme toggle, and the amber upload button. It only opens the file picker.
  - `hero`, `feature-cards`, `workflow-steps`: static content. The four cards list only features that work today. "Easy corrections" was left out because editing does not exist yet.
  - `upload-dropzone`: native HTML5 drag and drop. `preventDefault` on `dragover` is what makes the element accept a drop. Keyboard users tab to the "Choose receipt" button, so there is no button nested inside another clickable element.
  - `processing-card`: the waiting screen. It has the same grid as the result, so the skeleton rows sit where the real fields will appear.
  - `receipt-result`: the read-only result. Money is converted from paise to rupees only for display.
  - `receipt-field`: one label and value. It is a separate component so an editable input can replace it in Phase 3 without changing the layout.
  - `receipt-error`: one component for three failure kinds, with different titles and actions.
  - `receipt-history`: list rows with a document placeholder, total, and status badge.
  - `receipt-preview`: the image, or a placeholder when there is no local file.
  - `receipt-status-badge`: one place that maps `DONE`, `FAILED`, and `PROCESSING` to a label and icon.
  - `hooks/use-receipt-upload.ts`: the state machine, plus object URL cleanup and protection against stale replies.
  - `hooks/use-receipt-history.ts`: the list and detail fetches.
  - `hooks/use-theme.ts`: dark and light theme switching.
  - `lib/api.ts`: the only file that calls `fetch`. It returns plain result objects instead of throwing.
  - `lib/format.ts`: rupees, dates, file sizes, and error-code messages.
  - `types/receipt.ts`: mirrors `ReceiptJson` from the server presenter.

- **Decisions**:
  - **Decision**: Tailwind v4 plus shadcn/ui plus Lucide
  - **Context**: The design needed consistent spacing, colors, and radii, along with accessible base components, without looking like a generic template.
  - **Options considered**: A. Plain CSS modules (slow to keep consistent). B. MUI or Chakra (heavy and hard to restyle away from their look). C. Tailwind with shadcn/ui, which copies component source into `src/components/ui`.
  - **Chosen**: C. The design tokens live in one file (`index.css`), and the components are our own code, so they can be restyled (shadows removed, radius changed).
  - **Tradeoffs**: Long class strings. A few more small dependencies (`class-variance-authority`, `clsx`, `tailwind-merge`, `radix-ui`, `tw-animate-css`).
  - **Revisit when**: The UI grows big enough to need a shared design system across apps.

  - **Decision**: An explicit upload state machine in one hook
  - **Context**: An upload can end in five ways, and each one needs different UI and actions.
  - **Options considered**: A. Several booleans (`isLoading`, `error`, `result`), which allow impossible combinations. B. A discriminated union with a `phase` field.
  - **Chosen**: B. TypeScript forces each phase to carry exactly the data it needs. For example, `extractionFailed` always has a receipt, and `incomplete` always has an id.
  - **Tradeoffs**: Slightly more types to write.
  - **Revisit when**: Phase 2 moves to 202 plus polling, which adds a `queued` phase and a polling loop.

  - **Decision**: Read-only results, local previews only, and no new routes
  - **Context**: There is no PATCH route, and the API drops `imagePath`, so there is no image URL.
  - **Options considered**: A. Editable inputs that save nothing (fake persistence). B. Add PATCH and a signed-URL route (backend change, Phase 3). C. Read-only results, previews from `URL.createObjectURL`, and a placeholder for history.
  - **Chosen**: C. Nothing on screen pretends to be saved when it isn't.
  - **Tradeoffs**: Old receipts show no image. Corrections have to wait.
  - **Revisit when**: Phase 3 adds an update route and short-lived signed image URLs.

  - **Decision**: Validate the file in the browser and on the server
  - **Context**: A wrong type or a file over 5 MB used to cost a full upload round trip before the user saw an error.
  - **Options considered**: A. Server check only. B. Browser check only. C. Both, using the same rules.
  - **Chosen**: C. The browser check is for speed. The server check in `upload.ts` is the one that counts, because the browser check can be bypassed.
  - **Tradeoffs**: The same rules live in two places. `ACCEPTED_TYPES` sits next to a comment pointing at the server file.
  - **Revisit when**: The allowed types or the size limit change.

  - **Decision**: Retry re-posts the same file, and only when the server says the failure is `retryable`
  - **Context**: There is no retry route. Retrying a schema failure would fail the same way and waste a Gemini call.
  - **Options considered**: A. Always show Retry. B. Show Retry only when `retryable` is true and the `File` is still in memory.
  - **Chosen**: B. Retry creates a new row, and the copy says so.
  - **Tradeoffs**: A failed row stays in history next to the successful retry.
  - **Revisit when**: Phase 2 adds a worker that can re-run a job on the same row.

- **Code changes**:
  - `client/src/App.tsx`: rewritten as the single page.
  - `client/src/components/*`: `site-header`, `theme-toggle`, `hero`, `feature-cards`, `workflow-steps`, `upload-dropzone`, `processing-card`, `receipt-preview`, `receipt-result`, `receipt-field`, `receipt-error`, `receipt-status-badge`, `receipt-history`.
  - `client/src/components/ui/*`: shadcn Button, Card, Badge, Separator, Skeleton, and Alert. Card shadow removed. Skeleton uses the muted surface color.
  - `client/src/hooks/*`: `use-receipt-upload`, `use-receipt-history`, `use-theme`.
  - `client/src/lib/api.ts`, `lib/format.ts`, `lib/utils.ts`; `client/src/types/receipt.ts`; `client/src/vite-env.d.ts`.
  - `client/src/index.css`: dark (default) and light tokens: `#09090B` background, `#27272A` borders, `#F0AD3D` accent, 14px radius, Inter and Instrument Serif.
  - `client/index.html`: title, Google Fonts link, `class="dark"`, and a small script that applies a saved light theme before React loads.
  - `client/vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`: Tailwind plugin and the `@/` alias. `client/components.json` comes from shadcn init.
  - `client/eslint.config.js`: turned off `react-refresh/only-export-components` for `src/components/ui` only.
  - `client/.gitignore`: added `.env`. `client/.env.example` added.
  - `client/public/favicon.svg`: amber receipt icon in place of the Vite logo.
  - Deleted: `App.css`, `src/assets/*`, `public/icons.svg`.
  - `server/` was not touched.

- **Key Concepts/APIs Used**: discriminated-union state machine, `URL.createObjectURL` and `revokeObjectURL`, HTML5 drag and drop (`dragover` `preventDefault`, `relatedTarget`), `fetch` with `credentials: "include"`, `AbortSignal.timeout`, request-id guard against stale replies, `Intl.NumberFormat("en-IN")`, CSS grid `minmax(0, 1fr)`, Tailwind v4 `@theme`, shadcn/ui, Lucide.

- **New env vars / dependencies**: `VITE_API_URL` (public, not a secret). Packages: `tailwindcss`, `@tailwindcss/vite`, `lucide-react`, `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css`, `shadcn` (dev).

- **Hard Errors & Traps**:
  - **Issue/Error**: Every shadcn component imported `cn` from `"cn"`, and `package.json` gained an unrelated npm package named `cn`
  - **Root Cause**: The shadcn CLI resolved the utils alias to a bare package name instead of `@/lib/utils`, then installed that package.
  - **Fix Applied**: Uninstalled `cn`, installed `clsx` and `tailwind-merge`, wrote `cn()` in `lib/utils.ts`, and changed every import to `@/lib/utils`.
  - **Seen before?**: No.
  - *Interview Prep Prompt*: practice symptom (strange dependency in the diff), investigation (grep the imports), root cause (CLI alias resolution), fix (local helper), lesson (read generated code before trusting it).

  - **Issue/Error**: Horizontal scrollbar on mobile once a result appeared (`scrollWidth > innerWidth`)
  - **Root Cause**: Grid tracks default to `min-width: auto`, so a non-wrapping long merchant name stretched the column past the screen.
  - **Fix Applied**: The result grids use `grid-cols-1` and `minmax(0, 5fr) minmax(0, 7fr)`, and long text wraps with `break-words` instead of truncating.
  - **Seen before?**: No.
  - *Interview Prep Prompt*: practice explaining why `1fr` is really `minmax(auto, 1fr)` and how you found the overflow with a `scrollWidth` check.

  - **Issue/Error**: `StorageError: Object storage is not configured` on a real upload, which the UI showed as "Upload failed"
  - **Root Cause**: `SUPABASE_SERVICE_ROLE_KEY` is empty in `server/.env`. This is configuration, not code.
  - **Fix Applied**: Not fixed in code. The key has to be added from the Supabase dashboard. The success and history layouts were checked by stubbing `fetch` inside the test browser only.
  - **Seen before?**: No.
  - *Interview Prep Prompt*: practice showing how a clear error state plus the server log pointed straight at a missing env var.

- **Interview Prep**:
  1. *Walk me through what happens when I drop a receipt?* → Hint: `UploadDropzone` hands over the `File`, the hook validates it, then creates a preview URL and sets the phase to `uploading`. One `POST` with the session cookie stays open while the server stores the image and waits on Gemini. The reply maps to one of four phases, then history refreshes.
  2. *Why `credentials: "include"`?* → Hint: the API is on a different origin (port 3000 vs 5173). Without it the browser drops the `receipt_session` cookie, the server sees a new visitor, and history is empty. The server needs CORS `credentials: true` and an exact origin for this to work.
  3. *How do you avoid memory leaks with image previews?* → Hint: `createObjectURL` keeps the file in memory until it is revoked. A `useEffect` keyed on the preview URL calls `revokeObjectURL` in its cleanup, which runs when the preview changes or the page unmounts. Retry reuses the same URL.
  4. *What if a slow reply arrives after the user opened something else?* → Hint: every request increments a counter in a `useRef`. A reply whose number is no longer the latest is ignored.
  5. *Why not show a progress bar?* → Hint: the server sends no progress events. The wait is one Gemini call, so a percentage would be invented. The spinner shows honest text based on the real 60-second limit, and Phase 2 polling would add real status.
  6. *Why is the result read-only?* → Hint: there is no update route. Editable inputs that save nothing would be fake persistence. `ReceiptField` is isolated so Phase 3 can swap in inputs.
  7. *Why validate the file twice?* → Hint: the browser check is a speed optimization that saves a wasted upload. The server check is the security boundary, because anyone can bypass the browser.
  8. *Why shadcn/ui instead of MUI?* → Hint: shadcn copies the component source into the repo, so you own it and can restyle it. MUI is a dependency with its own design language that you fight against. Both use accessible primitives underneath.

### 2026-10-16 - History page, private image link, and corrections

- **What**: The upload page stays the place where a file is chosen and where the spinner runs. A 201 (`DONE` or `FAILED`) opens `/receipts/:id`. A 500 that still has an id stays on the upload page, titled "Result not stored", with "View saved receipt" and "Check again". The history page lists this browser's receipts and shows the selected one beside a short-lived image link. A finished receipt can be corrected. Saving sets `editedAt`. Subtotal, tax, and total are not recalculated from the lines.
- **Why**: The result used to replace the uploader on the same page, old receipts had no image, and a wrong extraction could not be fixed. Phase 2 (a queue) is still not started.
- **Pitch** (agreed before the code, then built as written):
  - Finish Phase 1 with two pages and a thin correction. Do not rewrite Gemini, Multer, or `POST /api/receipts`.
  - Corrections were written down earlier as Phase 3. This pulls a small version forward, before any queue: one `PATCH`, one timestamp, no audit log, no login, no export.
  - Left out on purpose: a public image bucket, a signed URL on every history row, using `updatedAt` as the Edited flag, auto-recalculated totals, editing `FAILED` or `PROCESSING`, a new list endpoint, `supabase-js`, Redux, PDF or CSV export, charts, and batch upload.
  - Added because the existing API could not do it: `react-router`, a 10-minute signed image URL on the detail response only, add and remove line rows, and a note when line prices disagree with the subtotal. That note does not write anything.
  - Navigation lock: 201 with an id leaves `/`. A 500 that still has an id stays on `/` and is not called a success. `/receipts` with no id shows the list and an empty detail. The id in the path is the selection.
- **Flow**:
  1. `UploadPage` validates the file, then `POST /api/receipts` stays open through storage and Gemini.
  2. 201 navigates to `/receipts/:id`. 500 with an id stays on `/`. 400 or a 500 with no id stays on `/` as a request error.
  3. `ReceiptsPage` loads `GET /api/receipts` once. Choosing a row loads `GET /api/receipts/:id`, which checks the session and then signs that one image for 10 minutes.
  4. Edit copies the receipt into local text fields. Save sends `PATCH /api/receipts/:id` with integer paise. One transaction replaces the line items and sets `editedAt`. Cancel does not call the server.

```mermaid
sequenceDiagram
  participant Upload as UploadPage
  participant API as Express
  participant History as ReceiptsPage
  participant DB as Postgres
  participant Storage as PrivateBucket

  Upload->>API: POST image
  alt 201 DONE or FAILED
    API-->>Upload: receipt id
    Upload->>History: navigate /receipts/:id
  else 500 with id
    API-->>Upload: id, result not stored
  end
  History->>API: GET /api/receipts/:id
  API->>DB: row where id and sessionId
  API->>Storage: sign one key
  API-->>History: receipt plus imageUrl
```

- **Decisions**:
  - **Decision**: Two real routes, selection in the path
  - **Context**: Refresh has to reopen the same receipt. The result should not stay on the upload page.
  - **Options considered**: A. Keep one page and scroll to the result. B. Read `window.location` by hand. C. `react-router`, with `/` and `/receipts/:id`.
  - **Chosen**: C. `/receipts` with no id shows the list and an empty detail.
  - **Tradeoffs**: One dependency. A hand-rolled router would be less to install and more to explain.
  - **Revisit when**: The app has more than these two pages and needs loaders or nested layouts.

  - **Decision**: 201 leaves the upload page. 500 with an id does not.
  - **Context**: Both `DONE` and `FAILED` are saved receipts. A 500 means the final write did not finish, so it must not look like success.
  - **Options considered**: A. Navigate on every response that has an id. B. Stay on `/` for 500, and offer "View saved receipt" plus "Check again".
  - **Chosen**: B. Check again navigates only if the reloaded row is `DONE` or `FAILED`. `PROCESSING` stays on the card.
  - **Tradeoffs**: The unfinished row is one extra click away. That is the point.
  - **Revisit when**: Phase 2 returns 202 and the page polls.

  - **Decision**: Sign one image URL on the detail response only
  - **Context**: The bucket is private. The list JSON drops `imagePath`. An `<img>` on another host will not send the session cookie.
  - **Options considered**: A. Make the bucket public. B. Stream the bytes through Express. C. `POST /storage/v1/object/sign` with the service-role key, 10 minutes, after the owner check.
  - **Chosen**: C. No new package and no new env var. If signing fails, the receipt still returns and the image area is a placeholder.
  - **Tradeoffs**: The link dies after 10 minutes. Opening the receipt again signs a new one. The service-role key can still read every object if it leaks.
  - **Revisit when**: Images need to stay on screen for a long review session.

  - **Decision**: `editedAt`, not `updatedAt`, and only on a successful PATCH
  - **Context**: Prisma already bumps `updatedAt` when extraction saves `DONE`. That would mark every extraction as edited.
  - **Options considered**: A. Reuse `updatedAt`. B. An audit table. C. A nullable `editedAt` set inside the correction transaction.
  - **Chosen**: C. Null means the extracted values are untouched. A thrown save rolls the transaction back, so the flag is not set.
  - **Tradeoffs**: Saving the same values still sets the flag. It means a person pressed Save, not that a field differs from Gemini.
  - **Revisit when**: We need to show what changed, not only that someone saved.

  - **Decision**: One strict PATCH replaces the line items and does not recompute totals
  - **Context**: The user has to be able to correct a bad extraction without the app inventing a total.
  - **Options considered**: A. Partial updates that omit fields. B. Recompute subtotal from the lines. C. Require the whole editable document, store those numbers, and only note when the lines disagree with the subtotal.
  - **Chosen**: C. Zod `.strict()` rejects `id`, `status`, `sessionId`, and `imagePath`. Money on the wire is integer paise. The form parses rupee text with the same string split as `rupeeStringToPaise`. Only `DONE` can be edited. Another session's id is 404.
  - **Tradeoffs**: Line item ids change on save. There is no version history.
  - **Revisit when**: A correction needs to be undone, or totals must be forced to match the lines.

- **Code changes**:
  - `client/package.json`: `react-router`. `main.tsx` wraps the app in `BrowserRouter`.
  - `client/src/App.tsx`: shell with the shared header and the two routes.
  - `client/src/pages/upload-page.tsx`: dropzone, processing card, and the unfinished-save card. A 201 navigates away.
  - `client/src/pages/receipts-page.tsx`: list on the left, detail on the right. Narrow screens show one at a time.
  - `client/src/hooks/use-receipt-upload.ts`: no result panel on `/`. 500 with an id stays incomplete.
  - `client/src/hooks/use-receipt-history.ts`: list only. The page loads one detail from the route id.
  - `client/src/components/receipt-error.tsx`: title "Result not stored", plus View saved receipt.
  - `client/src/components/receipt-history.tsx`, `receipt-result.tsx`, `receipt-preview.tsx`, `site-header.tsx`: history labels, Edited mark, signed image or placeholder.
  - `client/src/components/receipt-editor.tsx` and `client/src/lib/money.ts`: rupee text in, integer paise out.
  - `client/src/lib/api.ts`: `PATCH /api/receipts/:id`. `types/receipt.ts`: `editedAt` and `imageUrl` on the detail type.
  - `server/src/lib/storage.ts`: `createSignedUrl`, 10 minutes, service-role key already in env.
  - `server/src/receipts/receipt.service.ts`: detail signs one key after the session owns the row. List does not.
  - `server/src/receipts/receipt.presenter.ts`: `editedAt` on list and detail. `imageUrl` on detail only. `imagePath` and `sessionId` stay hidden.
  - `server/src/receipts/receipt.update.ts`: Zod strict body, one transaction, `editedAt`.
  - `server/src/receipts/receipts.controller.ts` and `server/src/index.ts`: `PATCH /api/receipts/:id`.
  - `server/prisma/schema.prisma` and `prisma/migrations/20261016033000_receipt_edited_at`: nullable `editedAt`. Migration applied.
  - Tests: `storage.test.ts`, `receipt.update.test.ts`, presenter and controller cases, `client/src/lib/money.test.ts`. `npm test` in `server/`: 53 passed.
  - Extraction, Multer, and `POST /api/receipts` were not changed.

- **Key Concepts/APIs Used**: client-side routing, signed URL, anonymous session on update, Zod strict object, integer paise, one database transaction.

- **New env vars / dependencies**: none. Package: `react-router` in `client/`.

- **Interview Prep**:
  1. *Walk me through a saved upload?* → Hint: the POST stays open on `/` while Gemini runs. 201 moves to `/receipts/:id`. The detail GET checks the cookie, then signs one private object. `FAILED` is still that page, with the error, not a success card.
  2. *Why not a public image URL?* → Hint: the bucket is private. The service-role key stays on the server. The browser only receives a link that expires. The list does not sign a URL per row.
  3. *Why doesn't editing a line change the total?* → Hint: the model and the person can both be wrong. The form stores the three totals the person typed and shows a note when the lines disagree. It does not write a new total on its own.
  4. *Why `editedAt` instead of `updatedAt`?* → Hint: extraction already updates the row when it saves `DONE`. A separate timestamp is the only way "a person corrected this" survives refresh.
