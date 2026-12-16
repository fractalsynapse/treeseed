import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { html } from 'hono/html';
import { readFileSync } from 'node:fs';
import type { SelectedOperation } from '../sdk.ts';
import type { publishingIdentity } from './identity.ts';
import { publicPublishingApi } from './public-api.ts';
import type { PublishingPresentation } from './presentation.ts';
import { editionComparison, markdownHeaders } from '../editions.ts';
import { compareSections } from '../book-sections.ts';
import { PublishingError, type Actor, type publishingStore } from '../publishing.ts';

type Identity = Awaited<ReturnType<typeof publishingIdentity>>;
type Store = ReturnType<typeof publishingStore>;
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

export function publishingWeb(origin: URL, identity: Identity, store: Store, ready: () => Promise<void>, operations: readonly SelectedOperation[], presentation: PublishingPresentation) {
  const { css, editor, page, releaseReader } = presentation;
  const app = new Hono<{ Variables: { participant?: Actor } }>();
  const cookies = { secure: origin.protocol === 'https:', httpOnly: true, sameSite: 'Lax' as const, path: '/' };
  const sessionName = 'treeseed_session';
  const signinName = 'treeseed_signin';
  async function view(context: Context, title: string, body: ReturnType<typeof html>, actor?: Actor, status: ContentfulStatusCode = 200) {
    return context.json({ title, body: String(await page(title, body)), signedIn: Boolean(actor) }, status, { 'X-Treeseed-View': 'publishing' });
  }

  app.use('*', async (context, next) => {
    context.header('Cache-Control', 'no-store');
    context.header('X-Content-Type-Options', 'nosniff');
    context.header('Referrer-Policy', 'same-origin');
    context.header('Content-Security-Policy', "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' https:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (context.req.method === 'POST' && context.req.path !== '/mcp' && context.req.header('Origin') !== origin.origin) return context.text('Invalid request origin.', 403);
    await next();
  });
  app.use('/work/*', async (context, next) => {
    const actor = await identity.actor(getCookie(context, sessionName));
    if (!actor) return context.redirect('/auth/sign-in', 303);
    context.set('participant', actor);
    await next();
  });
  app.onError((error, ctx) => {
    if (error instanceof PublishingError) return view(ctx, error.message, html`<a href="/work">Back to workspace</a>`, ctx.get('participant'), error.status);
    console.error('TreeSeed publishing request failed', error);
    return ctx.text('The service is unavailable.', 503);
  });

  app.get('/theme.css', context => context.body(css, 200, { 'Content-Type': 'text/css; charset=utf-8' }));
  for (const { name, bytes } of fonts) {
    app.get(`/fonts/${name}.woff2`, context => context.body(bytes, 200, { 'Content-Type': 'font/woff2' }));
  }
  app.get('/readyz', async context => { await ready(); return context.json({ status: 'ready' }); });
  app.get('/auth/sign-in', async context => {
    const { key, url } = await identity.begin();
    setCookie(context, signinName, key, { ...cookies, maxAge: 600 });
    return context.redirect(url.href, 303);
  });
  app.get('/auth/callback', async context => {
    const session = await identity.complete(context.req.url, getCookie(context, signinName));
    deleteCookie(context, signinName, cookies);
    setCookie(context, sessionName, session, { ...cookies, maxAge: 28800 });
    return context.redirect('/work', 303);
  });
  app.post('/auth/sign-out', async context => {
    await identity.signOut(getCookie(context, sessionName));
    deleteCookie(context, sessionName, cookies);
    return context.redirect('/', 303);
  });

  app.get('/', async context => {
    const library = await store.publicLibrary();
    return view(context, 'Published collections', html`<div class="cols">${library.map(collection =>
      html`<article class="panel"><h2><a href="/read/${collection.slug}">${collection.title}</a></h2></article>`)}</div>
      ${library.length ? '' : html`<p>No collections have been published yet.</p>`}`);
  });
  app.get('/read/:slug/:release/download', async context => {
    const release = await store.publicRelease(context.req.param('slug'), context.req.param('release'));
    return context.body(release.markdown, 200, markdownHeaders({
      filename: `${context.req.param('slug')}-${release.id}.md`,
    }));
  });
  app.get('/read/:slug/:release?', async context => {
    const slug = context.req.param('slug');
    const release = await store.publicRelease(slug, context.req.param('release'));
    const exact = `/read/${slug}/${release.id}`;
    return view(context, release.title, html`<nav aria-label="Edition links">
      <a href="${exact}">Exact release</a> · <a href="${exact}/download">Download Markdown</a></nav>${releaseReader(release)}`);
  });

  app.get('/work', async context => {
    const actor = context.get('participant')!;
    const [groups, collections] = await Promise.all([store.groups(actor), store.collections(actor)]);
    return view(context, 'Workspace', html`<div class="cols"><section class="panel"><h2>Working groups</h2>
      <ul>${groups.map(group => html`<li><a href="/work/groups/${group.id}">${group.name}</a> · ${group.role}</li>`)}</ul>
      ${actor.administrator ? html`<form method="post" action="/work/groups" class="form"><label>Group name<input name="name" required></label><button type="submit">Create group</button></form>` : ''}
      </section><section class="panel"><h2>Collections</h2><ul>${collections.map(collection =>
      html`<li><a href="/work/collections/${collection.id}">${collection.title}</a></li>`)}</ul></section></div>`, actor);
  });
  app.post('/work/groups', async context => {
    await store.createGroup(context.get('participant')!, field(await context.req.parseBody(), 'name'));
    return context.redirect('/work', 303);
  });
  app.post('/work/groups/:group/members', async context => {
    const group = context.req.param('group');
    const form = await context.req.parseBody();
    await store.setMember(context.get('participant')!, group, field(form, 'email'), field(form, 'role'));
    return context.redirect(`/work/groups/${group}`, 303);
  });
  app.get('/work/groups/:group', async context => {
    const actor = context.get('participant')!;
    const groupId = context.req.param('group');
    const editions = await store.groupEditions(actor, groupId);
    const group = (await store.groups(actor)).find(item => item.id === groupId)!;
    const books = editions.filter(edition => !editions.some(other => other.book_id === edition.book_id && other.number > edition.number));
    return view(context, group.name, html`<section class="panel"><h2>Books</h2><ul>${books.map(book =>
      html`<li><a href="/work/books/${book.book_id}">${book.title}</a></li>`)}</ul></section>
      ${group.role !== 'reader' ? html`<h2>New book</h2>${editor(group.id, editions)}
      <form method="post" action="/work/collections" class="panel form"><h2>New collection</h2>
      <input type="hidden" name="group" value="${group.id}"><label>Title<input name="title" required></label>
      <label>Public slug<input name="slug" required></label><button type="submit">Create collection</button></form>` : ''}
      ${actor.administrator ? html`<form method="post" action="/work/groups/${group.id}/members" class="panel form">
      <h2>Group access</h2><label>Verified email<input name="email" type="email" required></label><label>Role<select name="role">
      <option>reader</option><option>editor</option><option>publisher</option><option>remove</option></select></label>
      <button type="submit">Save group access</button></form>` : ''}`, actor);
  });
  app.post('/work/books', async context => {
    const form = await context.req.parseBody();
    const book = await store.saveEdition(context.get('participant')!, {
      title: field(form, 'title'), markdown: field(form, 'markdown'), group: field(form, 'group'),
      book: field(form, 'book'), base: field(form, 'base'), related: field(form, 'related'),
    });
    return context.redirect(`/work/books/${book}`, 303);
  });
  app.get('/work/books/:book', async context => {
    const actor = context.get('participant')!;
    const { group, editions } = await store.editions(actor, context.req.param('book'));
    const current = editions[0];
    const readExact = (id: string) => editions.find(edition => edition.id === id);
    const version = context.req.query('edition');
    const comparison = editionComparison(version ? readExact(version) : current, () => context.req.query('compare'), readExact);
    if (!comparison) throw new PublishingError(404, 'Edition unavailable.');
    const { candidate: selected, base: baseline } = comparison;
    const editable = (await store.groups(actor)).some(item => item.id === group && item.role !== 'reader');
    const changes = baseline ? compareSections(baseline.markdown, selected.markdown) : [];
    return view(context, selected.title, html`<nav aria-label="Editions"><ul>${editions.map(edition =>
      html`<li><a href="?edition=${edition.id}">Edition ${edition.number}</a>
      ${selected.id !== edition.id ? html` · <a href="?edition=${selected.id}&amp;compare=${edition.id}">Compare</a>` : ''}</li>`)}</ul></nav>
      ${baseline ? html`<section aria-label="Edition comparison"><h2>Changes from edition ${baseline.number} to ${selected.number}</h2>
      ${changes.length ? changes.map(change => html`<section class="panel"><h3>${change.label}</h3><p class="secondary">${change.kind}</p>
        ${change.kind === 'Moved' ? html`<pre>${change.after}</pre>` : html`<div class="cols">
        ${change.kind !== 'Added' ? html`<div><h4>Edition ${baseline.number}</h4><pre>${change.before}</pre></div>` : ''}
        ${change.kind !== 'Removed' ? html`<div><h4>Edition ${selected.number}</h4><pre>${change.after}</pre></div>` : ''}
        </div>`}</section>`) : html`<p>No changes to the document text.</p>`}</section>`
      : releaseReader({ manifest: [selected] })}
      ${editable && current && selected.id === current.id ? html`<h2>Revise book</h2>${editor(group, await store.groupEditions(actor, group), current)}` : ''}`, actor);
  });
  app.post('/work/collections', async context => {
    const form = await context.req.parseBody();
    const id = await store.createCollection(context.get('participant')!, field(form, 'group'), field(form, 'title'), field(form, 'slug'));
    return context.redirect(`/work/collections/${id}`, 303);
  });
  app.get('/work/collections/:id', async context => {
    const actor = context.get('participant')!;
    const collection = await store.collection(actor, context.req.param('id'));
    const canPublish = (await store.groups(actor)).some(group => group.id === collection.group_id && group.role === 'publisher');
    const history = await store.releaseHistory(actor, collection.id);
    return view(context, collection.title, html`${canPublish ? html`<form method="post" action="/work/collections/${collection.id}/preview" class="panel form">
      <h2>Order editions for this release</h2><p>Set positions starting at 1. Leave unselected editions blank.</p>
      ${(await store.groupEditions(actor, collection.group_id)).map(edition =>
        html`<label>${edition.title} · Edition ${edition.number}
        <input name="position-${edition.id}" type="number" min="1" max="100" placeholder="Position"></label>`)}
      <button type="submit">Preview release</button></form>` : ''}
      <section class="panel"><h2>Release history</h2><ul>${history.map(release => html`<li>${release.withdrawn_at
        ? html`Withdrawn · ${release.id}` : html`<a href="/read/${collection.slug}/${release.id}">Exact release ${release.id}</a>
        ${canPublish ? html`<form method="post" action="/work/collections/${collection.id}/withdraw">
          <input type="hidden" name="release" value="${release.id}"><button>Withdraw</button></form>` : ''}`}</li>`)}</ul></section>`, actor);
  });
  app.post('/work/collections/:id/preview', async context => {
    const id = context.req.param('id');
    const actor = context.get('participant')!;
    const selected = pins(await context.req.parseBody());
    const release = await store.stageRelease(actor, id, selected);
    return view(context, `Preview · ${release.entry.title}`, html`${releaseReader(release)}<form method="post" action="/work/collections/${id}/publish">
      <input type="hidden" name="review" value="${release.reviewId}"><button type="submit">Publish this release</button></form>`, actor);
  });
  app.post('/work/collections/:id/publish', async context => {
    const publication = await store.publish(context.get('participant')!, context.req.param('id'), field(await context.req.parseBody(), 'review'));
    return context.redirect(`/read/${publication.slug}/${publication.id}`, 303);
  });
  app.post('/work/collections/:id/withdraw', async context => {
    const id = context.req.param('id');
    await store.withdraw(context.get('participant')!, id, field(await context.req.parseBody(), 'release'));
    return context.redirect(`/work/collections/${id}`, 303);
  });
  publicPublishingApi(app, origin, store, operations);
  return app;
}
