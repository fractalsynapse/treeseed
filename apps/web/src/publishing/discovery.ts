import { html } from 'hono/html';
import type { EditionVersions, PublishingDiscoveryHit } from '../../../../packages/knowledge/src/publishing-search.ts';

export function knowledgeSearchForm(action: string, options: {
  query?: string; combinedHome?: boolean; scope?: string; versions?: EditionVersions; group?: string;
  groups?: readonly { id: string; name: string }[];
} = {}) {
  const filters = options.scope !== undefined;
  return html`<form class="knowledge-search" role="search" aria-label="Knowledge search" action="${action}">
    <div class="knowledge-search-row">
      <label for="knowledge-query">Search knowledge</label>
      <input id="knowledge-query" type="search" name="q" maxlength="160" value="${options.query ?? ''}"
        placeholder="Search books and collections">
      <button type="submit">Search</button>
    </div>
    ${options.combinedHome ? html`<input type="hidden" name="scope" value="all">` : ''}
    ${filters ? html`<div class="knowledge-filters">
      <label>Where to look<select name="scope">
        <option value="all" ${options.scope === 'all' ? 'selected' : ''}>Workspace and public books</option>
        <option value="workspace" ${options.scope === 'workspace' ? 'selected' : ''}>Workspace books</option>
        <option value="public" ${options.scope === 'public' ? 'selected' : ''}>Public books</option>
      </select></label>
      <label>Workspace editions<select name="versions">
        <option value="all">All editions</option>
        <option value="latest" ${options.versions === 'latest' ? 'selected' : ''}>Latest saved</option>
        <option value="earlier" ${options.versions === 'earlier' ? 'selected' : ''}>Earlier editions</option>
      </select></label>
      ${options.groups?.length ? html`<label>Working group<select name="group"><option value="">All working groups</option>
        ${options.groups.map(group => html`<option value="${group.id}" ${group.id === options.group ? 'selected' : ''}>${group.name}</option>`)}
      </select></label>` : ''}
    </div>` : ''}
  </form>`;
}

const versionLabels = { published: 'Published', latest: 'Latest saved', earlier: 'Earlier', granted: 'Granted' };

function resultPassage(item: PublishingDiscoveryHit) {
  if (!item.sectionTitle) return '';
  const heading = item.sectionTitle + ' ';
  const excerpt = item.excerpt?.startsWith(heading) ? item.excerpt.slice(heading.length) : item.excerpt;
  return html`<p><strong>${item.sectionTitle}</strong>${excerpt ? html` · ${excerpt}` : ''}</p>`;
}

export function discoveryResults(items: readonly PublishingDiscoveryHit[], publicHome = false) {
  if (!items.length) return html`<p>No matching editions.</p>`;
  return html`<ul class="${publicHome ? 'discovery-public-results' : 'record-list'} discovery-results">
    ${items.map(item => html`<li>
      ${publicHome ? html`<h2><a href="${item.url}">${item.title}</a></h2>` : html`<a href="${item.url}">${item.title}</a>`}
      <span class="secondary">${item.number ? `Edition ${item.number} · ` : ''}${versionLabels[item.status]}
        ${item.group || item.collection ? ' · ' + (item.group || item.collection) : ''}</span>
      ${resultPassage(item)}
    </li>`)}
  </ul>`;
}
