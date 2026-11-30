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
  // The body parsers' own refusals are the client's fault, not a server error worth a log line.
  const parser: Record<string, [number, string]> = {
    'entity.too.large': [413, 'Anfrage zu groß'],
    'encoding.unsupported': [415, 'Komprimierte Anfragen werden nicht angenommen'],
    'charset.unsupported': [415, 'Zeichensatz wird nicht unterstützt'],
    'request.aborted': [400, 'Anfrage abgebrochen'],
    'request.size.invalid': [400, 'Ungültige Anfrage'],
    'entity.verify.failed': [400, 'Ungültige Anfrage'],
  };
  const known = typeof err?.type === 'string' ? parser[err.type] : undefined;
  if (known) {
    res.status(known[0]).json({ error: known[1] });
    return;
  }
  console.error('[tessera]', err);
  res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
};

export function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new HttpError(400, `"${name}" fehlt`);
  return value;
}
