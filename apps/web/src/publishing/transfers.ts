import { html } from 'hono/html';
import type { Actor } from '../../../../packages/access/src/publishing-identity.ts';
import { KnowledgeFileError, knowledgeFileLimits } from '../../../../packages/knowledge/src/xml/read.ts';
import { invalidTransfer } from '../../../../packages/knowledge/src/xml/transfer-format.ts';
import type { PublishingBooks } from '../../../../packages/knowledge/src/publishing-editions.ts';
import type { PublishingTransfers } from '../../../../packages/publication/src/publishing-transfers.ts';
import type { WorkingGroups } from '../../../../packages/workspace/src/working-groups.ts';

const pagePath = '/work/transfers';
const groupPath = (group: string) => `${pagePath}?group=${group}`;
const reviewPath = (review: string) => `${pagePath}?review=${review}`;
const attachment = (id: string) => `${pagePath}?download=${id}`;

function redirect(location: string) {
  return new Response(null, { status: 303, headers: { Location: location } });
}

export function xmlResponse(body: string | ReadableStream, id: string, sha256: string, length: number | string) {
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8',
    'Content-Disposition': `attachment; filename="treeseed-${id}.xml"`, 'Content-Length': String(length), ETag: `"${sha256}"` } });
}

async function boundedForm(request: Request) {
  const limit = knowledgeFileLimits.archive + 64 * 1024; // Room for the form envelope.
  let bytes = 0;
  const error = () => new KnowledgeFileError(413, 'The file exceeds the import size limit.');
  if (Number(request.headers.get('content-length')) > limit) throw error();
  const body = request.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, stream) {
      bytes += chunk.byteLength;
      if (bytes > limit) throw error();
      stream.enqueue(chunk);
    },
  }));
  try { return await new Response(body, { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } }).formData(); }
  catch (failure) {
    if (failure instanceof KnowledgeFileError) throw failure;
    throw invalidTransfer('Submit a valid publishing transfer form.');
  }
}

function value(form: FormData, name: string) {
  const result = form.get(name);
  return typeof result === 'string' ? result : '';
}

type View = (title: string, body: ReturnType<typeof html>, actor?: Actor, status?: number) => Promise<Response>;

export function transferBrowser(groups: WorkingGroups, books: PublishingBooks, transfers: PublishingTransfers, view: View) {
  async function write(request: Request, actor: Actor) {
    const form = await boundedForm(request);
    const group = value(form, 'group');
    const action = value(form, 'action');
    if (action === 'backup') {
      await transfers.backUp(actor);
      return redirect(pagePath);
    }
    if (action === 'export') {
      const id = await transfers.exportEditions(actor, group, form.getAll('edition').map(String));
      return redirect(attachment(id));
    }
    if (action === 'review') {
      const file = form.get('file');
      if (!(file instanceof File)) throw invalidTransfer('Choose a file to review.');
      const id = await transfers.review(actor, file, group || null, value(form, 'title'));
      return redirect(reviewPath(id));
    }
    if (action === 'confirm') {
      const id = value(form, 'review');
      await transfers.confirm(actor, id, value(form, 'sha256'), value(form, 'mode'));
      return redirect(reviewPath(id));
    }
    throw invalidTransfer('Choose an import, export, backup, or restore action.');
  }

  async function review(actor: Actor, id: string) {
    const item = await transfers.getReview(actor, id);
    const receipt = item.receipt;
    const payload = item.payload;
    const back = item.group_id ? groupPath(item.group_id) : pagePath;
    if (receipt) return view(receipt.kind === 'import' ? 'Import complete' : 'Restore complete', html`<section class="panel">
      ${receipt.kind === 'import' ? html`<h2>Imported books</h2><ul>${receipt.books.map(book => html`<li><a href="/work/books/${book}">Open imported book</a></li>`)}</ul>
        ${receipt.collections.length ? html`<h2>Private collections</h2><ul>${receipt.collections.map(collection => html`<li><a href="/work/collections/${collection.id}">${collection.title}</a></li>`)}</ul>` : ''}`
        : html`<p>${receipt.mode === 'recovery' ? 'Recovery' : 'Test copy'} restored snapshot ${receipt.snapshot}.</p>`}
      <p>SHA-256 <code class="transfer-checksum">${item.sha256}</code></p><a href="${back}">Back to Import and export</a></section>`, actor);
    if (!payload) throw invalidTransfer();
    return view(payload.kind === 'import' ? 'Review import' : 'Review restore', html`<section class="panel">
      ${payload.kind === 'import' ? html`<h2>Editions to import</h2><ul>${payload.editions.map(edition => html`<li>${edition.title} · Edition ${edition.number}</li>`)}</ul>
        ${payload.collections.length ? html`<h2>Collections to import</h2><ul>${payload.collections.map(collection => html`<li>${collection.title} · ${collection.pins.length} editions</li>`)}</ul>` : ''}`
        : html`<h2>Source archive</h2><dl><dt>Source</dt><dd>${payload.source}</dd><dt>Snapshot</dt><dd>${payload.snapshot}</dd>
          <dt>Cutoff</dt><dd>${payload.asOf}</dd><dt>Working groups</dt><dd>${payload.archive.rows.group.length}</dd>
          <dt>Books</dt><dd>${payload.archive.rows.document.length}</dd><dt>Releases</dt><dd>${payload.archive.rows.release.length}</dd></dl>`}
      <p>SHA-256 <code class="transfer-checksum">${item.sha256}</code></p>
      <form class="form" method="post" action="${pagePath}"><input type="hidden" name="action" value="confirm">
        <input type="hidden" name="review" value="${id}"><input type="hidden" name="sha256" value="${item.sha256}">
        ${payload.kind === 'restore' ? html`<label>Restore mode<select name="mode" required><option value="">Choose a mode</option>
          <option value="recovery">Recovery</option><option value="test-copy">Test copy</option></select></label>` : ''}
        <button type="submit">${payload.kind === 'import' ? 'Import editions' : 'Restore this backup'}</button>
        <a href="${back}">Cancel</a></form></section>`, actor);
  }

  function upload(group: string | null) {
    return html`<form class="panel form" method="post" enctype="multipart/form-data" action="${pagePath}">
      <h2>${group ? 'Import books' : 'Restore backup'}</h2>
      <input type="hidden" name="action" value="review"><input type="hidden" name="group" value="${group ?? ''}">
      ${group ? html`<label>Title for Markdown files<input name="title" maxlength="160"></label>
      <p class="secondary">XML and Markdown imports create private editions in this working group.</p>` : html`<p class="secondary">Restore into an empty installation. Sign in with the destination administrator before restoring.</p>`}
      <label>${group ? 'XML or Markdown file' : 'Historical knowledge XML file'}<input name="file" type="file" required
        accept="${group ? '.xml,.md,.markdown' : '.xml'}"></label>
      <button type="submit">${group ? 'Review import' : 'Review restore'}</button></form>`;
  }

  async function overview(actor: Actor, group: string | null) {
    const available = await groups.groups(actor);
    const selected = available.find(item => item.id === group);
    if (group && !selected) await transfers.history(actor, group);
    const history = selected || actor.administrator ? await transfers.history(actor, group) : [];
    const editions = selected ? await books.groupEditions(actor, selected.id) : [];
    const jobs = !selected && actor.administrator ? await transfers.backupJobs(actor) : [];
    return view('Import and export', html`<div class="cols"><div>
      ${selected ? html`<a href="/work/groups/${selected.id}">Back to ${selected.name}</a>
        <form class="panel form" method="post" action="${pagePath}"><h2>Export current editions</h2>
        <input type="hidden" name="action" value="export"><input type="hidden" name="group" value="${selected.id}">
        ${editions.length ? html`<p class="secondary">Select exact editions for the XML file.</p>${editions.map(edition => html`
          <label class="transfer-choice"><input type="checkbox" name="edition" value="${edition.id}"> ${edition.title} · Edition ${edition.number}</label>`)}
          <button type="submit">Download XML</button>` : html`<p class="secondary">Save a book before exporting editions.</p>`}</form>
          ${selected.role === 'reader' ? '' : upload(selected.id)}` : html`<section class="panel"><h2>Working groups</h2>
        ${available.length ? html`<ul class="record-list">${available.map(item => html`<li><a href="${groupPath(item.id)}">${item.name}</a></li>`)}</ul>`
          : html`<p class="secondary">Your working groups will appear here.</p>`}</section>
        ${actor.administrator ? html`<form class="panel form" method="post" action="${pagePath}"><h2>Historical knowledge backup</h2>
          <p>Save groups, books, editions, releases, access grants, and saved XML files in a private archive.</p>
          <input type="hidden" name="action" value="backup"><button type="submit">Create backup</button></form>
          ${jobs.length ? html`<section class="panel"><h2>Backup status</h2><ul class="record-list">${jobs.map(job => html`
            <li><span>${job.requested_at.toISOString()}</span><span>${{ queued: 'Queued', creating: 'Creating', ready: 'Ready', failed: 'Failed · Create a backup to retry' }[job.state]}</span></li>`)}</ul>
            ${jobs.some(job => job.state === 'queued' || job.state === 'creating') ? html`<a href="${pagePath}">Refresh backup status</a>` : ''}</section>` : ''}${upload(null)}` : ''}`}
      </div>${selected || actor.administrator ? html`<section class="panel"><h2>${selected ? 'XML export history' : 'Backup history'}</h2>
        ${!selected && history.length ? html`<p><a href="${pagePath}?latest=backup">Download latest completed backup</a></p>` : ''}
        ${history.length ? html`<ul class="record-list">${history.map(item => html`<li><a href="${attachment(item.id)}">${item.created_at.toISOString()}</a>
        <a href="/work/transfers/${item.id}/preview">Preview</a><code title="${item.sha256}">${item.sha256.slice(0, 12)}</code></li>`)}</ul>` : html`<p class="secondary">No saved files yet.</p>`}</section>` : ''}</div>`, actor);
  }

  return async (request: Request, actor: Actor) => {
    if (request.method === 'POST') return write(request, actor);
    const query = new URL(request.url).searchParams;
    const latest = query.get('latest');
    if (latest === 'backup') {
      const [entry] = await transfers.history(actor, null);
      if (entry) return redirect(attachment(entry.id));
      return view('Backup unavailable', html`<p>No backup has completed yet.</p><a href="${pagePath}">Back to Import and export</a>`, actor, 404);
    }
    const file = query.get('download');
    const id = query.get('review');
    if (file) {
      const { entry, stream, size } = await transfers.download(actor, file);
      return xmlResponse(stream, entry.id, entry.sha256, size);
    }
    if (id) return review(actor, id);
    return overview(actor, query.get('group'));
  };
}
