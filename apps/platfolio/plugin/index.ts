import { defineRuntimeIntegration, type KnowledgeMarketplaceBinding } from '@platfolio/plugin-sdk/runtime-integration';
import { readEditionImport } from '../../../packages/knowledge/src/xml/edition-import.ts';
import { KnowledgeFileError, readKnowledgeFile } from '../../../packages/knowledge/src/xml/read.ts';
import { publishingXmlFormat } from '../../../packages/knowledge/src/xml/transfer-format.ts';

const publicCollectionSource = 'TreeSeed public collection';
const invalid = (reason: string) => ({ ok: false as const, reason });

const binding: KnowledgeMarketplaceBinding = {
  async project({ title, descriptor }, artifact) {
    if (descriptor.format !== 'treeseed-collection-xml/1' || artifact.byteLength !== descriptor.bytes) {
      return invalid('The XML format or length does not match the release descriptor.');
    }
    try {
      const file = await readKnowledgeFile(new Blob([Uint8Array.from(artifact)]).stream(), publishingXmlFormat, ['current_edition']);
      if (file.sha256 !== descriptor.sha256 || file.snapshotId !== descriptor.sourceReleaseId || file.source !== publicCollectionSource) {
        return invalid('The XML checksum or source release does not match the release descriptor.');
      }
      const { editions, collections } = readEditionImport(file);
      const collection = collections[0];
      const record = file.records.find(part => part.props.kind === 'collection');
      if (collections.length !== 1 || record?.props.id !== file.snapshotId || collection?.title !== title ||
        editions.length !== collection.pins.length || editions.length !== descriptor.editions.length) {
        return invalid('The XML must contain exactly the stated public collection and its edition pins.');
      }
      const byId = new Map(editions.map(edition => [edition.id, edition]));
      const ordered = collection.pins.map(id => byId.get(id)!);
      if (!ordered.every((edition, index) => {
        const expected = descriptor.editions[index];
        return expected?.editionId === edition.id && expected.bookId === edition.book_id &&
          expected.number === edition.number && expected.title === edition.title;
      })) return invalid('The XML editions do not match the release descriptor in collection order.');

      return { ok: true, editions: ordered.map(edition => ({ editionId: edition.id, markdown: edition.markdown })) };
    } catch (error) {
      if (error instanceof KnowledgeFileError) return invalid(error.message);
      throw error;
    }
  },
};

export default defineRuntimeIntegration(() => ({ 'knowledge-marketplace': binding }));
