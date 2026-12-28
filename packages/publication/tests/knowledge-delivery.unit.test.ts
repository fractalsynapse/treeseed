import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectionReleaseXml, publishingCollections } from '../src/collections.ts';
import { releaseService } from '../src/release-service.ts';
import { knowledgeDeployment } from '../src/knowledge-exchange/deployment.ts';
import { platfolioKnowledgeGateway } from '../src/knowledge-exchange/gateway.ts';

test('hosted Knowledge accepts read-only catalog access and rejects partial publisher pairing', () => {
  const binding = {
    TREESEED_DEPLOY_PROFILE: 'hosted',
    TREESEED_ORIGIN: 'https://tree.example.test',
    TREESEED_TREEDX_REPOSITORY: 'repo_test',
  };
  assert.equal(knowledgeDeployment(binding), undefined);
  const origin = 'https://preview.example.test';
  assert.deepEqual(knowledgeDeployment({ ...binding, TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN: origin }), { origin, stagingKey: undefined });
  assert.deepEqual(knowledgeDeployment({ ...binding, TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN: origin,
    TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY: 'fixture' }), { origin, stagingKey: 'fixture' });
  assert.throws(() => knowledgeDeployment({ ...binding, TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY: 'fixture' }), /marketplace origin/);
  assert.throws(() => knowledgeDeployment({ ...binding, TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN: origin,
    TREESEED_PLATFOLIO_KNOWLEDGE_TEAM_ID: 'preview-team' }), /requires an origin, team/);
  assert.ok(knowledgeDeployment({
    ...binding,
    TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN: 'https://preview.example.test',
    TREESEED_PLATFOLIO_KNOWLEDGE_TEAM_ID: 'preview-team',
    TREESEED_PLATFOLIO_KNOWLEDGE_INSTALLATION_ID: 'tree-preview',
    TREESEED_PLATFOLIO_KNOWLEDGE_REUSE_TERMS: 'Test fixture',
    TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER_ACCESS_TOKEN: 'kp_' + 't'.repeat(43),
    TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY: 'fixture',
  })?.publisher);
});

test('a Vault connection provides an atomic Knowledge pairing and protects malformed input', () => {
  const config = { origin: 'https://preview.example.test', stagingKey: 'fixture-preview-key', teamId: 'preview-team',
    sourceInstallationId: 'tree-preview', reuseTerms: 'Test fixture', credential: 'kp_' + 't'.repeat(43) };
  const env = { TREESEED_DEPLOY_PROFILE: 'hosted', TREESEED_ORIGIN: 'https://tree.example.test',
    TREESEED_TREEDX_REPOSITORY: 'repo_test', TREESEED_PLATFOLIO_KNOWLEDGE_CONNECTION_SECRET: JSON.stringify(config) };
  const { origin, stagingKey, ...publisher } = config;
  assert.deepEqual(knowledgeDeployment(env), { origin, stagingKey, publisher: { ...publisher, outboundRepository: 'repo_test' } });
  const invalid = { ...env, TREESEED_PLATFOLIO_KNOWLEDGE_CONNECTION_SECRET: 'sensitive-invalid-input' };
  assert.throws(() => knowledgeDeployment(invalid), { message: 'The Knowledge connection secret is invalid.' });
  assert.throws(() => knowledgeDeployment({ ...env, TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN: origin }), /one Knowledge connection/);
});

test('Knowledge withdrawal sends credentials to the selected private or public route only', async () => {
  const calls: { path: string; method: string | undefined; redirect: RequestRedirect | undefined; headers: Headers }[] = [];
  const request: typeof fetch = async (url, init) => {
    assert.ok(url instanceof URL);
    assert.equal(url.origin, 'https://preview.example.test');
    calls.push({ path: url.pathname, method: init?.method, redirect: init?.redirect, headers: new Headers(init?.headers) });
    return new Response(null, { status: 204 });
  };
  for (const stagingKey of ['fixture', undefined]) {
    const gateway = platfolioKnowledgeGateway({ origin: 'https://preview.example.test', teamId: 'team-test',
      credential: 'fixture-publisher', stagingKey, fetch: request });
    await gateway.withdraw({ listingId: 'listing-test', releaseId: 'release-test' }, 'reviewed-withdrawal');
    const sent = calls.at(-1)!;
    assert.equal(sent.path, '/api/v2/' + (stagingKey ? 'staging/' : '') +
      'marketplace/catalogs/treeseed/teams/team-test/knowledge-releases/release-test/withdrawal');
    assert.equal(sent.method, 'PUT');
    assert.equal(sent.redirect, 'error');
    assert.equal(sent.headers.get('Authorization'), 'Bearer fixture-publisher');
    assert.equal(sent.headers.get('X-Platfolio-Staging-Catalog-Key'), stagingKey ?? null);
    assert.equal(sent.headers.get('Idempotency-Key'), 'reviewed-withdrawal');
  }
});

test('collection confirmation queues the same XML exported from the persisted release', async () => {
  const source = { id: '38cf869f-d792-40a6-aa63-ae684f40ca6f', slug: 'fixture', title: 'Fixture', group_id: 'group' };
  const now = new Date('2026-12-25T00:00:00Z');
  const releaseId = '4bfd1a21-84cd-4609-ba06-ecc8b8ad92dd';
  const edition = { id: 'edition', book_id: 'book', number: 1, title: 'Book', markdown: 'Body\r\n', related: null };
  // The stored JSONB representation can reorder fields in the embedded XML record.
  const storedEdition = { id: 'edition', title: 'Book', number: 1, book_id: 'book', related: null, markdown: 'Body\r\n' };
  const payload = { title: source.title, manifest: [storedEdition], markdown: 'Stored book' };
  const db = { async query() { return { rows: [source] }; }, release() {} };
  const review = { preview: { collectionId: source.id, pins: [edition.id], digest: 'digest', canPublish: true },
    expires_at: new Date(now.getTime() + 60_000), now };
  let persisted = false;
  let queued: string | undefined;
  type Parts = Parameters<typeof publishingCollections>;
  const collections = publishingCollections(
    { async connect() { return db; } } as unknown as Parts[0],
    {} as Parts[1],
    {
      ...releaseService,
      async lockReleases() {},
      async readReviewState() { return review; },
      async reviewRelease() { return { state: 'unpublished' }; },
      projectedReview(projection: unknown) { return { projection, digest: 'digest', blockers: [] }; },
      async saveRelease() { persisted = true; },
      async findRelease(transaction: unknown) {
        assert.equal(transaction, db);
        assert.equal(persisted, true);
        return { id: releaseId, slug: source.slug, payload, created_at: now, withdrawn_at: null };
      },
    } as unknown as Parts[2],
    { async requireRole() {} } as unknown as Parts[3],
    { async pinnedEditions() { return [edition]; } } as unknown as Parts[4],
    { async get() {
      return { kind: 'collection', id: releaseId, title: source.title, manifest: payload.manifest,
        bodyMarkdown: payload.markdown, publishedAt: now.toISOString() };
    } } as unknown as Parts[5],
    async (transaction, _source, release) => {
      assert.equal(transaction, db);
      queued = collectionReleaseXml(release).xml;
    },
  );
  await collections.publish({ id: 'publisher', email: 'publisher@example.test', administrator: true } as never, source.id, releaseId);
  const exported = await collections.exportPublicRelease(source.slug, releaseId);
  assert.notEqual(collectionReleaseXml({ ...exported.release, manifest: [edition] } as never).xml, exported.artifact.xml);
  assert.equal(queued, exported.artifact.xml);
});
