/**
 * Purpose: Store, download, sign, and delete receipt images in the private Supabase Storage bucket.
 * Called by: the receipt service, and the future receipt worker (getObject).
 * Data source: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET.
 * Awaits: One Storage HTTPS call, capped at 15 seconds.
 * Downstream calls: The Supabase Storage REST API. This file does not import Prisma or Gemini.
 *
 * The service-role key bypasses storage policies. It stays on the server.
 * A leak lets someone read or delete every receipt image. The anon key is not used here.
 */

const STORAGE_TIMEOUT_MS = 15_000;

/** How long a detail-page image link works. The bucket stays private. */
export const SIGNED_URL_SECONDS = 600;

export class StorageError extends Error {
  /**
   * Purpose: Mark a storage failure without leaking keys or response bodies to callers.
   * Called by: putObject, getObject, deleteObject, and createSignedUrl.
   * Data source: A safe message and the original error as cause when there is one.
   * Awaits: Nothing.
   * Downstream calls: None.
   */
  constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "StorageError";
  }
}

type StorageConfig = {
  baseUrl: string;
  serviceRoleKey: string;
  bucket: string;
};

/**
 * Purpose: Read storage settings once per call.
 * Called by: putObject, getObject, deleteObject, and createSignedUrl.
 * Data source: process.env. The bucket defaults to the existing private bucket named receipt.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function storageConfig(): StorageConfig {
  const baseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || "receipt";

  if (!baseUrl || !serviceRoleKey) {
    throw new StorageError("Object storage is not configured");
  }

  return { baseUrl, serviceRoleKey, bucket };
}

/**
 * Purpose: Upload one image and return nothing on success.
 * Called by: processUpload, before the receipt row is inserted.
 * Data source: The Multer buffer and a key the receipt service generated.
 * Awaits: The Storage upload HTTP call, up to 15 seconds. The upload request stays open while this runs.
 * Downstream calls: POST /storage/v1/object/{bucket}/{key}.
 * On timeout or a non-2xx response, throws StorageError. The caller must not insert a row.
 */
export async function putObject(input: {
  key: string;
  bytes: Buffer;
  mimeType: string;
}): Promise<void> {
  const config = storageConfig();
  let response: Response;
  try {
    response = await fetch(objectUrl(config, input.key), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.serviceRoleKey}`,
        apikey: config.serviceRoleKey,
        "Content-Type": input.mimeType,
        "x-upsert": "false",
      },
      body: new Uint8Array(input.bytes),
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new StorageError("Object storage upload failed", error);
  }

  if (!response.ok) {
    throw new StorageError("Object storage upload failed");
  }
}

/**
 * Purpose: Download one private receipt image as a Buffer.
 * Called by: the future receipt worker before calling extractReceipt. Not called in the request path in Phase A.
 * Data source: The storage key and the service-role key from storageConfig.
 * Awaits: The Storage download HTTP call and response body read, capped at 15 seconds.
 * Downstream calls: GET /storage/v1/object/{bucket}/{key}.
 * On timeout, non-2xx response, or body read failure, throws StorageError without exposing secrets.
 */
export async function getObject(key: string): Promise<Buffer> {
  const config = storageConfig();
  let response: Response;
  try {
    response = await fetch(objectUrl(config, key), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.serviceRoleKey}`,
        apikey: config.serviceRoleKey,
      },
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new StorageError("Object storage download failed", error);
  }

  if (!response.ok) {
    throw new StorageError("Object storage download failed");
  }

  try {
    const bytes = await response.arrayBuffer();
    return Buffer.from(bytes);
  } catch (error) {
    throw new StorageError("Object storage download failed", error);
  }
}

/**
 * Purpose: Delete one object. A missing object counts as success.
 * Called by: processUpload, only after an upload succeeded and the database insert failed.
 * Data source: The storage key.
 * Awaits: The Storage delete HTTP call, up to 15 seconds.
 * Downstream calls: DELETE /storage/v1/object/{bucket} with a prefixes body.
 * Throws StorageError when the delete itself fails, so the caller can log an orphaned key.
 */
export async function deleteObject(key: string): Promise<void> {
  const config = storageConfig();
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/storage/v1/object/${encodeURIComponent(config.bucket)}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${config.serviceRoleKey}`,
        apikey: config.serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes: [key] }),
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new StorageError("Object storage delete failed", error);
  }

  if (!response.ok && response.status !== 404) {
    throw new StorageError("Object storage delete failed");
  }
}

/**
 * Purpose: Mint a short-lived URL for one private object.
 * Called by: getReceiptForSession, only after the session owns the receipt.
 * Data source: The storage key and the service-role key. The key never leaves the server.
 * Awaits: One Storage sign HTTP call, up to 15 seconds. The detail request stays open while this runs.
 * Downstream calls: POST /storage/v1/object/sign/{bucket}/{key}.
 * Throws StorageError on timeout or a bad reply. The caller still returns the receipt, with no image URL.
 */
export async function createSignedUrl(key: string, expiresInSeconds = SIGNED_URL_SECONDS): Promise<string> {
  const config = storageConfig();
  let response: Response;
  try {
    response = await fetch(signUrl(config, key), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.serviceRoleKey}`,
        apikey: config.serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new StorageError("Object storage signing failed", error);
  }

  if (!response.ok) {
    throw new StorageError("Object storage signing failed");
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw new StorageError("Object storage signing failed", error);
  }

  const signedUrl = readSignedUrl(config.baseUrl, body);
  if (signedUrl === null) {
    throw new StorageError("Object storage signing failed");
  }

  return signedUrl;
}

/**
 * Purpose: Turn Storage's sign response into an absolute URL.
 * Called by: createSignedUrl, and by unit tests.
 * Data source: The project base URL and the JSON body. Storage returns signedURL as a path.
 * Awaits: Nothing.
 * Downstream calls: None.
 * Returns null when the body has no signed path.
 */
export function readSignedUrl(baseUrl: string, body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("signedURL" in body)) {
    return null;
  }

  const signedURL = body.signedURL;
  if (typeof signedURL !== "string" || signedURL.length === 0) {
    return null;
  }

  if (signedURL.startsWith("https://") || signedURL.startsWith("http://")) {
    return signedURL;
  }

  const path = signedURL.startsWith("/") ? signedURL : `/${signedURL}`;
  return `${baseUrl}/storage/v1${path}`;
}

/**
 * Purpose: Build the sign URL with each path segment encoded.
 * Called by: createSignedUrl.
 * Data source: The storage config and the object key.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function signUrl(config: StorageConfig, key: string): string {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${config.baseUrl}/storage/v1/object/sign/${encodeURIComponent(config.bucket)}/${encodedKey}`;
}

/**
 * Purpose: Build the private object URL with each path segment encoded.
 * Called by: putObject and getObject.
 * Data source: The storage config and the object key.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function objectUrl(config: StorageConfig, key: string): string {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${config.baseUrl}/storage/v1/object/${encodeURIComponent(config.bucket)}/${encodedKey}`;
}
