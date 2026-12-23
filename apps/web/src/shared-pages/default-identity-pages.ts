import type { Context } from 'cordis';
import { browserContinuations } from '../../../../packages/access/src/browser-continuations.ts';
import { browserSessionTokens } from '../../../../packages/access/src/session-tokens.ts';
import { keycloakPasswordReset } from '../../../../packages/access/src/identity.ts';
import { publishingIdentityDestination } from '../../../../packages/access/src/publishing-identity.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { defaultPublishingClientId } from '../../../../packages/runtime/src/config.ts';
import type { SignInDetails } from '../../../../packages/access/src/account-provider.ts';
import { publishingNoticeChoices } from '../../../../packages/workspace/src/default-notice-policy.ts';
import { brandSlots } from '../../../../packages/workspace/src/branding-contract.ts';
import type { SharedPageContext } from './context.ts';
import { hasCapability, type SharedPageClient } from './default-page-client.ts';
import type { RecoveryReview } from './recovery-review.ts';

type Pages = Pick<SharedPageContext, 'auth' | 'account' | 'identity' | 'settings' | 'recoveryReview'>;
type NoticePreferences = Awaited<ReturnType<Pages['account']['readPreferences']>>;
const date = (value: string) => new Date(value).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const label = (value: string) => value === 'local' ? 'Local account' : value.replaceAll('_', ' ');
const reviewLabels = { working_group_access: 'Working group access', workspace_administration: 'Workspace administration', sign_in_methods: 'Sign-in methods' };
const dispositions = { keep_separate: 'Keep accounts separate' };

export function defaultIdentityPages(ctx: Context, client: SharedPageClient): Pages {
  const { path, endpoint, read, request, actor } = client;
  const identity = ctx.get('installedIdentityPolicy');
  const tokens = identity && browserSessionTokens(identity.session.cookieName, identity.session.csrfScope);
  const csrf = (input: Request) => {
    const token = tokens?.fromCookie(input.headers.get('cookie'));
    return token ? tokens!.csrf(token) : '';
  };
  const api = (operation: string, params?: Record<string, string>) => endpoint(operation, params) ?? '';
  const account = path('account', '/work/account');
  const signIn = path('sign-in', '/auth/sign-in');
  const recovery = path('account-recovery', '/work/account/access');
  const administration = path('administration', '/work/administration');
  const connections = path('admin-identity', '/work/account/access');
  const browser = browserContinuations({ browserCookie: 'treeseed_continue', purpose: 'treeseed:continue', operationId: 'createContinuation',
    forbidden: () => new PublishingError(403, 'The browser proof is invalid.'),
    conflict: () => new PublishingError(409, 'The continuation already exists.') });
  return {
    auth: {
      recoveryPath: recovery, continueEndpoint: api('createContinuation'), primaryProvider: 'local', directSignIn: '/auth/sign-in',
      choices: [{ provider: 'local', label: 'Use your TreeSeed account' }],
      introduction: 'Sign in to your publishing workspace.', accountMismatch: 'This sign-in does not match a workspace account.',
      resetHref: identity && keycloakPasswordReset(identity.issuer, identity.clientId ?? defaultPublishingClientId).href,
      resetLabel: 'Reset password', resetIntro: 'Reset the password you use to sign in to TreeSeed.',
      primaryRecoveryLabel: 'Recover a workspace account', primaryRecoveryHelp: 'Get a reset link for your workspace account.',
      safeResume: value => publishingIdentityDestination(value),
      identifyResume: () => undefined,
      browser,
    },
    account: {
      workspaceName: 'TreeSeed', product: 'TreeSeed', accountName: 'workspace account',
      overviewPath: account, signOutPath: '/auth/sign-out', recoveryPath: recovery, passwordRecoveryPath: recovery,
      viewEndpoint: api('getAccountSignInDetails'), verifyEndpoint: api('reauthenticateAccountSignInDetails'),
      beginEndpoint: api('beginAccountSignInChange'), confirmEndpoint: api('confirmAccountSignInChange'),
      savePreferencesEndpoint: api('saveNoticePreferences'), noticeOptions: publishingNoticeChoices, csrf,
      sectionLinks: [{ href: account + '?profile=1', title: 'Sign-in details' }, { href: recovery, title: 'Account access' }],
      async allowProfile(input) { return Boolean(api('getAccountSignInDetails') && await actor(input)); },
      async readProfile(input) { return await read<SignInDetails>(input, 'getAccountSignInDetails') ?? null; },
      readPreferences: input => read<NoticePreferences>(input, 'getNoticePreferences'),
    },
    identity: {
      path: connections, administration, signIn, workspaceName: 'TreeSeed', allowed: hasCapability('identity:admin'), csrf,
      providerName: label, providerHelp: () => undefined, checkedAt: date,
      saveEndpoint: id => api('saveIdentityConnection', { connectionId: id }),
      disableEndpoint: id => api('disableIdentityConnection', { connectionId: id }),
      verifyEndpoint: id => signIn + '?' + new URLSearchParams({ provider: id }),
      connections: input => read<Awaited<ReturnType<Pages['identity']['connections']>>>(input, 'listIdentityConnections'),
      options: (input, id) => read<Awaited<ReturnType<Pages['identity']['options']>>>(input, 'listIdentityConnectionOptions', { connectionId: id }),
      async recoveries(input, cursor) {
        if (!api('listIdentityRecoveryCases')) return { items: [], nextCursor: null };
        const page = await read<{ items: { id: string; state: string; path: string }[]; nextCursor: string | null }>(input,
          'listIdentityRecoveryCases', undefined, cursor ? new URLSearchParams({ cursor }) : undefined);
        const reviewPath = path('admin-identity-recovery', '');
        return page && { nextCursor: page.nextCursor, items: page.items.map(entry => ({
          path: reviewPath ? reviewPath.replace('[recoveryId]', encodeURIComponent(entry.id)) : entry.path,
          title: 'Review account recovery', label: label(entry.state),
        })) };
      },
    },
    recoveryReview: {
      connectionsPath: connections, allowed: hasCapability('identity:admin'), csrf, now: Date.now, time: date, deadline: date,
      impactLabel: kind => reviewLabels[kind as keyof typeof reviewLabels] ?? label(kind), dispositions,
      endpoint: recoveryId => api('recordIdentityRecoveryDisposition', { recoveryId }),
      async read(input, recoveryId) {
        type Proof = { provider: string; accountSummary?: { email?: string }; verifiedAt: string | null; expiresAt: string | null };
        type Details = Omit<RecoveryReview, 'proofs' | 'disposition'> & { proofs: Proof[];
          disposition: { decision: string; reason: string; actorId: string; recordedAt: string } | null };
        const result = await read<Details>(input, 'getIdentityRecoveryCase', { recoveryId });
        if (!result) return;
        return { ...result, proofs: result.proofs.map((proof, index) => ({ title: `Account ${index + 1}`, providerLabel: label(proof.provider),
          displayName: proof.accountSummary?.email, verifiedAt: proof.verifiedAt, expiresAt: proof.expiresAt })),
          disposition: result.disposition && { ...result.disposition, actor: result.disposition.actorId,
            label: dispositions[result.disposition.decision as keyof typeof dispositions] ?? label(result.disposition.decision) } };
      },
    },
    settings: {
      path: path('admin-organization', '/work/branding'), administration, library: '/', introduction: 'Manage your workspace identity, branding, and public reader.',
      productName: 'TreeSeed', profileLabel: 'Workspace profile', profileId: 'workspace-profile', nameLabel: 'Workspace name', brandFallback: 'Uses the workspace name',
      read: input => request(input, 'getOrganizationSettings'),
      canManageIdentity: hasCapability('identity:admin'), csrf, endpoint: api('saveOrganizationSettings'),
      brandEndpoints: Object.fromEntries(brandSlots.map(asset => [asset, api('saveOrganizationBrandAsset', { asset })])) as Pages['settings']['brandEndpoints'],
      signInPresentation: { localName: 'Local account', localLabel: 'Use your TreeSeed account', endpoint: api('saveSignInSettings'),
        read: input => read<Awaited<ReturnType<Pages['settings']['signInPresentation']['read']>>>(input, 'getSignInSettings') },
    },
  };
}
