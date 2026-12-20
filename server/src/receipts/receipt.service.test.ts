import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  processUpload,
  receiptOwnedBy,
  receiptsOwnedBy,
  type ProcessDeps,
  type UploadedImage,
} from "./receipt.service.js";

const SESSION = "11111111-1111-4111-8111-111111111111";
const image: UploadedImage = { buffer: Buffer.from("image-bytes"), mimeType: "image/jpeg" };

type PendingRow = {
  id: string;
  sessionId: string;
  imagePath: string;
  mimeType: string;
  status: "PENDING";
};

type Fake = {
  deps: ProcessDeps;
  calls: string[];
  rows: Map<string, PendingRow>;
};

function fakeDeps(options?: {
  putFails?: boolean;
  createFails?: boolean;
  enqueueFails?: boolean;
}): Fake {
  const calls: string[] = [];
  const rows = new Map<string, PendingRow>();

  const deps: ProcessDeps = {
    storage: {
      async putObject(input) {
        calls.push(`put:${input.key}:${input.bytes.toString()}`);
        if (options?.putFails) {
          throw new Error("storage down");
        }
      },
      async deleteObject(key) {
        calls.push(`delete:${key}`);
      },
    },
    db: {
      async createPending(input) {
        calls.push(`createPending:${input.id}:${input.mimeType}`);
        if (options?.createFails) {
          throw new Error("insert failed");
        }
        rows.set(input.id, {
          id: input.id,
          sessionId: input.sessionId,
          imagePath: input.imagePath,
          mimeType: input.mimeType,
          status: "PENDING",
        });
      },
    },
    async enqueue(receiptId) {
      calls.push(`enqueue:${receiptId}`);
      if (options?.enqueueFails) {
        throw new Error("redis unavailable");
      }
    },
  };

  return { deps, calls, rows };
}

describe("processUpload", () => {
  it("does not insert, enqueue, or delete when storage fails", async () => {
    const { deps, calls } = fakeDeps({ putFails: true });
    const result = await processUpload(image, SESSION, deps);
    assert.deepEqual(result, { outcome: "not_saved" });
    assert.equal(calls.some((call) => call.startsWith(`put:${SESSION}/`)), true);
    assert.equal(calls.some((call) => call.startsWith("createPending:")), false);
    assert.equal(calls.some((call) => call.startsWith("enqueue:")), false);
    assert.equal(calls.some((call) => call.startsWith("delete:")), false);
  });

  it("deletes the object when the insert fails and does not enqueue", async () => {
    const { deps, calls } = fakeDeps({ createFails: true });
    const result = await processUpload(image, SESSION, deps);
    assert.deepEqual(result, { outcome: "not_saved" });
    assert.equal(calls.some((call) => call.startsWith("enqueue:")), false);
    assert.equal(calls.filter((call) => call.startsWith("delete:")).length, 1);
    const deleted = calls.find((call) => call.startsWith("delete:"));
    const createdKey = calls.find((call) => call.startsWith("put:"));
    assert.equal(deleted?.slice("delete:".length), createdKey?.slice("put:".length).split(":")[0]);
  });

  it("stores the image, inserts PENDING, enqueues once, and returns queued without calling Gemini", async () => {
    const { deps, calls, rows } = fakeDeps();
    const result = await processUpload(image, SESSION, deps);
    assert.equal(result.outcome, "queued");
    if (result.outcome !== "queued") {
      return;
    }
    assert.equal(result.status, "PENDING");
    assert.match(result.id, /^[0-9a-f-]{36}$/);
    assert.equal(rows.get(result.id)?.status, "PENDING");
    assert.equal(rows.get(result.id)?.mimeType, "image/jpeg");
    assert.equal(
      calls.includes(`put:${SESSION}/${result.id}:image-bytes`),
      true,
    );
    assert.equal(
      calls.includes(`createPending:${result.id}:image/jpeg`),
      true,
    );
    assert.deepEqual(
      calls.filter((call) => call.startsWith("enqueue:")),
      [`enqueue:${result.id}`],
    );
    assert.equal(calls.some((call) => call.startsWith("delete:")), false);
  });

  it("still returns queued and keeps the stored object when enqueue rejects", async () => {
    const { deps, calls, rows } = fakeDeps({ enqueueFails: true });
    const result = await processUpload(image, SESSION, deps);
    assert.equal(result.outcome, "queued");
    if (result.outcome !== "queued") {
      return;
    }
    assert.equal(result.status, "PENDING");
    assert.equal(rows.get(result.id)?.status, "PENDING");
    assert.deepEqual(
      calls.filter((call) => call.startsWith("enqueue:")),
      [`enqueue:${result.id}`],
    );
    assert.equal(calls.some((call) => call.startsWith("delete:")), false);
  });
});

describe("ownership filters", () => {
  it("scopes the list to one session", () => {
    assert.deepEqual(receiptsOwnedBy(SESSION), { sessionId: SESSION });
  });

  it("requires both id and session for detail", () => {
    assert.deepEqual(receiptOwnedBy(SESSION, "receipt-id"), {
      id: "receipt-id",
      sessionId: SESSION,
    });
  });
});
