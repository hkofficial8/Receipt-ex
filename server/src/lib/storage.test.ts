import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readSignedUrl } from "./storage.js";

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
