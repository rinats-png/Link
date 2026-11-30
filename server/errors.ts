import type { ErrorRequestHandler } from 'express';

/** Thrown anywhere in a route; the error middleware turns it into `status + { error }`. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const errorMiddleware: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.body });
    return;
  }
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === 'ENOENT') {
    res.status(404).json({ error: 'Nicht gefunden' });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Ungültiges JSON' });
    return;
  }
  console.error('[tessera]', err);
  res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
};

export function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new HttpError(400, `"${name}" fehlt`);
  return value;
}
