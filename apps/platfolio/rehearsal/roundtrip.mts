import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {TreeDxClient} from '@fractalsynapse/treedx';
import {stringify} from 'yaml';
import {profileLock, resolveLockedProfile, resolveProfile, type PluginPlan} from '@fractalsynapse/treeseed/profile';
import {migrateProfile, mountProfile, runPluginCommand} from '@fractalsynapse/treeseed/runtime';

import type { Context } from 'cordis';
import type {} from '@fractalsynapse/treeseed/publishing/knowledge-exchange';
import type {} from '@fractalsynapse/treeseed/publishing/transfers';
import type {} from '@fractalsynapse/treeseed/publishing/collections';
import type {} from '@fractalsynapse/treeseed/publishing/books';
import type {} from '@fractalsynapse/treeseed/working-groups';
import type {} from '@fractalsynapse/treeseed/publishing/database';

type Side = 'source' | 'destination' | 'restore';

export async function exercise({ origin, teamId, credential }: { origin: string; teamId: string; credential: string }) {
  const treeDxOrigin = process.env.PLATFOLIO_KNOWLEDGE_TEST_TREEDX_ORIGIN;
  const token = process.env.PLATFOLIO_KNOWLEDGE_TEST_TREEDX_TOKEN;
  if (!treeDxOrigin || !token) throw new Error('Select the disposable TreeDX service for this rehearsal.');
  const treeDx = new TreeDxClient({baseUrl:treeDxOrigin, token});
  const {repo:source} = await treeDx.repositories.create({repositoryName:'roundtrip-tree-a',source:{type:'empty'},placement:{mode:'local'}}) as { repo: { repoId: string } };
  const {repo:destination} = await treeDx.repositories.create({repositoryName:'roundtrip-tree-b',source:{type:'empty'},placement:{mode:'local'}}) as { repo: { repoId: string } };
  const {repo:restore} = await treeDx.repositories.create({repositoryName:'roundtrip-tree-restore',source:{type:'empty'},placement:{mode:'local'}}) as { repo: { repoId: string } };
  process.env.TREESEED_TREEDX_ORIGIN = treeDxOrigin;
  process.env.TREESEED_TREEDX_CONTENT_TOKEN=token;
  process.env.TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER=credential;
  process.env.TREESEED_ADMIN_EMAIL='fixture@example.invalid';
  process.env.TREESEED_ORIGIN='https://offline-treeseed.example.invalid';
  const directory=fileURLToPath(new URL('./',import.meta.url));
  process.env.TREESEED_EXPORT_DIRECTORY=directory + 'exports';
  const actor = { id: 'fixture-operator', email: 'fixture@example.invalid', administrator: true } as never;
  const plans = new Map<Side, { profile: PluginPlan; repository: string }>();

  for (const [side, repo] of [['source', source], ['destination', destination], ['restore', restore]] as const) {
    const home=directory + 'profiles/roundtrip-' + side;
    await mkdir(home,{recursive:true});
    const filename=home+'/cordis.yml';
    await writeFile(filename,`bundles: ["@fractalsynapse/treeseed/profiles/publication", "@fractalsynapse/treeseed/profiles/hosted-storage"]
required: [knowledgeExchange]
patches:
  - insert:
      - id: exchange-default-policy
        name: "@fractalsynapse/treeseed/publishing/knowledge-exchange/default-policy"
        config: { sourceInstallationId: "tree-hub-a" }
      - id: exchange
        name: "@fractalsynapse/treeseed/publishing/knowledge-exchange"
        config: { origin: "${origin}"${side==='source' ? `, teamId: "${teamId}", outboundRepository: "${repo.repoId}"` : ''} }
      - id: exchange-commands
        name: "@fractalsynapse/treeseed/publishing/knowledge-exchange/commands"
`);
    process.env.PGDATABASE='tree_' + side;
    process.env.TREESEED_TREEDX_REPOSITORY = repo.repoId;
    const resolved = await resolveProfile(filename);
    await writeFile(home+'/cordis.lock.yml', stringify(profileLock(resolved)));
    const plan = await resolveLockedProfile(filename);
    plans.set(side, { profile: plan, repository: repo.repoId });
    await migrateProfile(plan);
  }

  async function hub<Result>(side: Side, perform: (ctx: Context) => Promise<Result>) {
    const { profile, repository } = plans.get(side)!;
    process.env.PGDATABASE='tree_' + side;
    process.env.TREESEED_TREEDX_REPOSITORY = repository;
    const ctx=await mountProfile(profile,'command',['knowledgeExchange']);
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
    return {...await publish(ctx,group,null,id,'# roundtripriverbank revision A\n'),group,id};
  });

  const imported=await hub('destination',async ctx=>{
    await ctx.publishingWorkingGroups.createGroup(actor,'Readers');
    const { id: group } = (await ctx.publishingWorkingGroups.groups(actor))[0]!;
    const editor = { id: 'destination-editor', email: 'editor@example.invalid' };
    await ctx.publishingDatabase.query('INSERT INTO tree_users (id,email) VALUES ($1,$2)', [editor.id,editor.email]);
    await ctx.publishingWorkingGroups.setMember(actor,group,editor.email,'reader');

    async function command<Result>(operation: string, ...args: string[]): Promise<Result> {
      let output: string | undefined;
      const log = console.log;
      console.log = (line: string) => { output = line; };
      try {
        await runPluginCommand(plans.get('destination')!.profile, 'knowledge ' + operation, ['--account',editor.email,...args]);
        return JSON.parse(output!) as Result;
      } finally { console.log = log; }
    }

    const exactPin = ['--group',group,'--listing',first.receipt.listingId,'--release',first.receipt.releaseId];
    const found = await command<Awaited<ReturnType<typeof ctx.knowledgeExchange.discover>>>('find','--group',group,'--query','roundtripriverbank');
    assert.deepEqual(found.items.map(hit=>[hit.listingId,hit.releaseId,hit.editionId]),
      [[first.receipt.listingId,first.receipt.releaseId,first.edition]]);
    const reviewed = await command<Awaited<ReturnType<typeof ctx.knowledgeExchange.review>>>('review',...exactPin);
    assert.equal(reviewed.descriptor.sha256,first.exact.sha256);
    await assert.rejects(command('pin',...exactPin,'--sha256',reviewed.descriptor.sha256),/group role/);

    await ctx.publishingWorkingGroups.setMember(actor,group,editor.email,'editor');
    await assert.rejects(command('pin',...exactPin,'--sha256','0'.repeat(64)),/differs from the reviewed exchange/);
    const connected = await command<Awaited<ReturnType<typeof ctx.knowledgeExchange.connect>>>('pin',...exactPin,'--sha256',reviewed.descriptor.sha256);
    assert.equal(connected.release.descriptor.sha256,first.exact.sha256);
    assert.deepEqual((await ctx.knowledgeExchange.search(actor,connected.id,'roundtripriverbank')).items.map(hit=>hit.editionId),[first.edition]);
    const importArgs = ['--connection',connected.id,'--sha256',reviewed.descriptor.sha256];
    const copy=await command<Awaited<ReturnType<typeof ctx.knowledgeExchange.importCopy>>>('import',...importArgs);
    assert.deepEqual(await command('import',...importArgs),copy);
    assert.equal(copy.editions[0]!.sourceEditionId,first.edition);
    const [{body}]=(await ctx.publishingDatabase.query("SELECT content->'marketplaceSource' AS body FROM document_editions WHERE id=$1",[copy.editions[0]!.localEditionId])).rows;
    assert.equal(body.releaseId,first.receipt.releaseId);
    assert.equal(body.checksum,reviewed.descriptor.sha256);
    assert.equal(body.citation,reviewed.descriptor.citation);
    return connected;
  });

  const second=await hub('source',ctx=>publish(ctx,first.group,first,first.id,'# snowdrift revision B\n'));
  assert.equal(second.receipt.listingId,first.receipt.listingId);
  assert.notEqual(second.receipt.releaseId,first.receipt.releaseId);
  await hub('destination',async ctx=>{
    assert.equal((await ctx.knowledgeExchange.inspect(actor,imported.id)).release.id,first.receipt.releaseId);
    assert.equal((await ctx.knowledgeExchange.search(actor,imported.id,'roundtripriverbank')).items.length,1);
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

  const backup = await hub('source', async ctx => {
    const transfers = ctx.publishingTransfers;
    const exportId = await transfers.exportEditions(actor, first.group, [second.edition]);
    const exported = await transfers.download(actor, exportId);
    const exportBytes = Buffer.from(await new Response(exported.stream).arrayBuffer());
    const backupId = await transfers.backUp(actor);
    for (let attempt = 0; attempt < 25; attempt++) {
      const status = await ctx.historicalKnowledgeBackups.status(actor, backupId);
      assert.notEqual(status.state, 'failed', JSON.stringify(status.problem));
      if (status.state === 'ready' && status.snapshot) {
        const archive = await transfers.download(actor, status.snapshot.snapshotId);
        return { id: exportId, exportBytes, sha: archive.entry.sha256,
          bytes: await new Response(archive.stream).arrayBuffer() };
      }
      await delay(300);
    }
    throw new Error('The historical backup did not finish.');
  });
  await hub('restore', async ctx => {
    const transfers = ctx.publishingTransfers;
    const review = await transfers.review(actor, new File([backup.bytes], 'backup.xml'), null, '');
    assert.equal((await transfers.confirm(actor, review, backup.sha, 'recovery')).kind, 'restore');
    const saved = await ctx.publishingDatabase.query(`SELECT e.content_location->>'repositoryId' AS edition,
      p.payload_location->>'repositoryId' AS release FROM document_editions e, publications p WHERE e.id=$1 AND p.id=$2`,
      [second.edition, second.release.id]);
    assert.deepEqual(saved.rows, [{ edition: restore.repoId, release: restore.repoId }]);
    const exact = await ctx.publishingCollections.exportPublicRelease(second.release.slug, second.release.id);
    assert.equal(exact.artifact.xml, second.exact.xml);
    const exported = await transfers.download(actor, backup.id);
    assert.deepEqual(Buffer.from(await new Response(exported.stream).arrayBuffer()), backup.exportBytes);
  });
  console.log('Two isolated TreeSeed SDK profiles published and imported exact Knowledge through the approved Platfolio hub. A newer publication preserved the destination pin. Normal TreeSeed withdrawal reached Platfolio and preserved provenance.');
}
