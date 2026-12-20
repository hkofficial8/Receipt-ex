import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { StorageError, getObject, readSignedUrl } from "./storage.js";

describe("readSignedUrl", () => {
  it("joins a relative sign path onto the project URL", () => {
    const url = readSignedUrl("https://project.supabase.co", {
      signedURL: "/object/sign/receipt/a/b?token=abc",
    });
    assert.equal(url, "https://project.supabase.co/storage/v1/object/sign/receipt/a/b?token=abc");
  });

  it("keeps an absolute URL", () => {
    const url = readSignedUrl("https://project.supabase.co", {
      signedURL: "https://project.supabase.co/storage/v1/object/sign/receipt/a?token=abc",
    });
    assert.equal(url, "https://project.supabase.co/storage/v1/object/sign/receipt/a?token=abc");
  });

  it("returns null when Storage omits the path", () => {
    assert.equal(readSignedUrl("https://project.supabase.co", {}), null);
    assert.equal(readSignedUrl("https://project.supabase.co", null), null);
  });
});

describe("getObject", () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalBucket = process.env.SUPABASE_STORAGE_BUCKET;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
    if (originalBucket === undefined) delete process.env.SUPABASE_STORAGE_BUCKET;
    else process.env.SUPABASE_STORAGE_BUCKET = originalBucket;
  });

  it("downloads object bytes with service-role headers", async () => {
    process.env.SUPABASE_URL = "https://project.supabase.co/";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    process.env.SUPABASE_STORAGE_BUCKET = "receipt";

    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    globalThis.fetch = (async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    }) as typeof fetch;

    const bytes = await getObject("session-1/receipt-1");
    assert.equal(capturedUrl, "https://project.supabase.co/storage/v1/object/receipt/session-1/receipt-1");
    assert.equal(capturedInit?.method, "GET");
    assert.deepEqual(capturedInit?.headers, {
      Authorization: "Bearer test-service-key",
      apikey: "test-service-key",
    });
    assert.ok(capturedInit?.signal instanceof AbortSignal);
    assert.deepEqual(bytes, Buffer.from([1, 2, 3, 4]));
  });

  it("throws StorageError without leaking secrets on non-2xx responses", async () => {
    process.env.SUPABASE_URL = "https://project.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "super-secret-key";
    process.env.SUPABASE_STORAGE_BUCKET = "receipt";

    globalThis.fetch = (async () => new Response("Not found", { status: 404 })) as typeof fetch;

    await assert.rejects(
      () => getObject("session-1/missing"),
      (err: unknown) => {
        assert.ok(err instanceof StorageError);
        assert.equal(err.message.includes("super-secret-key"), false);
        return true;
      },
    );
  });

  it("throws StorageError when fetch rejects or times out", async () => {
    process.env.SUPABASE_URL = "https://project.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "super-secret-key";
    process.env.SUPABASE_STORAGE_BUCKET = "receipt";

    globalThis.fetch = (async () => {
      throw new DOMException("Timed out", "TimeoutError");
    }) as typeof fetch;

    await assert.rejects(
      () => getObject("session-1/slow"),
      (err: unknown) => err instanceof StorageError,
    );
  });
});
