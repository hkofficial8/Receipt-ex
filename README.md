# Receipt Extractor

Upload a receipt photo. The app stores the image, reads merchant, date, totals, and line items in the background, and shows the result next to the original receipt.

**Live Demo:** https://receipt-ex.vercel.app  
**API Health:** https://receipt-ex-api.onrender.com/api/health

## Tech stack

| Role | Tool |
|---|---|
| Frontend | React 19, Vite, TypeScript, Tailwind CSS v4, shadcn/ui, React Router |
| Backend | Node.js, Express 5, TypeScript |
| Database | PostgreSQL through Prisma ORM |
| Image storage | Supabase Storage, private bucket |
| Job queue | BullMQ on Redis |
| Receipt extraction | Google Gemini vision API |
| Validation | Zod |
| File upload | Multer, in memory, 5 MB limit |

## How it works

```mermaid
flowchart LR
  Browser["React Vite app"]
  API["Express API"]
  Storage["Supabase Storage"]
  DB["PostgreSQL via Prisma"]
  Queue["BullMQ and Redis"]
  Worker["Background worker"]
  Gemini["Gemini API"]
  Recovery["Stale-job recovery"]

  Browser -->|"POST /api/receipts"| API
  API -->|"store image"| Storage
  API -->|"insert PENDING row"| DB
  API -->|"enqueue receiptId"| Queue
  API -->|"202 Accepted"| Browser
  Queue --> Worker
  Worker -->|"download image"| Storage
  Worker -->|"read receipt"| Gemini
  Worker -->|"save DONE or FAILED"| DB
  Browser -->|"poll GET /api/receipts/:id"| API
  Recovery -->|"requeue PENDING or PROCESSING older than 2 minutes"| Queue
```

1. The browser sends the image. The API stores it, inserts a `PENDING` row, and puts a job on Redis.
2. The API returns `202 Accepted` with the receipt id. It does not wait for Gemini.
3. A worker downloads the image, extracts the fields, and saves `DONE` or `FAILED`. The receipts page polls every 2 seconds until that status arrives.

The worker runs in the same Node process as the API. Recovery also runs in that process: once at startup, then every 5 minutes.

## Key engineering decisions

### Fast, non-blocking uploads

Gemini can take up to about 60 seconds. Holding the upload request open for that whole call made the page wait on a spinner with no receipt id yet.

`POST /api/receipts` now waits only for the image store, the database insert, and the Redis enqueue. It returns `202` with `{ id, status: "PENDING" }`. The browser opens `/receipts/:id` and polls. Extraction happens after the HTTP response.

### Preventing duplicate jobs

The same receipt can be queued twice if recovery runs while a job is already waiting, or if a retry is scheduled.

Each BullMQ job uses the receipt id as its job id. If a job for that id is already waiting, delayed, or running, enqueue does nothing. If a leftover completed or failed job is still in Redis, it is removed and a fresh job is added. That is idempotent enqueue: sending the same receipt id twice does not start two extractions.

### Smart error handling and retries

Some Gemini failures are temporary. Timeouts (`GEMINI_TIMEOUT`), rate limits, and 5xx / unavailable responses (`GEMINI_UNAVAILABLE`, including HTTP 503) are marked retryable. Schema failures and rejected requests are not.

The queue allows 3 attempts. After a retryable failure, the worker sets the row back to `PENDING` and BullMQ waits before the next try. The wait grows after each failure: 10 seconds, then longer. That delay is exponential backoff. It gives Gemini time to recover instead of retrying immediately.

On a permanent error, or on the last failed attempt, the worker saves `FAILED` and the error code. Permanent errors also tell BullMQ to stop retrying.

### Stale-job recovery

If Redis is down during upload, or the server restarts mid-job, a row can sit in `PENDING` or `PROCESSING` with no live worker.

Recovery looks for those statuses when `createdAT` is older than 2 minutes, then tries to enqueue each id again. Enqueue still skips a job that is already waiting or running, so a slow but healthy job is left alone. If enqueue failed during upload, the API still returns `202` because the row and image already exist. Recovery is what puts that receipt back on the queue later.

### Failure paths covered by tests

The automated tests use fakes for Storage, Postgres, Redis, and Gemini. They check:

- Upload still returns queued / `PENDING` when enqueue throws, and the stored image is kept.
- A retryable error before the last attempt resets the row to `PENDING`.
- A final `GEMINI_TIMEOUT` attempt saves `FAILED` with that error code.
- A non-retryable schema error saves `FAILED` even when attempts remain.
- Recovery selects rows older than 2 minutes and continues if one enqueue fails.

Those tests do not start a real Redis server or call Gemini.

### Data accuracy and safety

- Money is stored as integer paise (100 paise = 1 rupee). Printed amounts are converted with string math, not floating point.
- Gemini output is checked with Zod before anything is saved. A bad payload is not written as a finished receipt.
- Uploads accept JPEG, PNG, WebP, HEIC, or HEIF, up to 5 MB. The browser checks first; the server checks again.
- Images stay in a private bucket. The detail API returns a signed link that expires in 10 minutes. The storage key never goes to the browser.
- Each browser gets an anonymous httpOnly `receipt_session` cookie. List, detail, and edit only see that session's rows. A guessed id returns 404.
- Row Level Security is on for the app tables, and the public Supabase browser roles cannot read them.
- `PATCH` accepts a strict body. Receipt id, owner, image path, and status cannot be edited.

## API overview

Receipt routes use the `receipt_session` cookie. Missing and not-owned receipts both return 404.

| Method | Route | Status | Description |
|---|---|---|---|
| `GET` | `/api/health` | 200 | Server is up |
| `POST` | `/api/receipts` | 202 | Image stored and queued. Body: `{ id, status: "PENDING" }` |
| `POST` | `/api/receipts` | 400 | Missing file, wrong type, or over 5 MB |
| `POST` | `/api/receipts` | 500 | Image or row could not be saved |
| `GET` | `/api/receipts` | 200 | This browser's receipts, newest first |
| `GET` | `/api/receipts/:id` | 200 | One receipt, plus a 10-minute signed `imageUrl` |
| `GET` | `/api/receipts/:id` | 404 | Missing, or owned by another browser |
| `PATCH` | `/api/receipts/:id` | 200 | Save a correction on a `DONE` receipt |
| `PATCH` | `/api/receipts/:id` | 400 | Invalid correction body |
| `PATCH` | `/api/receipts/:id` | 409 | Receipt is not `DONE` |

## Local development

Prerequisites: Node.js, a PostgreSQL database, Redis, a private Supabase Storage bucket, and a Gemini API key.

```bash
npm install
npm --prefix server install
npm --prefix client install
```

Copy the example env files and fill in real values locally. Do not commit `.env`.

```bash
copy server\.env.example server\.env
copy client\.env.example client\.env
```

On macOS or Linux, use `cp` instead of `copy`.

`server/.env` needs `DATABASE_URL`, `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `REDIS_URL`. `client/.env` needs `VITE_API_URL` (default `http://localhost:3000`).

```bash
cd server
npx prisma migrate deploy
npx prisma generate
cd ..
npm run dev
```

The API listens on `http://localhost:3000`. The app listens on `http://localhost:5173`. Redis must be reachable at `REDIS_URL` or jobs will not start; recovery will retry queued rows after 2 minutes.

Run the test suite:

```bash
npm --prefix server test
```

Tests cover money conversion, Gemini output parsing, the session cookie, upload and enqueue failure paths, ownership filters, receipt updates, worker retries, and stale-job recovery.
