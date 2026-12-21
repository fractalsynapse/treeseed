import { matchesBroker } from './identity-connections.ts';
import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { readWorkspace } from '../../workspace/src/workspaces.ts';

type Query = Pick<PoolClient, 'query'>;
export type SignInChoice = { provider: string; label: string; helpText?: string };
export type SignInSettings = { heading?: string; choices: SignInChoice[]; revision: number };

export async function readSignInSettings(db: Query, workspaceId: string): Promise<SignInSettings> {
  const { rows: [saved] } = await db.query<{ heading: string | null; choices: SignInChoice[]; revision: number }>(
    'SELECT heading, choices, revision FROM organization_sign_in WHERE workspace_id = $1', [workspaceId]);
  return saved ? { choices: saved.choices, revision: saved.revision, ...(saved.heading ? { heading: saved.heading } : {}) }
    : { choices: [], revision: 1 };
}

export function normalizeSignInSettings(input: Omit<SignInSettings, 'revision'>, providers: ReadonlySet<string>, invalid: (message: string) => Error) {
  const keys = new Set(input.choices.map(({ provider }) => provider));
  if (keys.size !== input.choices.length || [...keys].some(key => !providers.has(key))) {
    throw invalid('Use one choice for each provisioned provider.');
  }
  const clean = (value: string) => {
    const cleaned = value.normalize('NFC').trim();
    if (!cleaned || /[\u0000-\u001f\u007f]/.test(cleaned)) throw invalid('Enter sign-in labels and help text on one line.');
    return cleaned;
  };
  const heading = input.heading === undefined ? undefined : clean(input.heading);
  const choices = input.choices.map(({ provider, label, helpText }) => ({
    provider, label: clean(label), ...(helpText === undefined ? {} : { helpText: clean(helpText) }),
  }));
  return { choices, ...(heading ? { heading } : {}) };
}

export async function writeSignInSettings(db: Query, workspaceId: string, actorId: string, settings: SignInSettings) {
  await db.query(`INSERT INTO organization_sign_in (workspace_id, heading, choices, revision) VALUES ($1,$2,$3,$4)
    ON CONFLICT (workspace_id) DO UPDATE SET heading = EXCLUDED.heading, choices = EXCLUDED.choices, revision = EXCLUDED.revision`,
  [workspaceId, settings.heading ?? null, JSON.stringify(settings.choices), settings.revision]);
  await db.query(`INSERT INTO organization_presentation_events (workspace_id, actor_id, section, revision)
    VALUES ($1,$2,'sign_in',$3)`, [workspaceId, actorId, settings.revision]);
  return settings;
}

export function orderSignInChoices(saved: SignInChoice[], defaults: SignInChoice[], primary: string) {
  const available = new Map(defaults.map(choice => [choice.provider, choice]));
  const configured = saved.filter(({ provider }) => available.has(provider));
  for (const { provider } of configured) available.delete(provider);
  return [...configured, ...[...available.values()].sort((a, b) => a.provider === primary ? -1
     : b.provider === primary ? 1 : a.provider.localeCompare(b.provider))];
}

export async function saveSignInPresentation(db: Query, workspace: string, actor: string,
  input: Omit<SignInSettings, 'revision'> & { expectedRevision: number },
  providers: ReadonlySet<string>, errors: { invalid(message: string): Error; conflict(revision: number): Error }) {
  const settings = normalizeSignInSettings(input, providers, errors.invalid);
  await readWorkspace(db, workspace, true);
  const current = await readSignInSettings(db, workspace);
  if (current.revision !== input.expectedRevision) throw errors.conflict(current.revision);
  return writeSignInSettings(db, workspace, actor, { ...settings, revision: current.revision + 1 });
}

export function workspaceSignInSettings<Actor extends { workspaceId: string; id: string }>(
  data: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, policy: {
    authorize(db: Query, actor: Actor): Promise<void>;
    providers: ReadonlySet<string>;
    invalid(message: string): Error;
    conflict(revision: number): Error;
    idempotencyConflict(message: string): Error;
  },
) {
  return {
    async read(actor: Actor) {
      await policy.authorize(pool, actor);
      return readSignInSettings(pool, actor.workspaceId);
    },
    save(actor: Actor, input: Omit<SignInSettings, 'revision'> & { expectedRevision: number }, key: string) {
      return data.commitIntent(pool, { workspaceId: actor.workspaceId, actorId: actor.id, targetId: actor.workspaceId,
        operationId: 'saveSignInSettings', idempotencyKey: key, normalizedInput: input }, {
        authorize: db => policy.authorize(db, actor),
        execute: db => saveSignInPresentation(db, actor.workspaceId, actor.id, input, policy.providers, policy),
      }, policy.idempotencyConflict);
    },
  };
}

export type SignInProviderChoice = import('./identity-connections.ts').BrokerReference & { label: string };

export async function workspaceSignInPresentation(data: Pick<PublishingDataAccess, 'identityConnections'>, db: Query, workspace: string,
  primary: SignInChoice, brokers: Readonly<Record<string, SignInProviderChoice>>,
) {
  const [settings, connections] = await Promise.all([readSignInSettings(db, workspace), data.identityConnections.enabled(db, workspace)]);
  const choices = [primary];
  for (const row of connections) {
    const registered = brokers[row.provider];
    if (registered && row.state === 'verified' && matchesBroker(registered, row)) {
      choices.push({ provider: row.provider, label: `Continue with ${registered.label}` });
    }
  }
  return { ...(settings.heading ? { signInHeading: settings.heading } : {}),
    signInOptions: orderSignInChoices(settings.choices, choices, primary.provider) };
}

export async function workspaceBrokerAvailable(data: Pick<PublishingDataAccess, 'workspaces' | 'identityConnections'>,
  db: Query, brokers: Readonly<Record<string, import('./identity-connections.ts').BrokerReference>>, provider: string,
) {
  if (!Object.hasOwn(brokers, provider)) return false;
  const workspace = await data.workspaces.installedWorkspace(db);
  const row = workspace && await data.identityConnections.provider(db, workspace.id, provider);
  return Boolean(row?.enabled && row.state === 'verified' && matchesBroker(brokers[provider], row));
}
