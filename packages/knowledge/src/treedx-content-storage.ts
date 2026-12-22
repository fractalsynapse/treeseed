import { createHash } from 'node:crypto';
import { TreeDxApiError, TreeDxClient } from '@treeseed/treedx';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';

export type ContentFile = { path: string; bytes: Uint8Array };
export type ContentPointer = { repositoryId: string; commitSha: string; path: string; sha256: string; byteLength: number };

const manifestPath = 'treeseed-content-manifest.json';
const gitCommit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const unavailable = () => new PublishingError(503, 'Publishing content storage is unavailable.');
const conflict = () => new PublishingError(409, 'The content operation already holds different bytes.');
const notFound = (error: unknown) => error instanceof TreeDxApiError && error.status === 404;
const record = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw unavailable();
  return input as Record<string, unknown>;
};

function filePath(path: string) {
  return path !== manifestPath && path.length <= 512 &&
    path.split('/').every(segment => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(segment));
}

function stagedFiles(files: readonly ContentFile[]) {
  const sorted = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (!sorted.length || new Set(sorted.map(file => file.path)).size !== sorted.length || sorted.some(file => !filePath(file.path))) {
    throw new PublishingError(400, 'Choose distinct repository-relative content paths.');
  }
  return sorted.map(file => {
    const bytes = Buffer.from(file.bytes);
    return { path: file.path, bytes, sha256: digest(bytes), byteLength: bytes.byteLength };
  });
}

export function treeDxContentStorage(client: TreeDxClient) {
  async function readBlob(repositoryId: string, commitSha: string, path: string) {
    if (!gitCommit.test(commitSha)) throw unavailable();
    const response = record(await client.blobs.read(repositoryId, {
      ref: 'refs/treedx/commits/' + commitSha, path, encoding: 'base64',
    }));
    const { contentBase64, byteLength, encoding, path: foundPath } = record(response.blob);
    if (typeof contentBase64 !== 'string' || encoding !== 'base64' || foundPath !== path) throw unavailable();
    const bytes = Buffer.from(contentBase64, 'base64');
    if (bytes.byteLength !== byteLength || bytes.toString('base64') !== contentBase64) throw unavailable();
    return bytes;
  }

  async function read(pointer: ContentPointer) {
    try {
      const bytes = await readBlob(pointer.repositoryId, pointer.commitSha, pointer.path);
      if (bytes.byteLength !== pointer.byteLength || digest(bytes) !== pointer.sha256) throw unavailable();
      return bytes;
    } catch {
      throw unavailable();
    }
  }

  function prepare(repositoryId: string, operationId: string, input: readonly ContentFile[]) {
    if (!repositoryId || !operationId) throw new PublishingError(400, 'A content repository and operation identifier are required.');
    const files = stagedFiles(input);
    const manifest = files.map(({ path, sha256, byteLength }) => ({ path, sha256, byteLength }));
    const envelope = Buffer.from(JSON.stringify({ version: 1, files: manifest }));
    const branchName = 'refs/heads/treeseed/content/' + digest(operationId);

    async function verify(commitSha: string): Promise<ContentPointer[]> {
      const actual = await readBlob(repositoryId, commitSha, manifestPath);
      if (!actual.equals(envelope)) throw conflict();
      const pointers = manifest.map(file => ({ repositoryId, commitSha, ...file }));
      for (const pointer of pointers) await read(pointer);
      return pointers;
    }

    async function reconcile() {
      const response = record(await client.repositories.refs(repositoryId));
      if (!Array.isArray(response.refs)) throw unavailable();
      const ref = response.refs.map(record).find(ref => ref.name === branchName);
      if (!ref) return;
      if (typeof ref.target !== 'string') throw unavailable();
      return verify(ref.target);
    }

    return { files, envelope, branchName, verify, reconcile };
  }

  async function verifyStaged(repositoryId: string, operationId: string, input: readonly ContentFile[]) {
    const { reconcile } = prepare(repositoryId, operationId, input);
    try {
      return await reconcile();
    } catch (error) {
      if (error instanceof PublishingError) throw error;
      throw unavailable();
    }
  }

  async function stage(repositoryId: string, operationId: string, input: readonly ContentFile[]) {
    const { files, envelope, branchName, verify, reconcile } = prepare(repositoryId, operationId, input);
    let workspaceId: string | undefined;
    try {
      const saved = await reconcile();
      if (saved) return saved;
      const workspace = record(await client.workspaces.create(repositoryId, {
        baseRef: 'refs/heads/main', branchName, mode: 'writable',
        allowedPaths: [...files.map(file => file.path), manifestPath],
      }));
      if (typeof workspace.workspaceId !== 'string' || workspace.branchName !== branchName) throw unavailable();
      workspaceId = workspace.workspaceId;
      for (const file of files) await client.blobs.upload(workspaceId, file.bytes, { path: file.path });
      await client.blobs.upload(workspaceId, envelope, { path: manifestPath });
      const commit = record(await client.files.commit(workspaceId, { message: 'Stage TreeSeed publishing content' }));
      if (typeof commit.commitSha !== 'string' || commit.branchName !== branchName) throw unavailable();
      return await verify(commit.commitSha);
    } catch (error) {
      if (error instanceof PublishingError && error.status === 409) throw error;
      // A request may have succeeded even if its response was lost.
      if (!notFound(error)) {
        const saved = await reconcile().catch(failure => {
          if (failure instanceof PublishingError && failure.status === 409) throw failure;
          return undefined;
        });
        if (saved) return saved;
      }
      throw unavailable();
    } finally {
      if (workspaceId) await client.workspaces.close(workspaceId).catch(() => {});
    }
  }

  return { stage, read, verifyStaged };
}

export type TreeDxContentStorage = ReturnType<typeof treeDxContentStorage>;

declare module 'cordis' {
  interface Context {
    treeDxContentStorage: TreeDxContentStorage;
  }
}

export default definePlugin({
  provides: ['treeDxContentStorage'],
  configSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['origin'],
    properties: { origin: { type: 'string', minLength: 1 } },
  },
  apply(ctx, value) {
    const { origin } = value as { origin: string };
    const base = new URL(origin);
    if (!['http:', 'https:'].includes(base.protocol) || base.href !== base.origin + '/') {
      throw new Error('Set the TreeDX content storage origin to an HTTP or HTTPS origin.');
    }
    const token = process.env.TREESEED_TREEDX_CONTENT_TOKEN?.trim();
    if (!token) throw new Error('TreeDX content storage requires TREESEED_TREEDX_CONTENT_TOKEN.');
    ctx.provide('treeDxContentStorage', treeDxContentStorage(new TreeDxClient({ baseUrl: base.origin, token })));
  },
});
