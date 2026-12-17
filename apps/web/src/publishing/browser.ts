import { parse, serialize } from 'hono/utils/cookie';
import type { NativeHandler } from '../../../../packages/sdk/src/sdk.ts';
import { html } from 'hono/html';
import { readFileSync } from 'node:fs';
import type { publishingIdentity } from '../../../../packages/access/src/publishing-identity.ts';
import type { PublishingPresentation } from '../../../../packages/ui/src/presentation.ts';
import { editionComparison, markdownHeaders } from '../../../../packages/knowledge/src/editions.ts';
import { compareSections } from '../../../../packages/knowledge/src/book-sections.ts';
import { PublishingError, type Actor, type PublishingCollections } from '../../../../packages/publication/src/collections.ts';
import type { WorkingGroups } from '../../../../packages/workspace/src/working-groups.ts';
import type { PublishingBooks } from '../../../../packages/knowledge/src/publishing-editions.ts';

type Identity = Awaited<ReturnType<typeof publishingIdentity>>;
type Services = { groups: WorkingGroups; books: PublishingBooks; collections: PublishingCollections };
type Fields = Record<string, string | File | (string | File)[]>;

const fonts = [
  ['geist', '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'],
  ['space-grotesk', '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2'],
].map(([name, path]) => ({ name, bytes: new Uint8Array(readFileSync(new URL(import.meta.resolve(path!)))) }));

function field(form: Fields, name: string) {
  return typeof form[name] === 'string' ? form[name] : '';
}

function pins(form: Fields): string[] {
  const exact = field(form, 'editions');
  if (exact) return exact.split(',').filter(Boolean);
  const order = Object.keys(form).filter(name => name.startsWith('position-') && field(form, name))
    .map(name => ({ edition: name.slice('position-'.length), position: Number(field(form, name)) }));
  if (order.some(item => !Number.isInteger(item.position) || item.position < 1 || item.position > order.length) ||
    new Set(order.map(item => item.position)).size !== order.length) {
    throw new PublishingError(400, 'Number the selected editions in order starting at 1.');
  }
  return order.sort((first, second) => first.position - second.position).map(item => item.edition);
}

type BrowserInput = { request: Request; params: Record<string, string>; actor?: Actor };
type BrowserOperation = (input: BrowserInput) => Promise<Response>;

const browserHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' https:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function redirect(location: string, status: number, headers = new Headers()) {
  headers.set('Location', location);
  return new Response(null, { status, headers });
}

async function readForm(request: Request): Promise<Fields> {
  return Object.fromEntries(await request.formData());
}

export function publishingBrowser(origin: URL, identity: Identity, { groups: groupService, books: bookService, collections: collectionService }: Services, presentation: PublishingPresentation) {
  const { css, editor, page, releaseReader } = presentation;
  const cookies = { secure: origin.protocol === 'https:', httpOnly: true, sameSite: 'Lax' as const, path: '/' };
  const sessionName = 'treeseed_session';
  const signInName = 'treeseed_signin';
  const cookie = (request: Request, name: string) => parse(request.headers.get('cookie') ?? '', name)[name];

  async function view(title: string, body: ReturnType<typeof html>, actor?: Actor, status = 200) {
    return Response.json({ title, body: String(await page(title, body)), signedIn: Boolean(actor) },
      { status, headers: { 'X-Treeseed-View': 'publishing' } });
  }

  const operations: Record<string, BrowserOperation> = {
    library: async ({ request, params, actor }) => {
      const library = await collectionService.publicLibrary();
      return view('Published collections', html`<div class="cols">${library.map(collection =>
        html`<article class="panel"><h2><a href="/read/${collection.slug}">${collection.title}</a></h2></article>`)}</div>
        ${library.length ? '' : html`<p>No collections have been published yet.</p>`}`);
    },
    downloadRelease: async ({ request, params, actor }) => {
      const release = await collectionService.publicRelease(params.slug!, params.release!);
      return new Response(release.markdown, { headers: markdownHeaders({
        filename: `${params.slug!}-${release.id}.md`,
      }) });
    },
    exactRelease: async ({ request, params, actor }) => {
      const slug = params.slug!;
      const release = await collectionService.publicRelease(slug, params.release);
      const exact = `/read/${slug}/${release.id}`;
      return view(release.title, html`<nav aria-label="Edition links">
        <a href="${exact}">Exact release</a> · <a href="${exact}/download">Download Markdown</a></nav>${releaseReader(release)}`);
    },

    workspace: async ({ request, params, actor }) => {
      const [groups, collections] = await Promise.all([groupService.groups(actor!), collectionService.collections(actor!)]);
      return view('Workspace', html`<div class="cols"><section class="panel"><h2>Working groups</h2>
        <ul>${groups.map(group => html`<li><a href="/work/groups/${group.id}">${group.name}</a> · ${group.role}</li>`)}</ul>
        ${actor!.administrator ? html`<form method="post" action="/work/groups" class="form"><label>Group name<input name="name" required></label><button type="submit">Create group</button></form>` : ''}
        </section><section class="panel"><h2>Collections</h2><ul>${collections.map(collection =>
        html`<li><a href="/work/collections/${collection.id}">${collection.title}</a></li>`)}</ul></section></div>`, actor);
    },
    createPublishingGroup: async ({ request, params, actor }) => {
      await groupService.createGroup(actor!, field(await readForm(request), 'name'));
      return redirect('/work', 303);
    },
    setPublishingGroupMember: async ({ request, params, actor }) => {
      const group = params.group!;
      const form = await readForm(request);
      await groupService.setMember(actor!, group, field(form, 'email'), field(form, 'role'));
      return redirect(`/work/groups/${group}`, 303);
    },
    publishingGroup: async ({ request, params, actor }) => {
      const groupId = params.group!;
      const editions = await bookService.groupEditions(actor!, groupId);
      const group = (await groupService.groups(actor!)).find(item => item.id === groupId)!;
      const books = editions.filter(edition => !editions.some(other => other.book_id === edition.book_id && other.number > edition.number));
      return view(group.name, html`<section class="panel"><h2>Books</h2><ul>${books.map(book =>
        html`<li><a href="/work/books/${book.book_id}">${book.title}</a></li>`)}</ul></section>
        ${group.role !== 'reader' ? html`<h2>New book</h2>${editor(group.id, editions)}
        <form method="post" action="/work/collections" class="panel form"><h2>New collection</h2>
        <input type="hidden" name="group" value="${group.id}"><label>Title<input name="title" required></label>
        <label>Public slug<input name="slug" required></label><button type="submit">Create collection</button></form>` : ''}
        ${actor!.administrator ? html`<form method="post" action="/work/groups/${group.id}/members" class="panel form">
        <h2>Group access</h2><label>Verified email<input name="email" type="email" required></label><label>Role<select name="role">
        <option>reader</option><option>editor</option><option>publisher</option><option>remove</option></select></label>
        <button type="submit">Save group access</button></form>` : ''}`, actor);
    },
    savePublishingEdition: async ({ request, params, actor }) => {
      const form = await readForm(request);
      const book = await bookService.saveEdition(actor!, {
        title: field(form, 'title'), markdown: field(form, 'markdown'), group: field(form, 'group'),
        book: field(form, 'book'), base: field(form, 'base'), related: field(form, 'related'),
      });
      return redirect(`/work/books/${book}`, 303);
    },
    publishingBook: async ({ request, params, actor }) => {
      const { group, editions } = await bookService.editions(actor!, params.book!);
      const current = editions[0];
      const readExact = (id: string) => editions.find(edition => edition.id === id);
      const version = new URL(request.url).searchParams.get('edition') ?? undefined;
      const comparison = editionComparison(version ? readExact(version) : current, () => new URL(request.url).searchParams.get('compare') ?? undefined, readExact);
      if (!comparison) throw new PublishingError(404, 'Edition unavailable.');
      const { candidate: selected, base: baseline } = comparison;
      const editable = (await groupService.groups(actor!)).some(item => item.id === group && item.role !== 'reader');
      const changes = baseline ? compareSections(baseline.markdown, selected.markdown) : [];
      return view(selected.title, html`<nav aria-label="Editions"><ul>${editions.map(edition =>
        html`<li><a href="?edition=${edition.id}">Edition ${edition.number}</a>
        ${selected.id !== edition.id ? html` · <a href="?edition=${selected.id}&amp;compare=${edition.id}">Compare</a>` : ''}</li>`)}</ul></nav>
        ${baseline ? html`<section aria-label="Edition comparison"><h2>Changes from edition ${baseline.number} to ${selected.number}</h2>
        ${changes.length ? changes.map(change => html`<section class="panel"><h3>${change.label}</h3><p class="secondary">${change.kind}</p>
          ${change.kind === 'Moved' ? html`<pre>${change.after}</pre>` : html`<div class="cols">
          ${change.kind !== 'Added' ? html`<div><h4>Edition ${baseline.number}</h4><pre>${change.before}</pre></div>` : ''}
          ${change.kind !== 'Removed' ? html`<div><h4>Edition ${selected.number}</h4><pre>${change.after}</pre></div>` : ''}
          </div>`}</section>`) : html`<p>No changes to the document text.</p>`}</section>`
        : releaseReader({ manifest: [selected] })}
        ${editable && current && selected.id === current.id ? html`<h2>Revise book</h2>${editor(group, await bookService.groupEditions(actor!, group), current)}` : ''}`, actor);
    },
    createPublishingCollection: async ({ request, params, actor }) => {
      const form = await readForm(request);
      const id = await collectionService.createCollection(actor!, field(form, 'group'), field(form, 'title'), field(form, 'slug'));
      return redirect(`/work/collections/${id}`, 303);
    },
    publishingCollection: async ({ request, params, actor }) => {
      const collection = await collectionService.collection(actor!, params.id!);
      const canPublish = (await groupService.groups(actor!)).some(group => group.id === collection.group_id && group.role === 'publisher');
      const history = await collectionService.releaseHistory(actor!, collection.id);
      return view(collection.title, html`${canPublish ? html`<form method="post" action="/work/collections/${collection.id}/preview" class="panel form">
        <h2>Order editions for this release</h2><p>Set positions starting at 1. Leave unselected editions blank.</p>
        ${(await bookService.groupEditions(actor!, collection.group_id)).map(edition =>
          html`<label>${edition.title} · Edition ${edition.number}
          <input name="position-${edition.id}" type="number" min="1" max="100" placeholder="Position"></label>`)}
        <button type="submit">Preview release</button></form>` : ''}
        <section class="panel"><h2>Release history</h2><ul>${history.map(release => html`<li>${release.withdrawn_at
          ? html`Withdrawn · ${release.id}` : html`<a href="/read/${collection.slug}/${release.id}">Exact release ${release.id}</a>
          ${canPublish ? html`<form method="post" action="/work/collections/${collection.id}/withdraw">
            <input type="hidden" name="release" value="${release.id}"><button>Withdraw</button></form>` : ''}`}</li>`)}</ul></section>`, actor);
    },
    previewPublishingCollection: async ({ request, params, actor }) => {
      const id = params.id!;
      const selected = pins(await readForm(request));
      const release = await collectionService.stageRelease(actor!, id, selected);
      return view(`Preview · ${release.entry.title}`, html`${releaseReader(release)}<form method="post" action="/work/collections/${id}/publish">
        <input type="hidden" name="review" value="${release.reviewId}"><button type="submit">Publish this release</button></form>`, actor);
    },
    publishPublishingCollection: async ({ request, params, actor }) => {
      const publication = await collectionService.publish(actor!, params.id!, field(await readForm(request), 'review'));
      return redirect(`/read/${publication.slug}/${publication.id}`, 303);
    },
    withdrawPublishingCollection: async ({ request, params, actor }) => {
      const id = params.id!;
      await collectionService.withdraw(actor!, id, field(await readForm(request), 'release'));
      return redirect(`/work/collections/${id}`, 303);
    },
  };

  operations.currentRelease = operations.exactRelease!;

  const assetsAndIdentity: Record<string, NativeHandler> = {
    'publishing-theme': () => new Response(css, { headers: { 'Content-Type': 'text/css; charset=utf-8' } }),
    ...Object.fromEntries(fonts.map(({ name, bytes }) => ['publishing-font-' + name,
      () => new Response(bytes, { headers: { 'Content-Type': 'font/woff2' } })])),
    async 'publishing-sign-in'() {
      const { key, url } = await identity.begin();
      return redirect(url.href, 303, new Headers({ 'Set-Cookie': serialize(signInName, key, { ...cookies, maxAge: 600 }) }));
    },
    async 'publishing-auth-callback'(request) {
      const session = await identity.complete(request.url, cookie(request, signInName));
      const headers = new Headers();
      headers.append('Set-Cookie', serialize(signInName, '', { ...cookies, maxAge: 0 }));
      headers.append('Set-Cookie', serialize(sessionName, session, { ...cookies, maxAge: 28800 }));
      return redirect('/work', 303, headers);
    },
    async 'publishing-sign-out'(request) {
      await identity.signOut(cookie(request, sessionName));
      return redirect('/', 303, new Headers({ 'Set-Cookie': serialize(sessionName, '', { ...cookies, maxAge: 0 }) }));
    },
  };

  function secure(handle: NativeHandler): NativeHandler {
    return async (request, params) => {
      let response: Response | undefined;
      try {
        response = request.method === 'POST' && request.headers.get('Origin') !== origin.origin
          ? new Response('Invalid request origin.', { status: 403 })
          : await handle(request, params);
      } catch (error) {
        if (error instanceof PublishingError) {
          response = await view(error.message, html`<a href="/work">Back to workspace</a>`, undefined, error.status);
        } else {
          console.error('TreeSeed publishing request failed', error);
          response = new Response('The service is unavailable.', { status: 503 });
        }
      }
      if (response) for (const [name, value] of Object.entries(browserHeaders)) response.headers.set(name, value);
      return response;
    };
  }

  return {
    accountUrl: identity.accountUrl,
    operations: Object.fromEntries(Object.entries(operations).map(([id, handle]) => [id, secure(async (request, params) => {
      const path = new URL(request.url).pathname;
      const actor = path === '/work' || path.startsWith('/work/') ? await identity.actor(cookie(request, sessionName)) : undefined;
      if ((path === '/work' || path.startsWith('/work/')) && !actor) return redirect('/auth/sign-in', 303);
      return handle({ request, params: { ...params }, actor });
    })])),
    native: Object.fromEntries(Object.entries(assetsAndIdentity).map(([id, handle]) => [id, secure(handle)])),
  };
}
