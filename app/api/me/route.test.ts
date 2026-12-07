// @vitest-environment node

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, getCurrentUser };
});

import { AccountLinkError } from '@/lib/auth';
import { db } from '@/lib/db';

import { GET } from './route';

// `notifications.user_id` has no foreign key, so a synthetic id needs no user row.
const SYNTHETIC = 900_302;
const SIGNED_OUT = {
  isSignedIn: false,
  isAdmin: false,
  notifications: [],
  unreadCount: 0,
};

afterEach(async () => {
  getCurrentUser.mockReset();
  await db.notification.deleteMany({ where: { userId: BigInt(SYNTHETIC) } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe('GET /api/me', () => {
  it('answers signed out for nobody, and never lets a shared cache keep it', async () => {
    getCurrentUser.mockResolvedValue(null);

    const response = await GET();

    expect(await response.json()).toEqual(SIGNED_OUT);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('answers signed out for a collided account instead of throwing', async () => {
    getCurrentUser.mockRejectedValue(new AccountLinkError('clerk_collided'));

    expect(await (await GET()).json()).toEqual(SIGNED_OUT);
  });

  it('re-throws any other error', async () => {
    getCurrentUser.mockRejectedValue(new Error('boom'));

    await expect(GET()).rejects.toThrow('boom');
  });

  it("returns a signed-in member's notifications and unread count", async () => {
    const now = new Date();
    await db.notification.createMany({
      data: [
        {
          userId: BigInt(SYNTHETIC),
          message: 'unread',
          read: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          userId: BigInt(SYNTHETIC),
          message: 'read',
          read: true,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
    getCurrentUser.mockResolvedValue({ id: SYNTHETIC, role: 'admin' });

    const response = await GET();
    const body = await response.json();

    expect(body.isSignedIn).toBe(true);
    expect(body.isAdmin).toBe(true);
    expect(body.notifications).toHaveLength(2);
    expect(body.unreadCount).toBe(1);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
});
