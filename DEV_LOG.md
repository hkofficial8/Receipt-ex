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
