import { browserAction } from '../../../../packages/access/src/browser-action.ts';
import { browserSignInCookies, browserSignInHandlers } from '../../../../packages/access/src/browser-flow.ts';
import { parse } from 'hono/utils/cookie';
import type { NativeHandler } from '../../../../packages/sdk/src/sdk.ts';
import { html } from 'hono/html';
import { readFileSync } from 'node:fs';
import { publishingIdentityDestination, type publishingIdentity } from '../../../../packages/access/src/publishing-identity.ts';
import type { Context } from 'cordis';
import type { PublishingPresentation } from '../../../../packages/ui/src/presentation.ts';
import { editionComparison, markdownHeaders } from '../../../../packages/knowledge/src/editions.ts';
import { compareSections } from '../../../../packages/knowledge/src/book-sections.ts';
import { PublishingError, type PublishingCollections } from '../../../../packages/publication/src/collections.ts';
import type { WorkingGroups } from '../../../../packages/workspace/src/working-groups.ts';
import type { PublishingBooks } from '../../../../packages/knowledge/src/publishing-editions.ts';

import { transferBrowser, xmlResponse } from './transfers.ts';
import type { PublishingTransfers } from '../../../../packages/publication/src/publishing-transfers.ts';
import { KnowledgeFileError } from '../../../../packages/knowledge/src/xml/read.ts';

import { noticeBrowser } from './notices.ts';
import { brandBrowser } from './branding.ts';
import type { EditionVersions } from '../../../../packages/knowledge/src/publishing-search.ts';
import { publicReleasePath, workspaceEditionPath } from '../../../../packages/knowledge/src/publishing-references.ts';
import { changeSavedReference, savedReferences } from './research.ts';
import type {} from '../../../../packages/publication/src/homepage-collections.ts';
import type {} from '../../../../packages/knowledge/src/publishing-drafts.ts';
import { editorialPath, editorialStatus } from '../../../../packages/knowledge/src/editorial-contract.ts';
import { editorialBrowserOperations, editorialTasks } from './editorial.ts';
import { field, readForm, redirect, type BrowserOperation, type BrowserView, type Fields } from './browser-input.ts';
import { evidenceReader } from './evidence-reading.ts';
import { discoveryResults, knowledgeSearchForm } from './discovery.ts';
import { publicReaderDestination } from '../../../../packages/publication/src/public-reader.ts';
import { accountBrowser } from './account.ts';
import type {} from '../../../../packages/access/src/publishing-accounts.ts';
import { knowledgeBrowser, knowledgePath, type BrowserKnowledgeExchange } from './knowledge.ts';
import { publishingAgentPeople } from './agent-access.ts';
import { agentPeoplePath } from '../../../../packages/access/src/publishing-agent-access.ts';
import type {} from '../../../../packages/access/src/default-workspace-access.ts';

type Identity = Awaited<ReturnType<typeof publishingIdentity>>;
type Services = { groups: WorkingGroups; books: PublishingBooks; collections: PublishingCollections };
export type BrowserAdapters = {
  transfers: PublishingTransfers;
  accounts: Context['publishingAccounts'];
  branding: Context['publishingBranding'];
  search: Context['publishingSearch'];
  references: Context['publishingResearchReferences'];
  drafts: Context['publishingDrafts'];
  editorial: Context['publishingEditorial'];
  evidence: Context['publishingEvidence'];
  homepage: Context['publishingHomepageCollections'];
  notices: Context['publishingNotices'];
  signIn: Context['workspaceSignIn'];
  knowledge: BrowserKnowledgeExchange;
  knowledgePage: boolean;
  agentAccess: Context['publishingAgentAccess'];
  access: Context['publishingAccess'];
};

const fonts = [
  ['geist', '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'],
  ['space-grotesk', '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2'],
].map(([name, path]) => ({ name, bytes: new Uint8Array(readFileSync(new URL(import.meta.resolve(path!)))) }));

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

const browserHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' https:; media-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

export function publishingBrowser(origin: URL, identity: Identity, { groups: groupService, books: bookService, collections: collectionService }: Services,
  presentation: PublishingPresentation, { transfers, accounts, branding, search, references, drafts, editorial, evidence, homepage, notices, signIn, knowledge, knowledgePage, agentAccess, access }: Partial<BrowserAdapters>) {
  const { css, editor, page } = presentation;
  const releaseReader = evidenceReader(presentation.releaseReader, evidence);
  const sessionName = 'treeseed_session';
  const signInCookies = browserSignInCookies(origin, { proof: 'treeseed_signin', session: sessionName });
  const cookie = (request: Request, name: string) => parse(request.headers.get('cookie') ?? '', name)[name];

  const view: BrowserView = async (title, body, actor, status = 200, fields) => {
    return Response.json({ title, body: String(await page(title, body)), signedIn: Boolean(actor), ...fields },
      { status, headers: { 'X-Treeseed-View': 'publishing' } });
  };

  const managedAccount = accounts && accountBrowser(origin, accounts, identity, request => cookie(request, sessionName),
    (location, key) => {
      const action = browserAction(new Request(origin));
      signInCookies.setProof(action, key);
      return action.redirect(location, 303);
    });
  const manageBrand = branding && brandBrowser(origin, branding, identity, request => cookie(request, sessionName));
  const externalOrigin = process.env.TREESEED_PUBLIC_READER_ORIGIN;
  const externalReader = externalOrigin ? new URL(externalOrigin) : undefined;
  if (externalReader && (!['https:', 'http:'].includes(externalReader.protocol) || externalReader.href !== externalReader.origin + '/')) throw new Error('Set TREESEED_PUBLIC_READER_ORIGIN to a reader origin.');
  const notice = notices && noticeBrowser(origin, notices, identity, request => cookie(request, sessionName));
  const transferPage = transfers && transferBrowser(groupService, bookService, transfers, view);
  const groupKnowledge = knowledge && knowledgeBrowser(groupService, knowledge, view);
  const people = agentAccess && access && publishingAgentPeople(agentAccess, access);
  function requireAdapter<T>(adapter: T | undefined, name: keyof BrowserAdapters): T {
    if (!adapter) throw new Error(`The publishing browser requires the ${name} adapter.`);
    return adapter;
  }
  const operations: Record<string, BrowserOperation> = {
    ...editorialBrowserOperations(view, editorial, evidence),
    createPublishingDraft: async ({ request, actor }) => {
      const form = await readForm(request);
      const draft = await requireAdapter(drafts, 'drafts').create(actor!, field(form, 'group'),
        field(form, 'book') || undefined, field(form, 'base') || undefined);
      return redirect('/work/drafts/' + draft, 303);
    },
    publishingDraft: async ({ params, actor }) => {
      const service = requireAdapter(drafts, 'drafts');
      const draft = await service.read(actor!, params.draft!);
      const agents = await service.agents(actor!, draft.draft);
      return view(draft.outline.title, html``, actor, 200, { draft, agents });
    },
    changePublishingDraft: async ({ request, params, actor }) => {
      const service = requireAdapter(drafts, 'drafts');
      const id = params.draft!;
      const json = request.headers.get('Accept') === 'application/json';
      try {
        const input = await readForm(request);
        const revision = Number(field(input, 'revision'));
        const action = field(input, 'action');
        if (action === 'save' && json && Number.isSafeInteger(revision)) {
          return Response.json(await service.change(actor!, id, revision, JSON.parse(field(input, 'outline'))));
        }
        if (action === 'finish' && Number.isSafeInteger(revision)) {
          const edition = await service.finish(actor!, id, revision);
          return json ? Response.json(edition) : redirect(edition.path, 303);
        }
        if (json && (action === 'grant' || action === 'revoke') && field(input, 'agent')) {
          return Response.json(await service.setGrant(actor!, id, field(input, 'agent'), action === 'grant', field(input, 'evidence') === 'yes'));
        }
        throw new PublishingError(400, 'Choose a valid draft action.');
      } catch (error) {
        if (!(error instanceof PublishingError) && !(error instanceof SyntaxError)) throw error;
        const message = error instanceof PublishingError ? error.message : 'Review the draft and try again.';
        const status = error instanceof PublishingError ? error.status : 400;
        if (!json) return view('Draft kept', html`<p role="alert">${message}</p>
          <a href="/work/drafts/${id}">Back to draft</a>`, actor, status);
        return Response.json({ message }, { status });
      }
    },
    publishingDraftPreview: async ({ request, params, actor }) => {
      const service = requireAdapter(drafts, 'drafts');
      const id = params.draft!;
      const draft = await service.read(actor!, id);
      const revision = Number(new URL(request.url).searchParams.get('revision') ?? draft.revision);
      const address = '/work/drafts/' + draft.draft;
      if (draft.revision !== revision) {
        return view('Draft changed', html`<p>Open the current draft to review its latest changes.</p>
          <a href="${address}">Back to draft</a>`, actor, 409);
      }
      if (draft.saved) return redirect(draft.saved.path, 303);
      const preview = await service.preview(actor!, id, revision);
      const latest = draft.book ? (await bookService.editions(actor!, draft.book)).editions[0] : undefined;
      const advanced = latest && latest.id !== draft.base;
      const written = draft.outline.chapters.some(chapter => chapter.sections.some(section => section.markdown.trim()));
      return view('Preview draft', html`
        <div class="draft-preview-actions">
          <a class="secondary-action" href="${address}">Back to draft</a>
          ${advanced ? html`<section class="panel" role="status"><strong>A newer edition was saved.</strong>
            <p>Your draft is kept. Review the latest edition before carrying over your changes.</p>
            <a href="${workspaceEditionPath(latest.book_id, latest.id)}">Open edition ${latest.number}</a></section>`
            : written ? html`<form method="post" action="${address}">
              <input type="hidden" name="action" value="finish"><input type="hidden" name="revision" value="${revision}">
              <button type="submit">Save edition</button>
            </form>` : html`<p>Write a section before saving an edition.</p>`}
        </div>
        ${await releaseReader({ manifest: [{ id: draft.draft, book_id: draft.book ?? draft.draft, number: (draft.baseNumber ?? 0) + 1,
          title: preview.title, markdown: preview.markdown, related: null }] }, undefined, { preview: true }, { group: draft.group })}`, actor);
    },
    publishingSavedReferences: async ({ request, actor }) => view('Saved references',
      await savedReferences(requireAdapter(references, 'references'), actor!, new URL(request.url)), actor),
    changePublishingSavedReference: ({ request, actor }) =>
      changeSavedReference(requireAdapter(references, 'references'), actor!, request),
    saveHomepageCollections: async ({ request, actor }) => {
      const form = await request.formData();
      const slugs = form.getAll('collection');
      if (slugs.some(value => typeof value !== 'string')) throw new PublishingError(400, 'Choose published collections from the list.');
      await requireAdapter(homepage, 'homepage').save(actor!, Number(form.get('revision')), slugs as string[]);
      return redirect('/work/branding?homepage=saved#homepage-collections', 303);
    },
    publishingKnowledge: ({ request, params, actor }) => requireAdapter(groupKnowledge, 'knowledge')(request, actor!, params.group!),
    submitPublishingKnowledge: ({ request, params, actor }) => requireAdapter(groupKnowledge, 'knowledge')(request, actor!, params.group!),
    publishingTransfers: ({ request, actor }) => requireAdapter(transferPage, 'transfers')(request, actor!),
    submitPublishingTransfer: ({ request, actor }) => requireAdapter(transferPage, 'transfers')(request, actor!),
    downloadReleaseXml: async ({ params }) => {
      const { release, artifact } = await collectionService.exportPublicRelease(params.slug!, params.release!);
      return xmlResponse(artifact.xml, release.id, artifact.sha256, artifact.bytes);
    },
    publishingNotices: async ({ request, actor }) => requireAdapter(notice, 'notices').page(request, actor!, await editorial?.tasks(actor!)),
    markPublishingNoticeRead: ({ request, actor }) => requireAdapter(notice, 'notices').page(request, actor!),
    publishingSearch: async ({ request, actor }) => {
      const query = new URL(request.url).searchParams;
      const q = query.get('q')?.trim().slice(0, 160) ?? '';
      const requestedScope = query.get('scope');
      const scope = requestedScope === 'all' || requestedScope === 'public' ? requestedScope : 'workspace';
      const requestedVersions = query.get('versions');
      const versions: EditionVersions = requestedVersions === 'latest' || requestedVersions === 'earlier' ? requestedVersions : 'all';
      const group = scope === 'public' ? undefined : query.get('group') || undefined;
      const result = await requireAdapter(search, 'search').workspace(actor!, q, group, query.get('cursor') ?? undefined, scope, versions);
      const next = new URLSearchParams({ q, scope, versions, ...(group ? { group } : {}),
        ...(result.nextCursor ? { cursor: result.nextCursor } : {}) });
      return view('Search books', html`
        ${knowledgeSearchForm('/work/search', { query: q, scope, versions, group, groups: result.groups })}
        <section class="panel"><h2>Matching editions</h2>${discoveryResults(result.items)}
        ${result.nextCursor ? html`<a href="?${next.toString()}" class="secondary-action">Next page</a>` : ''}</section>`, actor);
    },
    library: async ({ request }) => {
      const query = new URL(request.url).searchParams;
      const q = query.get('q')?.trim().slice(0, 160) ?? '';
      const browse = query.get('browse') === 'all';
      const featured = !q && !browse && !query.has('cursor') ? await homepage?.featured() : null;
      const { items, nextCursor } = featured == null
        ? await requireAdapter(search, 'search').library(q, query.get('cursor') ?? undefined)
        : { items: [], nextCursor: null };
      const cards = featured?.map(item => ({ ...item, url: '/read/' + item.slug })) ?? items;
      return view('Published collections', html`${knowledgeSearchForm('/', { query: q })}
        ${featured != null ? html`<div class="featured-collections-heading">
          ${featured.length ? html`<h2>Featured collections</h2>` : ''}
          <a class="secondary-action" href="/?browse=all">Browse all collections</a></div>` : ''}
        ${items.length && q ? discoveryResults(items, true) : cards.length ? html`<ul class="collection-grid">${cards.map(collection =>
        html`<li class="collection-card"><a href="${collection.url}"><h2>${collection.title}</h2>
          <span class="card-action">Read collection <span aria-hidden="true">→</span></span></a></li>`)}</ul>`
        : featured != null ? '' : html`<section class="panel empty-state"><h2>${q ? 'No collections match your search' : 'No collections have been published yet'}</h2>
          ${q ? html`<a href="/">Clear search</a>` : html`<p class="secondary">Collections appear here after a working group publishes a release.</p>
          <a class="primary-action" href="/work">Open workspace</a>`}</section>`}
        ${nextCursor ? html`<a href="?${new URLSearchParams({q,cursor:nextCursor,...(browse && { browse: 'all' })})}" class="secondary-action">Next page</a>` : ''}`);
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
      const external = publicReaderDestination(externalReader ? { publicReaderMode: 'external', publicRecordOrigin: externalReader } : undefined,
        new URL(request.url).pathname, new URL(request.url).searchParams);
      if (external && externalReader?.origin !== origin.origin) return redirect(external, 302);
      const exact = publicReleasePath(slug, release.id);
      const versions = await collectionService.publicVersions(slug);
      const reader = references ? await identity.actor(cookie(request, sessionName)) : undefined;
      return view(release.title, await releaseReader(release, {
        title: release.title, exact, canonical: new URL(exact, origin).href, publishedAt: release.created_at.toISOString(),
        download: `${exact}/download`, xml: `${exact}/download.xml`, versions: versions.map(version => ({
          ...version, path: publicReleasePath(slug, version.id),
        })), selected: release.id, save: reader ? { slug, release: release.id } : undefined,
      }, undefined, { slug, id: release.id }), reader);
    },

    workspace: async ({ request, params, actor }) => {
      const [groups, collections] = await Promise.all([groupService.groups(actor!), collectionService.collections(actor!)]);
      const [recent, tasks] = await Promise.all([
        drafts?.recentOwned(actor!, groups.filter(group => group.role !== 'reader').map(group => group.id)), editorial?.tasks(actor!),
      ]);
      return view('Workspace', html`${knowledgeSearchForm('/work/search', { combinedHome: true })}
        ${editorialTasks(tasks ?? [])}
        ${recent?.length ? html`<section class="panel"><h2>Continue writing</h2><ul class="record-list">${recent.map(draft =>
          html`<li><a href="/work/drafts/${draft.id}">${draft.title}</a><span class="secondary">${groups.find(group => group.id === draft.group_id)?.name}</span></li>`)}</ul></section>` : ''}
        <div class="cols workspace-overview">
        <section class="panel" id="working-groups"><h2>Working groups</h2>
        ${groups.length ? html`<ul class="record-list">${groups.map(group => html`<li>
          <a href="/work/groups/${group.id}">${group.name}</a><span class="role-label">${group.role}</span>
        </li>`)}</ul>` : html`<p class="secondary">Your working groups will appear here.</p>`}
        ${actor!.administrator ? html`<form method="post" action="/work/groups" class="form-strip">
          <label>Group name<input name="name" required></label><button type="submit">Create group</button></form>` : ''}
        </section><section class="panel" id="collections"><h2>Collections</h2>
        ${collections.length ? html`<ul class="record-list">${collections.map(collection =>
          html`<li><a href="/work/collections/${collection.id}">${collection.title}</a></li>`)}</ul>`
          : html`<p class="secondary">Create a collection from a working group.</p>`}</section>
        </div>`, actor);
    },
    createPublishingGroup: async ({ request, params, actor }) => {
      await groupService.createGroup(actor!, field(await readForm(request), 'name'));
      return redirect('/work', 303);
    },
    setPublishingGroupMember: async ({ request, params, actor }) => {
      const group = params.group!;
      const form = await readForm(request);
      await groupService.setMember(actor!, group, field(form, 'email'), field(form, 'role'));
      const destination = field(form, 'return') === 'people' ? agentPeoplePath(group) : `/work/groups/${group}`;
      return redirect(destination, 303);
    },
    changePublishingAgentAccess: async ({ request, params, actor }) => {
      try {
        return await requireAdapter(people, 'agentAccess').submit(request, params.group!);
      } catch (error) {
        if (!(error instanceof PublishingError)) throw error;
        return view('Agent access', html`<p role="alert">${error.message}</p>
          <a href="${agentPeoplePath(params.group!)}">Back to People</a>`, actor, error.status);
      }
    },
    publishingGroup: async ({ request, params, actor }) => {
      const groupId = params.group!;
      const group = (await groupService.groups(actor!)).find(item => item.id === groupId);
      if (!group) throw new PublishingError(404, 'Record unavailable.');
      const groupPath = `/work/groups/${group.id}`;
      const query = new URL(request.url).searchParams;
      if (query.get('tab') === 'people') {
        return view(group.name, html`
          ${query.has('request') ? '' : actor!.administrator ? html`<form method="post" action="${groupPath}/members" class="panel form">
            <h2>Group access</h2><p><a href="${groupPath}/invitations">Manage invitations</a></p>
            <ul class="record-list">${(await groupService.roster(actor!, group.id)).map(member => html`<li>${member.email} · ${member.role}</li>`)}</ul>
            <input type="hidden" name="return" value="people"><label>Verified email<input name="email" type="email" required></label>
            <label>Role<select name="role"><option>reader</option><option>editor</option><option>publisher</option><option>remove</option></select></label>
            <button type="submit">Save group access</button></form>`
            : html`<section class="panel"><h2>Your group access</h2><p class="role-label">${group.role}</p></section>`}
          ${people && await people.panel(request, group.id)}`, actor);
      }
      const editions = await bookService.groupEditions(actor!, groupId);
      const books = editions.filter(edition => !editions.some(other => other.book_id === edition.book_id && other.number > edition.number));
      const privateDrafts = drafts && group.role !== 'reader' ? await drafts.listOwned(actor!, groupId) : [];
      return view(group.name, html`<section class="panel"><h2>Books</h2>
        ${drafts && group.role !== 'reader' ? html`<form method="post" action="/work/drafts">
          <input type="hidden" name="group" value="${groupId}"><button>New book</button></form>` : ''}
        <p><a href="/work/transfers?group=${groupId}">Import and export</a>${knowledgePage
        ? html` · <a href="${knowledgePath(groupId)}">Knowledge marketplace</a>` : ''}</p>
        ${books.length ? html`<ul class="record-list">${books.map(book =>
          html`<li><a href="/work/books/${book.book_id}">${book.title}</a><span class="secondary">Edition ${book.number}</span></li>`)}</ul>`
        : html`<p class="secondary">This group has no books yet.</p>`}
        ${privateDrafts.length ? html`<h3>Your drafts</h3><ul class="record-list">${privateDrafts.map(draft => html`
          <li><a href="/work/drafts/${draft.id}">${draft.title}</a><span class="secondary">${draft.saved ? 'Edition saved' : 'Draft'}</span></li>`)}</ul>` : ''}
        </section>
        ${group.role !== 'reader' ? html`<div class="cols group-tools">${drafts ? '' : editor(group.id, editions)}
          <div class="group-side"><form method="post" action="/work/collections" class="panel form"><h2>New collection</h2>
          <input type="hidden" name="group" value="${group.id}"><label>Title<input name="title" required></label>
          <label>Public slug<input name="slug" required></label><button type="submit">Create collection</button></form>
          </div></div>` : ''}`, actor);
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
      const reviews = await editorial?.status(editions.map(edition => edition.id));
      const discussion = editorial && await editorial.hasDiscussion(actor!, { book: selected.book_id, edition: selected.id }, group);
      return view(selected.title, html`
        ${reviews ? html`<div class="editorial-summary" aria-label="Editorial status">
          <span class="role-label">${editorialStatus(reviews.get(selected.id))}</span>
          ${discussion ? html`<a href="${editorialPath(selected.book_id, selected.id)}">Editorial review</a>` : ''}
        </div>` : ''}
        ${editable && drafts && !baseline ? html`<form method="post" action="/work/drafts" class="book-revise-action">
          <input type="hidden" name="group" value="${group}"><input type="hidden" name="book" value="${selected.book_id}">
          <input type="hidden" name="base" value="${selected.id}"><button class="secondary-action">Revise edition</button>
        </form>` : ''}
        <nav class="panel edition-nav" aria-label="Editions"><h2>Editions</h2><ul class="record-list">${editions.map(edition =>
        html`<li><a href="?edition=${edition.id}" aria-current="${selected.id === edition.id ? 'page' : 'false'}">Edition ${edition.number}</a> <span class="secondary">· ${edition.id === current?.id ? 'Latest saved' : 'Earlier edition'}</span>
        ${reviews?.has(edition.id) ? html`<span class="secondary"> · ${editorialStatus(reviews.get(edition.id))}</span>` : ''}
        ${selected.id !== edition.id ? html` · <a href="?edition=${selected.id}&amp;compare=${edition.id}">Compare</a>` : ''}</li>`)}</ul></nav>
        ${baseline ? html`<section class="panel comparison" aria-label="Edition comparison"><h2>Changes from edition ${baseline.number} to ${selected.number}</h2>
        ${changes.length ? changes.map(change => html`<section class="panel"><h3>${change.label}</h3><p class="secondary">${change.kind}</p>
          ${change.kind === 'Moved' ? html`<pre>${change.after}</pre>` : html`<div class="cols">
          ${change.kind !== 'Added' ? html`<div><h4>Edition ${baseline.number}</h4><pre>${change.before}</pre></div>` : ''}
          ${change.kind !== 'Removed' ? html`<div><h4>Edition ${selected.number}</h4><pre>${change.after}</pre></div>` : ''}
          </div>`}</section>`) : html`<p>No changes to the document text.</p>`}</section>`
        : await releaseReader({ manifest: [selected] }, undefined, { canonical: new URL(workspaceEditionPath(selected.book_id, selected.id), origin).href, save: Boolean(references) }, { group })}
        ${!drafts && editable && current && selected.id === current.id ? editor(group, await bookService.groupEditions(actor!, group), current) : ''}`, actor);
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
      const importedOrder = canPublish ? await requireAdapter(transfers, 'transfers').collectionOrder(actor!, collection.group_id, collection.id) : [];
      return view(collection.title, html`${canPublish ? html`<form method="post" action="/work/collections/${collection.id}/preview" class="panel form">
        <h2>Order editions for this release</h2><p class="secondary">Set positions starting at 1. Leave unselected editions blank.</p><div class="order-table">
        ${(await bookService.groupEditions(actor!, collection.group_id)).map(edition =>
          html`<label>${edition.title} · Edition ${edition.number}
          <input name="position-${edition.id}" type="number" min="1" max="100" placeholder="Position" value="${importedOrder.indexOf(edition.id) + 1 || ''}"></label>`)}
        </div><button type="submit">Preview release</button></form>` : ''}
        <section class="panel"><h2>Release history</h2><ul class="release-list">${history.map(release => html`<li>${release.withdrawn_at
          ? html`Withdrawn · ${release.id}` : html`<a href="/read/${collection.slug}/${release.id}">Exact release ${release.id}</a>
          ${canPublish ? html`<form method="post" action="/work/collections/${collection.id}/withdraw">
            <input type="hidden" name="release" value="${release.id}"><button class="withdraw-action">Withdraw</button></form>` : ''}`}</li>`)}</ul></section>`, actor);
    },
    previewPublishingCollection: async ({ request, params, actor }) => {
      const id = params.id!;
      const selected = pins(await readForm(request));
      const release = await collectionService.stageRelease(actor!, id, selected);
      const statuses = await editorial?.status(release.manifest.map(edition => edition.id));
      return view(`Preview · ${release.entry.title}`, html`
        ${statuses ? html`<section class="panel" aria-label="Editorial status"><h2>Editorial status</h2>
          <ul class="record-list">${release.manifest.map(edition => html`<li>
            <a href="${editorialPath(edition.book_id, edition.id)}">${edition.title} · Edition ${edition.number}</a>
            <span class="secondary">${editorialStatus(statuses.get(edition.id))}</span>
          </li>`)}</ul></section>` : ''}
        ${await releaseReader(release, undefined, undefined, { group: release.entry.group_id })}<form method="post" action="/work/collections/${id}/publish">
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
    ...managedAccount?.handlers,
    ...manageBrand?.handlers,
    ...notice?.handlers,
    'publishing-theme': () => new Response(css, { headers: { 'Content-Type': 'text/css; charset=utf-8' } }),
    ...Object.fromEntries(fonts.map(({ name, bytes }) => ['publishing-font-' + name,
      () => new Response(bytes, { headers: { 'Content-Type': 'font/woff2' } })])),
    ...(signIn?.completeIdentity && {
      'publishing-identity-callback': (request: Request) => signIn.completeIdentity!(browserAction(request)),
    }),
    ...(signIn && browserSignInHandlers({
      signIn: 'publishing-sign-in', callback: 'publishing-auth-callback', signOut: 'publishing-sign-out',
    }, signIn)),
  };

  function secure(handle: NativeHandler): NativeHandler {
    return async (request, params) => {
      let response: Response | undefined;
      try {
        response = request.method === 'POST' && request.headers.get('Origin') !== origin.origin
          ? new Response('Invalid request origin.', { status: 403 })
          : await handle(request, params);
      } catch (error) {
        if (error instanceof PublishingError || error instanceof KnowledgeFileError) {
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
    async accountPage(request: Request) {
      const account = await requireAdapter(managedAccount, 'accounts').page(request);
      const actor = await identity.actor(cookie(request, sessionName));
      if (!account || !actor) return null;
      const preferences = requireAdapter(notice, 'notices');
      return { ...account, noticePreferences: await preferences.preferences(actor), noticeOptions: preferences.options };
    },
    brandPage: (request: Request) => requireAdapter(manageBrand, 'branding').page(request),
    async homepageSettings(request: Request) {
      const actor = await identity.actor(cookie(request, sessionName));
      return actor?.administrator ? homepage?.settings(actor) : undefined;
    },
    async transferPreview(request: Request, id: string) {
      const actor = await identity.actor(cookie(request, sessionName));
      return actor ? requireAdapter(transfers, 'transfers').preview(actor, id) : null;
    },
    operations: Object.fromEntries(Object.entries(operations).map(([id, handle]) => [id, secure(async (request, params) => {
      const url = new URL(request.url);
      const path = url.pathname;
      const actor = path === '/work' || path.startsWith('/work/') ? await identity.actor(cookie(request, sessionName)) : undefined;
      if ((path === '/work' || path.startsWith('/work/')) && !actor) {
        const resume = publishingIdentityDestination(path + url.search);
        return redirect(resume === '/work' ? '/auth/sign-in' : '/auth/sign-in?' + new URLSearchParams({ continue: resume }), 303);
      }
      return handle({ request, params: { ...params }, actor });
    })])),
    native: Object.fromEntries(Object.entries(assetsAndIdentity).map(([id, handle]) => [id, secure(handle)])),
  };
}
