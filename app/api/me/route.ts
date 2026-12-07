import { AccountLinkError, getCurrentUser } from '@/lib/auth';
import { notificationRepository } from '@/lib/repositories/notifications';

/**
 * Who is signed in, for the shell.
 *
 * The shell is part of pages the CDN caches, so it cannot read the session on
 * the server; the browser asks here instead (`useViewer`). `private, no-store`
 * is what keeps one member's answer out of a shared cache.
 *
 * 🔴 `getCurrentUser()` throws `AccountLinkError` for a collided account
 * (D25). That member can still reach the public pages, so they get the
 * signed-out body rather than an error.
 */
export async function GET(): Promise<Response> {
  const user = await getCurrentUser().catch((error) => {
    if (error instanceof AccountLinkError) return null;
    throw error;
  });

  const [notifications, unreadCount] = user
    ? await Promise.all([
        notificationRepository.findByUser(user.id),
        notificationRepository.countUnreadByUser(user.id),
      ])
    : [[], 0];

  return Response.json(
    {
      isSignedIn: user != null,
      isAdmin: user?.role === 'admin',
      notifications: notifications.map((notification) => ({
        id: notification.id,
        message: notification.message,
        icon: notification.icon,
        link: notification.link,
        read: notification.read,
      })),
      unreadCount,
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
