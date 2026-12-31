import type { Actor, publishingIdentity } from '../../../../packages/access/src/publishing-identity.ts';
import { publishingNoticeChoices } from '../../../../packages/workspace/src/publishing-notices.ts';
import type { Context } from 'cordis';
import type { NativeHandler } from '../../../../packages/sdk/src/sdk.ts';
import { notificationEvents, notificationFrequencies, type NotificationRuleInput } from '../../../../packages/workspace/src/publishing-email-notices.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { editorialTasks, type ReviewTask } from './editorial.ts';
import { readAccountJson } from './account.ts';

export function noticeBrowser(origin: URL, notices: Context['publishingNotices'], identity: Awaited<ReturnType<typeof publishingIdentity>>,
  cookie: (request: Request) => string | undefined) {
  const rules: NativeHandler = async (request, params) => {
    const actor = await identity.actor(cookie(request));
    if (!actor || (request.method !== 'GET' && request.headers.get('Origin') !== origin.origin)) {
      return Response.json({ message: 'Notification rules unavailable.' }, { status: 403 });
    }
    const response = (value: unknown) => Response.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
    if (request.method === 'GET') return response(await notices.emailRules.list(actor));
    if (request.method === 'DELETE') return response(await notices.emailRules.remove(actor, params.rule!));
    const input = await readAccountJson(request).catch(() => null) as NotificationRuleInput | null;
    if (!input || !notificationEvents.includes(input.event) || !notificationFrequencies.includes(input.frequency)
      || (input.bookIds !== null && (!Array.isArray(input.bookIds) || input.bookIds.length > 100
        || input.bookIds.some(book => typeof book !== 'string' || book.length > 120)))) {
      return Response.json({ message: 'Choose a valid notification rule.' }, { status: 422 });
    }
    try { return response(await notices.emailRules.save(actor, input, params.rule)); }
    catch (error) {
      if (!(error instanceof PublishingError)) throw error;
      return Response.json({ message: error.message }, { status: error.status });
    }
  };
  const handlers: Record<string, NativeHandler> = {
    'publishing-notification-list': rules,
    'publishing-notification-create': rules,
    'publishing-notification-update': rules,
    'publishing-notification-delete': rules,
    'publishing-notice-preferences': async (request) => {
      const actor = await identity.actor(cookie(request));
      if (!actor || request.headers.get('Origin') !== origin.origin) return Response.json({ message: 'Notice preferences unavailable.' }, { status: 403 });
      const body = await request.json().catch(() => null);
      if (!Array.isArray(body?.enabledTopics)) return Response.json({ message: 'Choose valid notice topics.' }, { status: 422 });
      return Response.json(await notices.savePreferences(actor, body.enabledTopics));
    },
  };
  return { handlers, preferences: (actor: Actor) => notices.readPreferences(actor), options: publishingNoticeChoices,
    async page(request: Request, actor: Actor, tasks: ReviewTask[] = []) {
      if (request.method === 'POST') {
        const data = await request.formData();
        const event = data.get('notice');
        if (typeof event === 'string') await notices.markRead(actor, event);
        return new Response(null, { status: 303, headers: { Location: '/work/account/notices' } });
      }
      const unread = new URL(request.url).searchParams.get('view') === 'unread';
      const feed = await notices.feed(actor, unread);
      return Response.json({ title: 'Notices', body: String(await editorialTasks(tasks)), signedIn: true, unread,
        items: feed.map(item => ({
          id: item.id, title: item.title, topicLabel: item.topic === 'published' ? 'Published' : 'Withdrawn',
          createdAt: item.recorded_at, timeLabel: new Date(item.recorded_at).toLocaleDateString('en-US'),
          readAt: item.read_at,
        })),
      }, { headers: { 'X-Treeseed-View': 'publishing', 'Cache-Control': 'private, no-store' } });
    } };
}
