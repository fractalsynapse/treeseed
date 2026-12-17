export class PublishingError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 422 | 503;

  constructor(status: number, message: string) {
    super(message);
    if (status !== 400 && status !== 403 && status !== 404 && status !== 409 && status !== 422 && status !== 503) throw new Error('Unsupported publishing status.');
    this.status = status;
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function recordId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new PublishingError(404, 'Record unavailable.');
  return value;
}

export function titleText(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 160) throw new PublishingError(400, 'Enter a title of up to 160 characters.');
  return value.trim();
}
