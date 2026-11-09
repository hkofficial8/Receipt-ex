# Receipt Extractor

Upload a photo of a receipt. The server stores the image in a private bucket, asks Gemini to read it, validates the answer with Zod, and saves the merchant, date, subtotal, tax, total, and line items to Postgres. The history page shows each saved receipt next to its original image, and a finished receipt can be corrected by hand.

## Tech stack

| Role | Tool |
|---|---|
| Frontend | React 19, Vite, TypeScript, Tailwind CSS v4, shadcn/ui, React Router |
| Backend | Node.js, Express 5, TypeScript |
| Database | Supabase PostgreSQL through Prisma ORM |
| Image storage | Supabase Storage, private bucket |
| Receipt extraction | Google Gemini vision API (`@google/genai`) |
| Validation | Zod |
| File upload | Multer, in memory, 5 MB limit |
| Processing | Synchronous. The upload request waits for Gemini. No queue yet. |

## Features

- **Upload with checks in two places.** JPEG, PNG, WebP, HEIC, or HEIF, up to 5 MB. The browser rejects a bad file before upload. The server checks again, because the browser check can be bypassed.
- **Honest waiting state.** A spinner and local preview stay up while the server stores the image and waits on Gemini, for up to about a minute. There is no fake progress bar.
- **Structured extraction.** Gemini gets an explicit JSON schema. Zod checks the reply, and printed rupee amounts are converted to integer paise with string math, not floating point.
- **Classified failures.** Timeouts, rate limits, empty replies, bad JSON, and schema failures each get their own code and a retryable flag. A failed receipt is still saved and shown as `FAILED`, with a plain-language reason.
- **Private history per browser.** An anonymous httpOnly `receipt_session` cookie owns every receipt. List, detail, and edit all filter on it, and another browser gets 404, even for a guessed id.
- **History and detail page.** `/receipts/:id` shows the list on the left and the selected receipt on the right on desktop, and one at a time on mobile. Refresh reopens the same receipt.
- **Private images with short-lived links.** The bucket stays private. After the ownership check, the detail API signs one image link that expires in 10 minutes. The service-role key never reaches the browser.
- **Edit and save.** Merchant, date, line items (add, remove, edit), subtotal, tax, and total can be corrected on a `DONE` receipt. Cancel discards the draft. Save writes everything in one transaction.
- **Edited indicator.** A nullable `editedAt` column is set only by a successful correction, so the Edited mark survives refresh. It is separate from `updatedAt`, which also changes when extraction finishes.
- **No invented totals.** Editing a line does not recalculate subtotal, tax, or total. If the lines disagree with the subtotal, the form shows a note and changes nothing.
- **Safe partial failure.** If Gemini succeeds but the final database write fails, the API returns 500 with the receipt id. The upload page says "Result not stored" and offers to open or reload that receipt instead of reporting success.
- **Dark and light themes.**

## Architecture

```mermaid
flowchart LR
  Browser["Browser: React app"]
  API["Express API"]
  DB["Supabase Postgres"]
  Bucket["Supabase Storage, private bucket"]
  Gemini["Gemini vision API"]

  Browser -->|"POST, GET, PATCH /api/receipts with session cookie"| API
  API -->|"Prisma"| DB
  API -->|"upload, delete, sign URL"| Bucket
  API -->|"image bytes and JSON schema"| Gemini
  Browser -->|"signed image URL"| Bucket
```

### Upload flow

```mermaid
sequenceDiagram
  participant Browser
  participant Multer as receipts/upload
  participant Service as receipt.service
  participant Storage as lib/storage
  participant DB as Postgres
  participant Gemini as extraction.service

  Browser->>Multer: POST /api/receipts image
  Multer-->>Browser: 400 if wrong type or over 5 MB
  Multer->>Service: buffer
  Service->>Storage: putObject
  Service->>DB: insert PROCESSING
  Service->>Gemini: extractReceipt buffer
  Note over Service,Gemini: Request stays open, up to about 60 seconds
  alt extraction succeeds
    Service->>DB: save DONE and line items
    Service-->>Browser: 201 DONE
  else extraction fails
    Service->>DB: save FAILED and error code
    Service-->>Browser: 201 FAILED
  else final write fails twice
    Service-->>Browser: 500 with receipt id
  end
```

1. Multer rejects a missing, oversized, or wrong-type file with 400. Nothing is stored.
2. The image goes to the private bucket, then a `PROCESSING` row is inserted. If the insert fails, the image is deleted and Gemini is not called.
3. Gemini reads the buffer that is already in memory. The HTTP request stays open meanwhile.
4. The outcome is saved as `DONE` or `FAILED`. A 201 sends the browser to `/receipts/:id`.

### Status lifecycle

```mermaid
stateDiagram-v2
  [*] --> PROCESSING: image stored, row inserted
  PROCESSING --> DONE: extraction saved
  PROCESSING --> FAILED: ExtractionError saved
  DONE --> DONE: user correction sets editedAt
```

A row that stays `PROCESSING` means the final write never finished. The UI shows it as unfinished, not as a result.

### Data model

```mermaid
erDiagram
  Receipt ||--o{ ReceiptItem : has
  Receipt {
    string id PK
    string merchant
    datetime date
    int subtotal "paise"
    int tax "paise"
    int total "paise"
    enum status "PROCESSING, DONE, FAILED"
    string errorCode
    string imagePath "private bucket key"
    string sessionId "anonymous owner"
    datetime editedAt "null until corrected"
    datetime createdAT
    datetime updatedAt
  }
  ReceiptItem {
    string id PK
    string name
    decimal quantity
    int price "paise"
    string receiptId FK
  }
```

Money is stored as integer paise (100 paise = 1 rupee) so amounts are exact. Quantity stays decimal because weights such as 1.5 kg are real.

## API

All routes use the `receipt_session` cookie. Missing and not-owned receipts both return 404.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Server is up |
| `POST` | `/api/receipts` | Upload an image (`image` field). 201 `DONE` or `FAILED`, 400 for a bad file, 500 with an id when the row exists but the result was not stored |
| `GET` | `/api/receipts` | This browser's receipts, newest first |
| `GET` | `/api/receipts/:id` | One receipt plus a 10-minute signed `imageUrl` |
| `PATCH` | `/api/receipts/:id` | Save a correction. Strict body in integer paise. 400 invalid, 404 not found, 409 not `DONE`, 500 write failed |

## Project structure

```text
client/                 React + Vite app
  src/pages/            upload-page, receipts-page
  src/components/       dropzone, history list, result, editor, error states, shadcn/ui
  src/hooks/            upload state machine, history list, theme
  src/lib/              api client, money parsing, formatting
server/                 Express API
  src/receipts/         routes, upload, service, update, presenter
  src/extraction/       Gemini call, schemas, error codes
  src/lib/              prisma, storage, gemini clients
  src/utils/            rupee string to paise
  prisma/               schema and migrations
DEV_LOG.md              decisions, tradeoffs, and errors, feature by feature
```

## Running locally

Requirements: Node.js, a Supabase project with a private Storage bucket, and a Gemini API key.

```bash
npm install
npm --prefix server install
npm --prefix client install
```

Copy `server/.env.example` to `server/.env` and fill in `DATABASE_URL`, `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY`. Copy `client/.env.example` to `client/.env` if the API is not on `http://localhost:3000`.

```bash
cd server
npx prisma migrate deploy
npx prisma generate
cd ..
npm run dev
```

The API runs on `http://localhost:3000` and the app on `http://localhost:5173`.

## Tests

```bash
npm --prefix server test
```

Unit tests cover rupee-to-paise conversion, Gemini output parsing and rejection, the session cookie, the upload lifecycle and its failure paths, ownership filters, the presenter hiding `sessionId` and `imagePath`, signed URL parsing, the PATCH validation and ownership rules, and the client's rupee input conversion.

## Security notes

- Keys live only in `server/.env` and are read only on the server. The browser receives a signed image link, never the service-role key.
- Row Level Security is enabled and the browser roles are revoked on app tables, so the public Supabase Data API cannot read receipts.
- The PATCH body is a strict schema. Receipt id, owner, image path, and status cannot be written.

## Changelog

### 2026-10-16 — History page, private images, and corrections
- **Added**: `/receipts/:id` history and detail page, 10-minute signed image links, edit and save for finished receipts, `editedAt` and the Edited mark, `PATCH /api/receipts/:id`.
- **Changed**: A 201 upload opens the saved receipt instead of showing the result on the upload page. A 500 with an id stays on the upload page as "Result not stored".

### 2026-10-16 — Frontend
- **Added**: Upload page with drag and drop, browser-side file checks, processing state, result view, history list, error states, dark and light themes.

### 2026-10-12 — Synchronous processing
- **Added**: `POST /api/receipts`, private Storage upload, `PROCESSING`/`DONE`/`FAILED` status, anonymous session cookie, session-scoped list and detail.

### 2026-10-12 — Extraction service
- **Added**: Gemini extraction with an explicit JSON schema, Zod validation, integer paise, classified extraction errors.

## Roadmap

- Background processing: return 202 immediately, process the receipt in a queue worker, and poll the status field.
- Deploy the client and API, and add a demo GIF.
