import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { backfillEditionContent } from '../src/treedx-edition-backfill.ts';
import { TreeDxClient, type TreeDxRequest, type Transport } from '@fractalsynapse/treedx';
import { treeDxArtifacts } from '../src/treedx-artifacts.ts';
import { treeDxContentStorage } from '../src/treedx-content-storage.ts';

const commitSha = 'a'.repeat(40);
const original = Buffer.from('# Book\r\n🌱\0\n');
const files = [{ path: 'editions/one.md', bytes: original }, { path: 'export.xml', bytes: Buffer.from('<xml/>') }];

function testStorage({ failCommit = false } = {}) {
  const blobs = new Map<string, Uint8Array>();
  let workspaceBranch = '';
  let committedBranch = '';
  let workspaces = 0;
  const calls: TreeDxRequest[] = [];
  function respond(request: TreeDxRequest) {
    const body = request.body as Record<string, unknown>;
    if (request.path.endsWith('/refs')) {
      return { refs: committedBranch ? [{ name: committedBranch, target: commitSha }] : [] };
    }
    if (request.path.endsWith('/workspaces')) {
      workspaces++;
      workspaceBranch = String(body.branchName);
      return { workspaceId: 'ws_test', branchName: workspaceBranch };
    }
    if (request.path.endsWith('/upload')) {
      blobs.set(String(request.query?.path), request.binaryBody as Uint8Array);
      return {};
    }
    if (request.path.endsWith('/commit')) {
      committedBranch = workspaceBranch;
      if (failCommit) throw new Error('Commit response lost.');
      return { commitSha, branchName: committedBranch };
    }
    if (request.path.endsWith('/blobs/read')) {
      assert.equal(body.ref, 'refs/treedx/commits/' + commitSha);
      const path = String(body.path);
      const bytes = Buffer.from(blobs.get(path)!);
      return { blob: { contentBase64: bytes.toString('base64'), byteLength: bytes.length, encoding: 'base64', path } };
    }
    assert.ok(request.path.endsWith('/close'));
    return {};
  }
  const transport: Transport = {
    async request<T>(request: TreeDxRequest) {
      calls.push(request);
      return { status: 200, headers: {}, data: respond(request) as T };
    },
  };
  const store = treeDxContentStorage(new TreeDxClient({ baseUrl: 'http://localhost', transport }));
  return { blobs, calls, store, workspaces: () => workspaces };
}

test('staging pins exact verified bytes and a replay cannot change the content', async () => {
  const { calls, store, workspaces } = testStorage();
  const pointers = await store.stage('repo_test', 'operation-1', files);
  assert.deepEqual(await store.read(pointers[0]!), original);
  assert.deepEqual(await store.stage('repo_test', 'operation-1', [...files].reverse()), pointers);
  await assert.rejects(store.stage('repo_test', 'operation-1', files.slice(0, 1)), { status: 409 });
  assert.equal(workspaces(), 1);
  assert.equal(calls.filter(call => call.path.endsWith('/commit')).length, 1);
});

test('a lost commit response reconciles the exact committed files and still closes the workspace', async () => {
  const { calls, store } = testStorage({ failCommit: true });
  const pointers = await store.stage('repo_test', 'operation-2', files);
  assert.equal(pointers[0]!.commitSha, commitSha);
  assert.ok(calls.at(-1)?.path.endsWith('/close'));
});

test('exact reads reject the wrong content and staging rejects invalid paths before an API call', async () => {
  const { blobs, calls, store } = testStorage();
  const pointers = await store.stage('repo_test', 'operation-3', files);
  blobs.set('editions/one.md', Buffer.from('bad data'));
  await assert.rejects(store.read(pointers[0]!), { status: 503 });
  const issued = calls.length;
  await assert.rejects(store.stage('repo_test', 'operation-4', [{ path: '../escape', bytes: original }]), { status: 400 });
  await assert.rejects(store.stage('repo_test', 'operation-4', [files[0]!, files[0]!]), { status: 400 });
  assert.equal(calls.length, issued);
});

test('a retained export fails before opening its stream if TreeDX cannot read the pinned commit', async () => {
  const { blobs, store } = testStorage();
  const locators = await store.stage('repo_test', 'export', [files[0]!]);
  const db = { query: (async () => ({ command: 'SELECT', rowCount: 1, oid: 0, fields: [],
    rows: [{ locators, bytes: original.length, checksum: locators[0]!.sha256 }],
  })) as Pool['query'] } as Pool;
  const artifacts = treeDxArtifacts(db, store, 'repo_test', 'md');
  const saved = await artifacts.download('export');
  assert.deepEqual(Buffer.from(await new Response(saved.stream).arrayBuffer()), original);
  blobs.delete(locators[0]!.path);
  await assert.rejects(artifacts.download('export'), { status: 503 });
});

test('edition backfill scopes a resumable page and verification cannot create content', async () => {
  const { store, workspaces } = testStorage();
  const first = { id: 'a', document_id: 'b', content: '{"bodyMarkdown":"Text"}', markdown: 'Text' };
  const db = { query: (async (sql: string, values?: unknown[]) => {
    if (sql.includes('installation_workspace')) return { rows: [{ id: 'workspace_1' }] };
    assert.match(sql, /d.team_id IS NOT DISTINCT FROM/);
    assert.deepEqual(values, ['workspace_1', 'group_1', 'previous', 2]);
    return { rows: [first, { ...first, id: 'c' }] };
  }) as Pool['query'] };
  const options = { workspace: 'workspace_1', group: 'group_1', repository: 'repo_1', after: 'previous', limit: 1 } as const;
  assert.deepEqual(await backfillEditionContent(db, store, { ...options, mode: 'verify' }), {
    checked: 1, missing: ['a'], nextAfter: 'a',
  });
  assert.equal(workspaces(), 0);
  const expected = { checked: 1, missing: [], nextAfter: 'a' };
  assert.deepEqual(await backfillEditionContent(db, store, { ...options, mode: 'stage' }), expected);
  assert.deepEqual(await backfillEditionContent(db, store, { ...options, mode: 'verify' }), expected);
  assert.deepEqual(await backfillEditionContent(db, store, { ...options, mode: 'stage' }), expected);
  assert.equal(workspaces(), 1);
});
