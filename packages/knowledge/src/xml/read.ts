import { createHash } from 'node:crypto';
import { SaxesParser, type SaxesTagNS } from 'saxes';
import type { XmlFormat, XmlProfile } from './format.ts';

export type Part = { name: string; props: Record<string, string>; text: string; children: Part[] };
export type KnowledgeFile = { profile: XmlProfile; sha256: string; snapshotId: string; source: string; asOf: string; records: Part[]; blobs: Part[] };

export class KnowledgeFileError extends Error {
  readonly status: 413 | 422;
  constructor(status: 413 | 422, message: string) {
    super(message);
    this.status = status;
  }
}

export const knowledgeFileLimits = { document: 8 * 1024 * 1024, archive: 64 * 1024 * 1024 };

export async function readKnowledgeFile(stream: ReadableStream<Uint8Array>, format: XmlFormat,
  profiles: readonly XmlProfile[] = ['template', 'historical_knowledge', 'current_edition'],
  messages = { invalid: 'Choose a valid knowledge XML file.', profile: 'This XML format cannot be imported here.' }, documentLimit = knowledgeFileLimits.document,
): Promise<KnowledgeFile> {
  const invalid = () => new KnowledgeFileError(422, messages.invalid);
  const parser = new SaxesParser({ xmlns: true, fragment: false, defaultXMLVersion: '1.0', forceXMLVersion: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const digest = createHash('sha256');
  const stack: Part[] = [];
  let root: Part | undefined;
  let size = 0;
  let nodes = 0;
  parser.on('doctype', () => { throw invalid(); });
  parser.on('processinginstruction', () => { throw invalid(); });
  parser.on('error', () => { throw invalid(); });
  parser.on('opentag', (tag: SaxesTagNS) => {
    nodes++;
    if (tag.uri !== format.namespace || stack.length >= 10 || nodes > 1_500_000) throw invalid();
    const props = Object.fromEntries(Object.values(tag.attributes).filter(attr => !attr.uri).map(attr => [attr.local, attr.value]));
    const node = { name: tag.local, props, text: '', children: [] };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else {
      if (root) throw invalid();
      root = node;
    }
    stack.push(node);
  });
  const characterData = (text: string) => {
    if (stack.length) stack.at(-1)!.text += text;
    else if (text.trim()) throw invalid();
  };
  parser.on('text', characterData);
  parser.on('cdata', characterData);
  parser.on('closetag', () => { stack.pop(); });
  const body = stream.getReader();
  try {
    for (;;) {
      const chunk = await body.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > Math.max(documentLimit, knowledgeFileLimits.archive)) throw new KnowledgeFileError(413, 'The XML file exceeds the import staging capacity.');
      digest.update(chunk.value);
      parser.write(decoder.decode(chunk.value, { stream: true }));
      if (size > (root?.props.profile === 'historical_knowledge' ? knowledgeFileLimits.archive : documentLimit)) {
        throw new KnowledgeFileError(413, 'The XML file exceeds the import staging capacity.');
      }
    }
    parser.write(decoder.decode()).close();
  } catch (error) {
    await body.cancel().catch(() => {});
    if (error instanceof KnowledgeFileError) throw error;
    throw invalid();
  } finally { body.releaseLock(); }
  if (!root || root.name !== 'knowledge' || root.props.version !== String(format.version) || !root.props.snapshotId) throw invalid();
  const profile = profiles.find(value => value === root!.props.profile);
  if (!profile) throw new KnowledgeFileError(422, root.props.profile === 'current_edition' ? messages.profile : messages.invalid);
  if (!root.props.asOf || !Number.isFinite(Date.parse(root.props.asOf))) throw invalid();
  const [source, ...content] = root.children;
  const boundary = content.findIndex(part => part.name === 'blob');
  const records = boundary < 0 ? content : content.slice(0, boundary);
  const blobs = boundary < 0 ? [] : content.slice(boundary);
  if (blobs.some(part => part.name !== 'blob' || part.children.length) || (profile !== 'historical_knowledge' && blobs.length)) throw invalid();
  if (root.text.trim() || Object.keys(root.props).some(key => !['version', 'profile', 'snapshotId', 'asOf'].includes(key))
    || source?.name !== 'source' || !source.text.trim() || source.children.length || Object.keys(source.props).length
    || records.some(record => record.name !== 'record')) throw invalid();
  const keys = new Set<string>();
  const identities = new Set<string>();
  const links: string[] = [];
  const recordOrder = ['title', 'markdown', 'field', 'link', 'citation', 'record'];
  const isName = (value: string | undefined) => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value);
  function closeGraph(record: Part) {
    const { id, kind, key, ordinal, digest: recordDigest } = record.props;
    const identity = JSON.stringify([kind, id]);
    if (!id || !isName(kind) || !isName(key) || keys.has(key) || identities.has(identity)
      || record.text.trim() || Object.keys(record.props).some(name => !['id', 'kind', 'key', 'ordinal', 'digest'].includes(name))
      || (ordinal !== undefined && !/^\d+$/.test(ordinal))
      || (recordDigest !== undefined && !/^[0-9a-f]{64}$/.test(recordDigest))) throw invalid();
    keys.add(key);
    identities.add(identity);
    let previous = -1;
    const fields = new Set<string>();
    for (const child of record.children) {
      const current = recordOrder.indexOf(child.name);
      if (current < 0 || current < previous || (current === previous && current < 2)) throw invalid();
      previous = current;
      if (child.name === 'record') {
        closeGraph(child);
        continue;
      }
      if (child.children.length) throw invalid();
      const attributes = Object.keys(child.props);
      if (child.name === 'link') {
        const { relation, target, ordinal: position } = child.props;
        if (!isName(relation) || !isName(target) || child.text.trim()
          || attributes.some(name => !['relation', 'target', 'ordinal'].includes(name))
          || (position !== undefined && !/^\d+$/.test(position))) throw invalid();
        links.push(target);
      } else if (child.name === 'field') {
        const { name, encoding } = child.props;
        if (!isName(name) || fields.has(name) || attributes.length !== 2
          || !['text', 'json', 'utf8-base64'].includes(encoding)) throw invalid();
        fields.add(name);
      } else if (attributes.length) throw invalid();
    }
  }
  for (const record of records) closeGraph(record);
  if (links.some(key => !keys.has(key))) throw invalid();
  const fields = { sha256: digest.digest('hex'), snapshotId: root.props.snapshotId, source: source.text,
    asOf: new Date(root.props.asOf).toISOString(), records };
  return { profile, ...fields, blobs };
}
