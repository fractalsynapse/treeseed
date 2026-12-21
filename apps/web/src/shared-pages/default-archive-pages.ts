import type { Context } from 'cordis';
import { browserSessionTokens } from '../../../../packages/access/src/session-tokens.ts';
import type { SharedPageContext } from './context.ts';
import { hasCapability, type SharedPageClient } from './default-page-client.ts';
import { xmlCounts } from './default-public-pages.ts';

type Pages = Pick<SharedPageContext, 'xmlExports' | 'backups'>;
type ExportForm = NonNullable<Awaited<ReturnType<Pages['xmlExports']['form']>>>;

export function defaultArchivePages(ctx: Context, client: SharedPageClient): Pages {
  const { path, endpoint, request, read } = client;
  const session = ctx.get('installedIdentityPolicy')?.session;
  const tokens = session && browserSessionTokens(session.cookieName, session.csrfScope);
  const csrf = (input: Request) => {
    const id = tokens?.fromCookie(input.headers.get('cookie'));
    return id ? tokens?.csrf(id) : undefined;
  };
  const knowledge = path('knowledge', '/work/books');
  const xml = path('knowledge-xml', '/work/transfers');
  return {
    xmlExports: {
      path: xml, library: knowledge, templateLabel: 'XML template', downloadPrefix: 'treeseed', countLabels: xmlCounts,
      currentCountLabels: { document: 'Documents', relationship: 'Relationships' }, allowed: hasCapability('knowledge:export'),
      series: (input, seriesId) => request(input, 'getKnowledgeXmlSeries', { seriesId }),
      snapshot: (input, snapshotId) => request(input, 'getKnowledgeXmlSnapshot', { snapshotId }),
      history: (input, seriesId, query) => request(input, 'listKnowledgeXmlSnapshots', { seriesId }, query),
      list: (input, query) => request(input, 'listKnowledgeXmlSeries', undefined, query),
      async form(input) {
        const action = endpoint('createCurrentKnowledgeXml');
        const listPath = endpoint('listDocuments');
        const proof = csrf(input);
        if (!action || !listPath || !proof) return;
        const initial = await read<ExportForm['initial']>(input, 'listDocuments');
        if (initial) return { initial, action, listPath, csrf: proof, xmlPreviewPath: xml };
      },
    },
    backups: {
      path: path('knowledge-xml-admin', '/work/transfers'), administration: path('administration', '/work/administration'),
      library: knowledge, currentExport: xml, startEndpoint: endpoint('startKnowledgeXmlBackup') ?? '', adminLabel: 'a workspace administrator',
      countLabels: xmlCounts, downloadPrefix: 'treeseed', isTemplateView: () => false, csrf,
      mayRead: hasCapability('workspace:admin'), mayCreate: hasCapability('workspace:admin'),
      async latest(input) {
        type Series = NonNullable<Awaited<ReturnType<Pages['backups']['latest']>>>;
        const result = await read<{ items: Series[] }>(input, 'listKnowledgeXmlSeries', undefined,
          new URLSearchParams({ profile: 'historical_knowledge' }));
        return result?.items[0];
      },
      job: (input, backupId) => read<NonNullable<Awaited<ReturnType<Pages['backups']['job']>>>>(input, 'getKnowledgeXmlBackup', { backupId }),
    },
  };
}
