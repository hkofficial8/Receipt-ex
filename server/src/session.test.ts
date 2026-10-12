import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readSessionCookie, SESSION_COOKIE } from "./session.js";

const VALID_ID = "4f3b1c0a-6d2e-4a11-8b7c-9d0e1f2a3b4c";

describe("readSessionCookie", () => {
  it("returns a valid session id", () => {
    assert.equal(readSessionCookie(`${SESSION_COOKIE}=${VALID_ID}`), VALID_ID);
  });

  it("ignores other cookies", () => {
    assert.equal(readSessionCookie(`theme=dark; ${SESSION_COOKIE}=${VALID_ID}`), VALID_ID);
  });

  it("rejects a missing or forged cookie", () => {
    assert.equal(readSessionCookie(undefined), null);
    assert.equal(readSessionCookie(""), null);
    assert.equal(readSessionCookie(`${SESSION_COOKIE}=not-a-uuid`), null);
    assert.equal(readSessionCookie(`${SESSION_COOKIE}=`), null);
    assert.equal(readSessionCookie(`${SESSION_COOKIE}=%`), null);
  });
});
