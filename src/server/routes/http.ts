import type { Context } from "hono";

/** Helpers shared by the API routes. */

/** A route parameter that is a positive value fitting the INTEGER id columns. */
export function parseId(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  return id <= 2147483647 ? id : null;
}

/** An error response: `{ error }`, plus `fields` (field → message) when given. */
export const problem = (c: Context, status: 400 | 401 | 403 | 404 | 409 | 422 | 500 | 502, error: string, fields?: Record<string, string>) =>
  c.json(fields ? { error, fields } : { error }, status);
