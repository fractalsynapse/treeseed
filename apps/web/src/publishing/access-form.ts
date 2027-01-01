import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { validBrowserCsrf } from '../../../../packages/access/src/session-tokens.ts';
import { accessInvalid, type PublishingPrincipal } from '../../../../packages/access/src/default-workspace-access.ts';

export async function readMutation(request: Request, actor: PublishingPrincipal) {
  if (request.headers.get('Origin') !== publishingOrigin().origin) throw new PublishingError(403, 'Invalid request origin.');
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded' ||
      Number(request.headers.get('Content-Length')) > 8192) throw accessInvalid('Submit this form from the workspace.');
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let body = '';
  if (!reader) throw accessInvalid('Missing form data.');
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      body += decoder.decode(value, { stream: true });
      if (body.length > 8192) {
        await reader.cancel();
        throw accessInvalid('The form is too large.');
      }
    }
  } finally { reader.releaseLock(); }
  const form = new URLSearchParams(body + decoder.decode());
  if (!validBrowserCsrf(actor.csrfToken, form.get('csrf'))) throw new PublishingError(403, 'Reopen this page and try again.');
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test((form.get('key') ?? ''))) throw accessInvalid('Reopen this page and try again.');
  return form;
}
