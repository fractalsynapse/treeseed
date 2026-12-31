import { html, raw } from 'hono/html';
import type { Context } from 'cordis';
import { editorialPath, editorialStatus, editorialTaskLabel, type EditorialFinding }
  from '../../../../packages/knowledge/src/editorial-contract.ts';
import { sectionAnchor, sectionPrefix, workspaceEditionPath } from '../../../../packages/knowledge/src/publishing-references.ts';
import { renderBookMarkdown } from '../../../../packages/knowledge/src/reader.ts';
import type {} from '../../../../packages/knowledge/src/publishing-editorial.ts';
import type {} from '../../../../packages/knowledge/src/publishing-evidence.ts';
import { field, readForm, redirect, type BrowserOperation, type BrowserView } from './browser-input.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';

type Editorial = Context['publishingEditorial'];
type ReviewPage = Awaited<ReturnType<Editorial['page']>>;
export type ReviewTask = Awaited<ReturnType<Editorial['tasks']>>[number];

export function editorialTasks(tasks: ReviewTask[]) {
  return tasks.length ? html`<section class="panel editorial-tasks" aria-label="Review tasks">
    <h2>Review tasks</h2><ul class="record-list">${tasks.map(task => html`<li>
      <a href="${editorialPath(task.book, task.edition)}">${task.title} · Edition ${task.number}</a>
      <span class="secondary">${editorialTaskLabel(task.kind)}</span>
    </li>`)}</ul>
  </section>` : '';
}

function findingList(findings: EditorialFinding[]) {
  return findings.length ? html`<ul class="editorial-findings">${findings.map(finding => html`<li>
    <strong>${finding.author}${finding.kind === 'agent' ? ' · AI agent' : ''}</strong>
    ${finding.quote ? html`<blockquote>${finding.quote}</blockquote>` : ''}
    <p>${finding.text}</p>
  </li>`)}</ul>` : '';
}

export async function editorialPage(page: ReviewPage, evidence: Context['publishingEvidence'] | undefined,
  requestedSection: string | null, feedback?: { message: string; text: string; quote: string }) {
  const { exact, edition, baseline, row, latest, items, previous, reviewer } = page;
  const path = (section?: string) => editorialPath(exact.book, exact.edition, section);
  const exactReader = workspaceEditionPath(exact.book, exact.edition);
  const content = renderBookMarkdown(edition.markdown);
  if (requestedSection && !content.sections.has(requestedSection)) throw new PublishingError(404, 'Section unavailable.');
  const firstWithText = content.passages.find(section => section.id === content.initialId || section.text.includes('\n'));
  const section = requestedSection ?? firstWithText?.id ?? content.passages[0]?.id ?? content.initialId;
  const selected = content.passages.find(item => item.id === section);
  const sectionLink = exactReader + '#' + sectionAnchor(edition.id, section);
  const compare = baseline ? exactReader + '&compare=' + encodeURIComponent(baseline.id) : undefined;
  const visible = items.filter(item => item.section === section);
  const availableEvidence = await evidence?.projection(exact.group, edition.markdown);
  const rendered = renderBookMarkdown(edition.markdown, sectionPrefix(edition.id), { selectedSection: section, evidence: availableEvidence });
  const revision = html`<input type="hidden" name="revision" value="${row?.revision ?? 0}">`;
  const preferredReviewer = row?.reviewer_id ?? previous?.reviewer;
  const assignment = page.people.length ? html`<form class="panel form editorial-form" method="post" action="${path(selected?.id)}">
    <h2>${row ? 'Change reviewer' : 'Send for review'}</h2>
    ${revision}
    <label for="editorial-reviewer">Reviewer</label>
    <select id="editorial-reviewer" name="reviewer" required>
      <option value="">Choose a reviewer</option>
      ${page.people.map(member => html`<option value="${member.id}" ${preferredReviewer === member.id ? 'selected' : ''}>${member.name}</option>`)}
    </select>
    <button type="submit" name="action" value="assign">${row ? 'Change reviewer' : 'Send for review'}</button>
  </form>` : (!row && page.editor ? html`<p>Add a member to ${page.group.name} to assign a reviewer.</p>` : '');
  const findingForm = page.assigned && row?.status === 'pending' ? html`
    <form class="form editorial-form" method="post" action="${path(selected?.id)}">
      ${revision}
      ${selected ? html`<input type="hidden" name="section" value="${section}">
      <label>Quote from this section <span class="secondary">(optional)</span>
        <input name="quote" maxlength="1600" value="${feedback?.quote ?? ''}">
      </label>` : ''}
      <label>Finding or decision note<textarea name="text" rows="3" maxlength="4000">${feedback?.text ?? ''}</textarea></label>
      <div class="editorial-actions">
        ${selected ? html`<button type="submit" name="action" value="finding" class="quiet-action">Add finding</button>` : ''}
        <button type="submit" name="action" value="request">Request revision</button>
        <button type="submit" name="action" value="approve" class="secondary-action">Approve edition ${edition.number}</button>
      </div>
    </form>` : '';
  const canRevise = row?.status === 'changes-requested' && page.editor;
  const revised = latest && latest.id !== edition.id ? latest : undefined;

  return html`
    ${feedback ? html`<p class="panel" role="alert">${feedback.message}</p>` : ''}
    <div class="editorial-summary">
      <span class="role-label">Edition ${edition.number}</span>
      <span class="role-label">${editorialStatus(row?.status)}</span>
      ${reviewer ? html`<span>Reviewer · ${reviewer}</span>` : ''}
      ${compare ? html`<a href="${compare}">Compare with edition ${baseline?.number}</a>` : ''}
      ${row && page.editor && row.status === 'pending' && page.people.length ? html`<a href="#change-reviewer">Change reviewer</a>` : ''}
    </div>
    ${row?.status === 'approved' || row?.status === 'changes-requested' ? html`<section class="panel editorial-outcome" aria-label="Review decision">
      <h2>${row.status === 'approved' ? 'Edition ' + edition.number + ' approved' : 'Revision requested'}</h2>
      ${row.note ? html`<p>${row.note}</p>` : ''}
      ${canRevise && revised ? html`<a class="secondary-action" href="${editorialPath(exact.book, revised.id)}">Review edition ${revised.number}</a>`
        : canRevise ? html`<form method="post" action="/work/drafts">
          <input type="hidden" name="group" value="${exact.group}"><input type="hidden" name="book" value="${exact.book}">
          <input type="hidden" name="base" value="${exact.edition}"><button type="submit">Revise edition</button>
        </form>` : ''}
    </section>` : ''}
    ${previous && baseline && previous.status === 'changes-requested' ? html`<section class="panel editorial-outcome" aria-label="Previous review">
      <h2>Revision requested on edition ${baseline.number}</h2><p>${previous.note}</p>
      <a href="${editorialPath(exact.book, baseline.id)}">Open earlier review and findings</a>
    </section>` : ''}
    ${!row ? assignment : ''}
    <div class="editorial-layout">
      ${content.passages.length ? html`<nav class="panel editorial-contents" aria-label="Review contents">
        <h2>Contents</h2>
        <ul>${content.passages.map(part => html`<li>
          <a href="${path(part.id)}" aria-current="${part.id === section ? 'page' : 'false'}">${part.title}</a>
          ${items.some(item => item.section === part.id) ? html`<span class="editorial-count">${items.filter(item => item.section === part.id).length}</span>` : ''}
        </li>`)}</ul>
      </nav>` : ''}
      <div class="panel editorial-section">
        <p class="editorial-reader-link"><a href="${selected ? sectionLink : exactReader}">Open in book reader</a></p>
        <article class="prose">${raw(rendered.selectedHtml ?? rendered.html)}</article>
        ${row ? html`<section class="editorial-discussion" aria-label="Section findings">
          <h2>Section findings</h2>
          ${visible.length ? findingList(visible) : html`<p class="secondary">No findings in this section.</p>`}
          ${findingForm}
        </section>` : ''}
      </div>
    </div>
    ${row && assignment ? html`<div id="change-reviewer">${assignment}</div>` : ''}
    ${page.agents.length ? html`<section class="panel editorial-agents">
      <h2>Agent evidence checks</h2>
      <p class="secondary">Give one of your agents 24 hours to read this review and add findings.</p>
      <ul class="record-list">${page.agents.map(agent => html`<li><span>${agent.name}</span>
        <form method="post" action="${path(selected?.id)}">
          ${revision}<input type="hidden" name="agent" value="${agent.subject}">
          <button type="submit" class="quiet-action" name="action" value="${agent.granted ? 'revoke' : 'grant'}"
            aria-label="${agent.granted ? 'Revoke review access for ' : 'Grant review access to '}${agent.name}">
            ${agent.granted ? 'Revoke access' : 'Grant access'}
          </button>
        </form>
      </li>`)}</ul>
    </section>` : ''}`;
}

export function editorialBrowserOperations(view: BrowserView, editorial: Editorial | undefined,
  evidence: Context['publishingEvidence'] | undefined): Record<string, BrowserOperation> {
  if (!editorial) return {};
  return {
    publishingEditorialReview: async ({ request, params, actor }) => {
      const url = new URL(request.url);
      const book = params.book!;
      const edition = url.searchParams.get('edition') ?? '';
      const review = await editorial.page(actor!, { book, edition });
      return view('Review ' + review.edition.title, await editorialPage(review, evidence, url.searchParams.get('section')), actor, 200,
        { bookPath: workspaceEditionPath(book, edition), reviewPath: editorialPath(book, edition) });
    },
    changePublishingEditorialReview: async ({ request, params, actor }) => {
      const values = new URL(request.url).searchParams;
      const book = params.book!;
      const edition = values.get('edition') ?? '';
      const section = values.get('section');
      if (Number(request.headers.get('Content-Length')) > 65_536) throw new PublishingError(422, 'The review note is too long.');
      const form = await readForm(request);
      const service = editorial;
      const input = { action: field(form, 'action'), revision: Number(field(form, 'revision') || 'NaN'),
        reviewer: field(form, 'reviewer'), agent: field(form, 'agent'), section: field(form, 'section'),
        quote: field(form, 'quote'), text: field(form, 'text') };
      try {
        await service.change(actor!, { book, edition }, input);
      } catch (error) {
        if (!(error instanceof PublishingError) || ![409, 422].includes(error.status)) throw error;
        const review = await service.page(actor!, { book, edition });
        return view('Review ' + review.edition.title, await editorialPage(review, evidence, section, { ...input, message: error.message }),
          actor, error.status, { bookPath: workspaceEditionPath(book, edition), reviewPath: editorialPath(book, edition) });
      }
      return redirect(editorialPath(book, edition, section ?? undefined), 303);
    },
  };
}
