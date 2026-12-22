import type { RequestHandler, Response } from "express";

/**
 * The most an auth request body may be. Auth bodies are an email, a password,
 * a name and a code: well under 1 KB. 64 KB leaves room without letting one
 * request hold megabytes in memory.
 */
export const AUTH_BODY_LIMIT_BYTES = 64 * 1024;

/** Better Auth's own error shape, `{ code, message }`, which its client expects. */
function tooLarge(res: Response, closeConnection: boolean) {
  if (closeConnection) res.set("Connection", "close");
  res.status(413).json({
    code: "BODY_TOO_LARGE",
    message: "That request is too large. Check what you entered and try again.",
  });
}

/**
 * Reads the body for Better Auth, up to `limit` bytes, before its handler.
 *
 * Better Auth is mounted before express.json() (it must read the stream
 * itself, CLAUDE.md §4), so no body parser's limit applies to it, and its Node
 * adapter reads whatever arrives. This middleware:
 * - refuses a Content-Length over the limit before reading anything, and
 *   closes the connection rather than read what was declared;
 * - otherwise counts bytes as they stream in, so a chunked body (no
 *   Content-Length) is capped too. Past the limit it answers at once and
 *   throws the rest away as it arrives, keeping none of it.
 *
 * The body is handed on as text in `req.body`. Better Auth's adapter takes a
 * body that something before it already read, and sends it on unchanged.
 */
export function readAuthBody(limit = AUTH_BODY_LIMIT_BYTES): RequestHandler {
  return (req, res, next) => {
    const declared = req.headers["content-length"];
    if (declared !== undefined && Number(declared) > limit) {
      tooLarge(res, true);
      return;
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    req.on("data", (chunk: Buffer) => {
      if (settled) return; // over the limit already: discard
      size += chunk.length;
      if (size > limit) {
        settled = true;
        chunks.length = 0;
        tooLarge(res, false);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (size > 0) req.body = Buffer.concat(chunks, size).toString("utf8");
      next();
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      next(err);
    });
  };
}
