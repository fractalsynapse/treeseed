import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {TreeDxClient} from '@treeseed/treedx';
import {resolveProfile, type PluginPlan} from '@fractalsynapse/treeseed/profile';
import {migrateProfile, mountProfile} from '@fractalsynapse/treeseed/runtime';

import type { Context } from 'cordis';
import type {} from '@fractalsynapse/treeseed/publishing/knowledge-exchange';
import type {} from '@fractalsynapse/treeseed/publishing/transfers';
import type {} from '@fractalsynapse/treeseed/publishing/collections';
import type {} from '@fractalsynapse/treeseed/publishing/books';
import type {} from '@fractalsynapse/treeseed/working-groups';
import type {} from '@fractalsynapse/treeseed/publishing/database';

type Side = 'source' | 'destination';

export async function exercise({ origin, teamId, credential }: { origin: string; teamId: string; credential: string }) {
  const treeDxOrigin = process.env.PLATFOLIO_KNOWLEDGE_TEST_TREEDX_ORIGIN;
  const token = process.env.PLATFOLIO_KNOWLEDGE_TEST_TREEDX_TOKEN;
  if (!treeDxOrigin || !token) throw new Error('Select the disposable TreeDX service for this rehearsal.');
  const treeDx = new TreeDxClient({baseUrl:treeDxOrigin, token});
  const {repo:source} = await treeDx.repositories.create({repositoryName:'roundtrip-tree-a',source:{type:'empty'},placement:{mode:'local'}}) as { repo: { repoId: string } };
  const {repo:destination} = await treeDx.repositories.create({repositoryName:'roundtrip-tree-b',source:{type:'empty'},placement:{mode:'local'}}) as { repo: { repoId: string } };
  process.env.TREESEED_TREEDX_CONTENT_TOKEN=token;
  process.env.TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER=credential;
  process.env.TREESEED_ADMIN_EMAIL='fixture@example.invalid';
  process.env.TREESEED_ORIGIN='https://offline-treeseed.example.invalid';
  const directory=fileURLToPath(new URL('./',import.meta.url));
  process.env.TREESEED_EXPORT_DIRECTORY=directory + 'exports';
  const actor = { id: 'fixture-operator', email: 'fixture@example.invalid', administrator: true } as never;
  const plans = new Map<Side, PluginPlan>();

  for (const [side, repo] of [['source', source], ['destination', destination]] as const) {
    const home=directory + 'profiles/roundtrip-' + side;
    await mkdir(home,{recursive:true});
    const filename=home+'/cordis.yml';
    await writeFile(filename,`bundles: ["@fractalsynapse/treeseed/profiles/publication"]
required: [knowledgeExchange]
patches:
  - insert:
      - id: exchange-content
        name: "@fractalsynapse/treeseed/publishing/treedx-content-storage"
        config: { origin: "${treeDxOrigin}" }
      - id: exchange-versions
        name: "@fractalsynapse/treeseed/publishing/treedx-document-versions"
        config: { repository: "${repo.repoId}" }
      - id: exchange-releases
        name: "@fractalsynapse/treeseed/publishing/treedx-release-service"
        config: { repository: "${repo.repoId}" }
      - id: exchange-artifacts
        name: "@fractalsynapse/treeseed/publishing/treedx-export-storage"
        config: { repository: "${repo.repoId}" }
      - id: exchange-default-policy
        name: "@fractalsynapse/treeseed/publishing/knowledge-exchange/default-policy"
        config: { sourceInstallationId: "tree-hub-a" }
      - id: exchange
        name: "@fractalsynapse/treeseed/publishing/knowledge-exchange"
        config: { origin: "${origin}"${side==='source' ? `, teamId: "${teamId}", outboundRepository: "${repo.repoId}"` : ''} }
`);
    process.env.PGDATABASE=side==='source' ? 'tree_source' : 'tree_destination';
    const plan = await resolveProfile(filename);
    plans.set(side, plan);
    await migrateProfile(plan);
  }

  async function hub<Result>(side: Side, perform: (ctx: Context) => Promise<Result>) {
    process.env.PGDATABASE=side==='source' ? 'tree_source' : 'tree_destination';
    const ctx=await mountProfile(plans.get(side)!,'command',['knowledgeExchange']);
    try { return await perform(ctx); }
    finally { await ctx.fiber.dispose(); }
  }

  async function publish(ctx: Context, group: string, prior: { book: string; edition: string } | null,
    collectionId: string, markdown: string) {
    const books=ctx.publishingBooks;
    const book = await books.saveEdition(actor, { title: 'Handbook', group, markdown,
      ...(prior ? { book: prior.book, base: prior.edition } : {}) });
    const edition=(await books.editions(actor,book)).editions[0]!;
    const collections=ctx.publishingCollections;
    const draft=await collections.stageRelease(actor,collectionId,[edition.id]);
    const release=await collections.publish(actor,collectionId,draft.reviewId);
    const exact=await collections.exportPublicRelease(release.slug,release.id);
    const publicationId=await ctx.knowledgeExchange.approvePublication(actor,collectionId,release.id,'Handbook','CC BY 4.0');
    for(let n=0;n<25;n++) {
      await ctx.knowledgeExchange.poll();
      const current=await ctx.knowledgeExchange.publication(actor,publicationId);
      assert.notEqual(current.state,'failed');
      if (current.state === 'published' && current.receipt) return {book,edition:edition.id,receipt:current.receipt,release,exact:exact.artifact};
      await delay(1_000);
    }
    throw new Error('Publication job did not settle');
  }

  const first=await hub('source',async ctx=>{
    await ctx.publishingWorkingGroups.createGroup(actor,'Publisher group');
    const { id: group } = (await ctx.publishingWorkingGroups.groups(actor))[0]!;
    const id=await ctx.publishingCollections.createCollection(actor,group,'Handbook','handbook');
    return {...await publish(ctx,group,null,id,'# riverbank revision A\n'),group,id};
  });

  const imported=await hub('destination',async ctx=>{
    await ctx.publishingWorkingGroups.createGroup(actor,'Readers');
    const { id: group } = (await ctx.publishingWorkingGroups.groups(actor))[0]!;
    const connected=await ctx.knowledgeExchange.connect(actor,group,first.receipt);
    assert.equal(connected.release.descriptor.sha256,first.exact.sha256);
    assert.deepEqual((await ctx.knowledgeExchange.search(actor,connected.id,'riverbank')).items.map(hit=>hit.editionId),[first.edition]);
    const copy=await ctx.knowledgeExchange.importCopy(actor,connected.id,connected.release.descriptor.sha256);
    assert.deepEqual(await ctx.knowledgeExchange.importCopy(actor,connected.id,connected.release.descriptor.sha256),copy);
    assert.equal(copy.editions[0]!.sourceEditionId,first.edition);
    const [{body}]=(await ctx.publishingDatabase.query("SELECT content->'marketplaceSource' AS body FROM document_editions WHERE id=$1",[copy.editions[0]!.localEditionId])).rows;
    assert.equal(body.releaseId,first.receipt.releaseId);
    return connected;
  });

  const second=await hub('source',ctx=>publish(ctx,first.group,first,first.id,'# snowdrift revision B\n'));
  assert.equal(second.receipt.listingId,first.receipt.listingId);
  assert.notEqual(second.receipt.releaseId,first.receipt.releaseId);
  await hub('destination',async ctx=>{
    assert.equal((await ctx.knowledgeExchange.inspect(actor,imported.id)).release.id,first.receipt.releaseId);
    assert.equal((await ctx.knowledgeExchange.search(actor,imported.id,'riverbank')).items.length,1);
  });
  await hub('source',async ctx=>{
    await ctx.publishingCollections.withdraw(actor,first.id,first.release.id);
    await ctx.knowledgeExchange.poll();
  });
  await hub('destination',async ctx=>{
    const result=await ctx.knowledgeExchange.inspect(actor,imported.id);
    assert.equal(result.available,false);
    assert.equal(result.release.descriptor.citation,imported.release.descriptor.citation);
    assert.deepEqual((await ctx.knowledgeExchange.importCopy(actor,imported.id,result.release.descriptor.sha256)).editions.map(row=>row.sourceEditionId),[first.edition]);
  });
  console.log('Two isolated TreeSeed SDK profiles published and imported exact Knowledge through the approved Platfolio hub. A newer publication preserved the destination pin. Normal TreeSeed withdrawal reached Platfolio and preserved provenance.');
}
