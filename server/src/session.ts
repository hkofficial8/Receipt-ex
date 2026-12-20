/**
 * Purpose: Give each browser a random id in an httpOnly cookie, and read it back.
 * Called by: the receipts router, before list, detail, and upload.
 * Data source: The Cookie header. A missing or forged value is replaced.
 * Awaits: Nothing. This does not touch the database.
 * Downstream calls: None. Routes read the id from res.locals.sessionId.
 *
 * The id is the receipt owner in Phase 1. It is not a user account.
 * httpOnly keeps JavaScript from reading it.
 * Locally, SameSite=Lax is enough because the Vite app and API are same-site.
 * In production the Vercel site and Render API are different sites, so the
 * cookie must be SameSite=None and Secure or the browser will not send it.
 */

import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export const SESSION_COOKIE = "receipt_session";

const HUNDRED_EIGHTY_DAYS_MS = 1000 * 60 * 60 * 24 * 180;

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Purpose: Read a valid session id from a Cookie header.
 * Called by: attachSession.
 * Data source: The raw Cookie header string.
 * Awaits: Nothing.
 * Downstream calls: None.
 * Returns null when the cookie is missing or not a UUID, so a guessed value cannot be stored.
 */
export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (cookieHeader === undefined || cookieHeader.length === 0) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) {
      continue;
    }

    const name = part.slice(0, separator).trim();
    if (name !== SESSION_COOKIE) {
      continue;
    }

    try {
      const value = decodeURIComponent(part.slice(separator + 1).trim());
      return UUID_V4.test(value) ? value : null;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Purpose: Attach this request's session id, and refresh the cookie's lifetime.
 * Called by: the receipts router.
 * Data source: The Cookie header, or a new UUID when that cookie is missing or invalid.
 * Awaits: Nothing.
 * Downstream calls: res.cookie, which writes Set-Cookie on the eventual response.
 */
export function attachSession(req: Request, res: Response, next: NextFunction): void {
  const existing = readSessionCookie(req.header("cookie"));
  const sessionId = existing ?? randomUUID();
  res.locals.sessionId = sessionId;
  const isProduction = process.env.NODE_ENV === "production";
  res.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: isProduction ? "none" : "lax",
    secure: isProduction,
    path: "/",
    maxAge: HUNDRED_EIGHTY_DAYS_MS,
  });
  next();
}

/**
 * Purpose: Read the session id the middleware stored for this response.
 * Called by: receipt controllers.
 * Data source: res.locals.sessionId.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function sessionIdFrom(res: Response): string {
  const sessionId = res.locals.sessionId;
  if (typeof sessionId !== "string" || !UUID_V4.test(sessionId)) {
    throw new Error("Session middleware did not run");
  }

  return sessionId;
}
