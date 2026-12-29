/** Shared helpers for the API route handlers in app/api. */
import "server-only";
import { DbNotConfiguredError } from "./db";

/** JSON error response, e.g. jsonError(404, "No data for XYZ"). */
export function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}

/** Turn an unexpected error (usually "can't reach the database") into a 503. */
export function databaseError(err: unknown): Response {
  if (err instanceof DbNotConfiguredError) {
    return jsonError(503, "Database not configured (DATABASE_URL is missing)");
  }
  console.error(`request failed: ${safeErrorLine(err)}`);
  return jsonError(503, "Database unavailable");
}

/** One log line for an error with no values in it (name, code, table, column and constraint only). */
export function safeErrorLine(err: unknown): string {
  if (!err || typeof err !== "object") return typeof err === "string" ? "error" : String(err === undefined ? "error" : typeof err);
  const e = err as { name?: unknown; code?: unknown; constraint?: unknown; column?: unknown; table?: unknown };
  const word = (v: unknown) => (typeof v === "string" && /^[\w.-]{1,64}$/.test(v) ? v : null);
  return [word(e.name) ?? "Error", word(e.code) && `code=${e.code}`, word(e.table) && `table=${e.table}`, word(e.column) && `column=${e.column}`, word(e.constraint) && `constraint=${e.constraint}`].filter(Boolean).join(" ");
}
