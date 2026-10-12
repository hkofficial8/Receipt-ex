/**
 * Purpose: Store and delete receipt images in the private Supabase Storage bucket.
 * Called by: the receipt service.
 * Data source: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET.
 * Awaits: One Storage HTTPS call, capped at 15 seconds.
 * Downstream calls: The Supabase Storage REST API. This file does not import Prisma or Gemini.
 *
 * The service-role key bypasses storage policies. It stays on the server.
 * A leak lets someone read or delete every receipt image. The anon key is not used here.
 */

const STORAGE_TIMEOUT_MS = 15_000;

export class StorageError extends Error {
  /**
   * Purpose: Mark a storage failure without leaking keys or response bodies to callers.
   * Called by: putObject and deleteObject.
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
 * Called by: putObject and deleteObject.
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
 * Purpose: Build the upload URL with each path segment encoded.
 * Called by: putObject.
 * Data source: The storage config and the object key.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function objectUrl(config: StorageConfig, key: string): string {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${config.baseUrl}/storage/v1/object/${encodeURIComponent(config.bucket)}/${encodedKey}`;
}
