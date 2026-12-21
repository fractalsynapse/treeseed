import type { Context } from 'cordis';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import { AccountRequestError } from './publishing-accounts.ts';
import { accountRecoverySummaries } from './identity-recovery.ts';
import type { WorkspaceAccountPolicy } from './workspace-account-assembly.ts';
import type { Actor } from './publishing-identity.ts';
import type {} from './identity-connection-operations.ts';
import type {} from './installed-identity.ts';

export const accessPath = '/work/account/access';
export const accessUnavailable = () => new PublishingError(404, 'The requested account record is unavailable.');
export const accessInvalid = (message: string) => new PublishingError(422, message);
export const accessConflict = (message: string) => new PublishingError(409, message);
export const accessPageErrors = { unavailable: accessUnavailable, invalidCursor: () => accessInvalid('This listing link has expired.') };
export const recoveryCategories = ['working_group_access', 'workspace_administration', 'sign_in_methods'] as const;

export type PublishingPrincipal = Actor & {
  workspaceId: typeof standaloneWorkspaceId; kind: 'human'; csrfToken: string;
  sessionDigest: string; sessionIdentityId?: string;
};

export function publishingAccess(ctx: Context) {
  const db = ctx.publishingDatabase;
  const { identities } = ctx.publishingDataAccess;
  async function principal(request: Request): Promise<PublishingPrincipal | undefined> {
    const session = await ctx.installedWorkspaceIdentity.sessions.resolve(request.headers.get('cookie'));
    if (!session) return;
    const { rows: [actor] } = await db.query<Actor>('SELECT id,email,administrator FROM tree_users WHERE id=$1', [session.participantId]);
    if (actor) return { ...actor, workspaceId: standaloneWorkspaceId, kind: 'human', csrfToken: session.csrfToken,
      sessionDigest: session.sessionDigest, sessionIdentityId: session.identityId };
  }
  return {
    principal,
    async workspaceActor(request: Request) {
      const actor = await principal(request);
      if (!actor) return;
      const groups = await ctx.publishingWorkingGroups.groups(actor);
      const capabilities = ['account:read', 'account:write', 'workspace:read', 'knowledge:read', 'knowledge:export', 'progress:read'];
      if (actor.administrator || groups.some(group => group.role !== 'reader')) capabilities.push('knowledge:draft', 'projects:manage');
      if (actor.administrator || groups.some(group => group.role === 'publisher')) capabilities.push('publication:manage', 'publication:withdraw');
      if (actor.administrator) capabilities.push('authority:admin', 'identity:admin', 'workspace:admin', 'knowledge:template_manage', 'audit:read', 'agents:manage');
      return { ...actor, displayName: actor.email, teamIds: groups.map(group => group.id), capabilities };
    },
    requireAdmin(actor: PublishingPrincipal) {
      if (!actor.administrator) throw accessUnavailable();
    },
    async accounts() {
      const participants = await identities.linkedParticipants(db, standaloneWorkspaceId);
      const { rows } = await db.query<{ id: string; email: string }>(
        'SELECT id,email FROM tree_users WHERE id=ANY($1::text[]) ORDER BY lower(email),id', [participants.map(({ id }) => id)]);
      return rows;
    },
    linked: (actor: PublishingPrincipal) => identities.list(db, actor.id),
    recoveries: (actor: PublishingPrincipal) => accountRecoverySummaries(db, actor),
    async recoverySubject(participantId: string) {
      const { rows: [account] } = await db.query<Actor>('SELECT id FROM tree_users WHERE id=$1', [participantId]);
      if (!account) throw accessUnavailable();
      const identity = await identities.find(db, {
        issuer: ctx.installedIdentityPolicy.issuer.href, subject: account.id, provider: 'local',
      }, standaloneWorkspaceId);
      if (!identity || identity.participantId !== account.id) throw accessUnavailable();
      return identity;
    },
  };
}

function accountPolicy(ctx: Context): WorkspaceAccountPolicy<PublishingPrincipal> {
  const { admin } = ctx.installedWorkspaceIdentity;
  const { issuer, session } = ctx.installedIdentityPolicy;
  const origin = publishingOrigin();
  const config = process.env;
  return {
    credential: {
      issuer: issuer.href, provider: session.localProvider, product: 'TreeSeed', recoveryText: 'use TreeSeed account recovery',
      hosted: Boolean(config.TREESEED_ACCOUNT_SMTP_URL || config.TREESEED_ACCOUNT_MAIL_FROM),
      admin, smtp: config.TREESEED_ACCOUNT_SMTP_URL, from: config.TREESEED_ACCOUNT_MAIL_FROM,
      mailOrigin: origin.protocol === 'http:' ? config.TREESEED_ACCOUNT_MAIL_ORIGIN : undefined,
      secret: config.TREESEED_ACCOUNT_CODE_SECRET,
      providerUnavailable: () => new PublishingError(503, 'The identity provider is unavailable.'),
      reauthenticationConflict: () => accessConflict('Start a new sign-in verification.'),
      problem: (...args) => new AccountRequestError(...args),
    },
    signInPath: '/auth/sign-in', accountPath: accessPath,
    providers: new Set(Object.keys(ctx.identityConnectionPolicy.providers)),
    async authorizeSettings(_db, actor) { if (!actor.administrator) throw accessUnavailable(); },
    settingsConflict: () => accessConflict('Sign-in settings changed. Reopen this page.'),
    async account(db, actor) {
      const identities = (await ctx.publishingDataAccess.identities.list(db, actor.id)).map(({ id, provider }) => ({ id, provider }));
      return { identities, nextPath: accessPath };
    },
    recovery: {
      categories: recoveryCategories, choices: ['keep_separate'], mayAdminister: actor => actor.administrator,
      path: id => `${accessPath}?case=${encodeURIComponent(id)}`,
      unavailable: accessUnavailable, invalid: accessInvalid, conflict: accessConflict, idempotencyConflict: accessConflict, pageErrors: accessPageErrors,
      async impacts(db, _workspace, participants) {
        const established = await Promise.all(participants.map(id => ctx.publishingDataAccess.identities.list(db, id)));
        const { rows: [facts] } = await db.query<{ groups: boolean; administrator: boolean }>(`SELECT
          EXISTS (SELECT 1 FROM tree_members m JOIN tree_groups g ON g.id=m.group_id WHERE m.user_id=ANY($1::text[]) AND g.workspace_id=$2) AS groups,
          EXISTS (SELECT 1 FROM tree_users WHERE id=ANY($1::text[]) AND administrator) AS administrator`, [participants, standaloneWorkspaceId]);
        const values = [facts.groups, facts.administrator, established.some(records => records.length > 0)];
        return recoveryCategories.map((kind, index) => ({ kind, state: values[index] ? 'present' : 'none' }));
      },
      async projectAccount(db, _viewer, proof) {
        const { rows: [account] } = await db.query<{ email: string }>('SELECT email FROM tree_users WHERE id=$1', [proof.participant_id]);
        return account ? { email: account.email } : undefined;
      },
    },
  };
}

declare module 'cordis' {
  interface Context { publishingAccess: ReturnType<typeof publishingAccess>; }
}

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['workspaceAccountPolicy'],
  inject: ['publishingDatabase', 'publishingDataAccess', 'installedWorkspaceIdentity', 'installedIdentityPolicy', 'identityConnectionPolicy'],
  apply(ctx) {
    ctx.provide('workspaceAccountPolicy', accountPolicy(ctx));
  },
});
