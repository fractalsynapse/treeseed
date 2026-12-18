import { expandPath } from '../../../../apps/web/src/paths.ts';

export class DraftProblem extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

export function draftWriter(csrf: string, retries: Map<string, string>) {
  return async function write<Result>(path: string, body: object): Promise<Result> {
    const json = JSON.stringify(body);
    const key = `${path}\n${json}`;
    const idempotency = retries.get(key) ?? crypto.randomUUID();
    retries.set(key, idempotency);
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotency, 'X-CSRF-Token': csrf }, body: json,
    });
    const result = await response.json();
    if (!response.ok) throw new DraftProblem(result.message ?? 'The draft could not be saved.', result.code);
    return result as Result;
  };
}

export async function saveDocumentDraft<Result>(write: ReturnType<typeof draftWriter>, input: {
  recordId?: string; createPath: string; versionPath: string; record: object; edition: object; recordCreated(id: string): void;
}) {
  let id = input.recordId;
  if (!id) {
    const record = await write<{ id: string }>(input.createPath, input.record);
    id = String(record.id);
    input.recordCreated(id);
  }
  const edition = await write<Result>(expandPath(input.versionPath, { documentId: id }), input.edition);
  return { documentId: id, edition };
}
