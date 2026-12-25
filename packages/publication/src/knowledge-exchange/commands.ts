import { parseArgs } from 'node:util';
import type { Context } from 'cordis';
import { defineCommands, definePlugin } from '../../../sdk/src/sdk.ts';
import { PublishingError, recordId } from '../../../runtime/src/record-input.ts';
import type {} from '../../../runtime/src/database.ts';
import type { Actor } from '../../../access/src/publishing-identity.ts';
import type {} from './plugin.ts';

const read = { type: 'string' } as const;
const catalogSearch = { group: read, query: read, cursor: read };
const release = { group: read, listing: read, release: read };
const commands = {
  'knowledge find': catalogSearch,
  'knowledge review': release,
  'knowledge pin': { ...release, sha256: read },
  'knowledge inspect': { connection: read },
  'knowledge search': { connection: read, query: read, cursor: read },
  'knowledge import': { connection: read, sha256: read },
};
type Command = keyof typeof commands;
const inject = ['publishingDatabase', 'knowledgeExchange'];
const commandRequires = Object.fromEntries(Object.keys(commands).map(id => [id, [...inject]]));

function required(value: string | undefined, name: string) {
  if (!value?.trim()) throw new PublishingError(400, 'Provide --' + name + '.');
  return value.trim();
}

function checksum(value: string | undefined) {
  if (!value || !/^[a-f0-9]{64}$/.test(value)) throw new PublishingError(400, 'Provide the reviewed SHA-256 using --sha256.');
  return value;
}

function command(id: Command, execute: (scope: Scope, actor: never, values: Record<string, string | undefined>) => Promise<unknown>) {
  return (scope: Scope) => async (args: readonly string[]) => {
    const options: Record<string, typeof read> = { account: read, ...commands[id] };
    const { values: { account, ...values } } = parseArgs({ args, options });
    // These are installation operator commands. Group authorization still uses the persisted actor.
    const { rows } = await scope.db.query<Actor>(
      'SELECT id,email,administrator FROM tree_users WHERE lower(email)=lower($1)', [required(account, 'account')]);
    if (rows.length !== 1) throw new PublishingError(404, 'Choose an existing TreeSeed account by its verified email.');
    console.log(JSON.stringify(await execute(scope, rows[0] as never, values)));
  };
}

type Scope = {
  db: Context['publishingDatabase'];
  exchange: Context['knowledgeExchange'];
};

function selected(values: Record<string, string | undefined>) {
  return { listingId: required(values.listing, 'listing'), releaseId: required(values.release, 'release') };
}

export default definePlugin({
  inject,
  commandRequires,
  commands: defineCommands(ctx => ({ db: ctx.publishingDatabase, exchange: ctx.knowledgeExchange }), {
    'knowledge find': command('knowledge find', ({ exchange }, actor, values) =>
      exchange.discover(actor, recordId(values.group), required(values.query, 'query'), values.cursor)),
    'knowledge review': command('knowledge review', ({ exchange }, actor, values) =>
      exchange.review(actor, recordId(values.group), selected(values))),
    'knowledge pin': command('knowledge pin', ({ exchange }, actor, values) =>
      exchange.connect(actor, recordId(values.group), selected(values), checksum(values.sha256))),
    'knowledge inspect': command('knowledge inspect', ({ exchange }, actor, values) =>
      exchange.inspect(actor, recordId(values.connection))),
    'knowledge search': command('knowledge search', ({ exchange }, actor, values) =>
      exchange.search(actor, recordId(values.connection), required(values.query, 'query'), values.cursor)),
    'knowledge import': command('knowledge import', ({ exchange }, actor, values) =>
      exchange.importCopy(actor, recordId(values.connection), checksum(values.sha256))),
  }),
});
