import type { Actor, publishingIdentity } from '../../../../packages/access/src/publishing-identity.ts';
import { publishingNoticeChoices } from '../../../../packages/workspace/src/publishing-notices.ts';
import type { Context } from 'cordis';
import type { NativeHandler } from '../../../../packages/sdk/src/sdk.ts';

export function noticeBrowser(origin: URL, notices: Context['publishingNotices'], identity: Awaited<ReturnType<typeof publishingIdentity>>,
  cookie: (request: Request) => string | undefined) {
  const handlers: Record<string, NativeHandler> = {
    'publishing-notice-preferences': async (request) => {
      const actor = await identity.actor(cookie(request));
      if (!actor || request.headers.get('Origin') !== origin.origin) return Response.json({ message: 'Notice preferences unavailable.' }, { status: 403 });
      const body = await request.json().catch(() => null);
      if (!Array.isArray(body?.enabledTopics)) return Response.json({ message: 'Choose valid notice topics.' }, { status: 422 });
      return Response.json(await notices.savePreferences(actor, body.enabledTopics));
    },
  };
  return { handlers, preferences: (actor: Actor) => notices.readPreferences(actor), options: publishingNoticeChoices,
    async page(request: Request, actor: Actor) {
      if (request.method === 'POST') {
        const data = await request.formData();
        const event = data.get('notice');
        if (typeof event === 'string') await notices.markRead(actor, event);
        return new Response(null, { status: 303, headers: { Location: '/work/account/notices' } });
      }
      const unread = new URL(request.url).searchParams.get('view') === 'unread';
      const feed = await notices.feed(actor, unread);
      return Response.json({ title: 'Notices', body: '', signedIn: true, unread,
        items: feed.map(item => ({
          id: item.id, title: item.title, topicLabel: item.topic === 'published' ? 'Published' : 'Withdrawn',
          createdAt: item.recorded_at.toISOString(), timeLabel: item.recorded_at.toLocaleDateString('en-US'),
          readAt: item.read_at?.toISOString() ?? null,
        })),
      }, { headers: { 'X-Treeseed-View': 'publishing', 'Cache-Control': 'private, no-store' } });
    } };
}
