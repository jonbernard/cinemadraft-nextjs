import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// Real `getCache` stays; only the CDN purge is recorded.
const dangerouslyDeleteByTag = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@vercel/functions', async (importActual) => ({
  ...(await importActual<typeof import('@vercel/functions')>()),
  dangerouslyDeleteByTag,
}));

import { db, writeTransaction } from '@/lib/db';
import { clearCacheForTests } from '@/lib/external/cache';
import { countQueries } from '@/test/query-count';
import { getDashboard } from './dashboard';
import { getLandingFacts } from './how-it-works';
import { availableSeasons, getLeaderboard } from './leaderboard';

/**
 * 🔴 **The Neon bill, as a test.** Facebook's link scraper fetches `/` every
 * few minutes and Neon suspends only after five idle ones, so a signed-out
 * home page that touched the database kept it awake all month. These pin the
 * fix: once warm, the signed-out home page costs nothing, and any write makes
 * the next read fresh.
 *
 * Runs on CI's empty database as well as the restored one — every assertion
 * is about query counts, not rows. 🔴 CI runs unit tests before
 * `seed-e2e.mjs`, so there is no season yet and `getActiveYear` throws; seat
 * a scratch one then, and remove it afterwards (the start-next-season test's
 * fix, 0b9728f).
 */
const SCRATCH_YEAR = 2979;
let scratch = false;

beforeAll(async () => {
  const active = await db.availableYear.findFirst({ where: { isActive: true } });
  if (active?.year == null) {
    await db.availableYear.create({ data: { year: SCRATCH_YEAR, isActive: true } });
    scratch = true;
  }
});

afterAll(async () => {
  if (scratch) await db.availableYear.deleteMany({ where: { year: SCRATCH_YEAR } });
});

/** Exactly what `app/(app)/page.tsx` reads for a signed-out visitor. */
async function signedOutHome() {
  const seasons = await availableSeasons();
  const year = seasons[0] ?? 2026;
  await Promise.all([getDashboard(null), getLeaderboard(year), getLandingFacts(10)]);
}

beforeEach(() => {
  dangerouslyDeleteByTag.mockClear();
  vi.stubEnv('VERCEL', '1');
  clearCacheForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the public-read cache', () => {
  it('serves a warm signed-out home page without a single query', async () => {
    const cold = await countQueries(signedOutHome);
    const warm = await countQueries(signedOutHome);

    expect(cold.queries).toBeGreaterThan(0);
    expect(warm.queries).toBe(0);
  });

  it('reads fresh after a model write through db', async () => {
    await signedOutHome();
    // Matches nothing; the operation, not the row, is what purges.
    await db.event.updateMany({ where: { id: -1 }, data: { name: 'never' } });

    const after = await countQueries(signedOutHome);
    expect(after.queries).toBeGreaterThan(0);
    expect(dangerouslyDeleteByTag).toHaveBeenCalledWith('films');
  });

  it('reads fresh after a raw write through db', async () => {
    await signedOutHome();
    await db.$executeRaw`UPDATE events SET name = name WHERE id = -1`;

    const after = await countQueries(signedOutHome);
    expect(after.queries).toBeGreaterThan(0);
    expect(dangerouslyDeleteByTag).toHaveBeenCalledWith('films');
  });

  it('does not purge on a read', async () => {
    await signedOutHome();
    await db.event.findMany({ where: { id: -1 } });
    expect(dangerouslyDeleteByTag).not.toHaveBeenCalled();

    const after = await countQueries(signedOutHome);
    expect(after.queries).toBe(0);
  });

  // 🔴 Per-user data must never be served from a shared entry.
  it('never caches a signed-in dashboard', async () => {
    await getDashboard(1);
    const again = await countQueries(() => getDashboard(1));
    expect(again.queries).toBeGreaterThan(0);
  });
});

describe('a failing CDN purge', () => {
  // The write has committed; failing the member's action would not undo it.
  it('is logged and never fails the write', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    dangerouslyDeleteByTag.mockRejectedValueOnce(new Error('cdn down'));
    try {
      await expect(
        db.event.updateMany({ where: { id: -1 }, data: { name: 'never' } }),
      ).resolves.toEqual({ count: 0 });
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('purge failed after Event.updateMany'),
        expect.any(Error),
      );
    } finally {
      error.mockRestore();
    }
  });

  it('is logged and never fails a writeTransaction', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    dangerouslyDeleteByTag.mockRejectedValue(new Error('cdn down'));
    try {
      await expect(
        writeTransaction([
          db.event.updateMany({ where: { id: -1 }, data: { name: 'x' } }),
        ]),
      ).resolves.toEqual([{ count: 0 }]);
      expect(error).toHaveBeenCalled();
    } finally {
      dangerouslyDeleteByTag.mockReset();
      dangerouslyDeleteByTag.mockImplementation(async () => {});
      error.mockRestore();
    }
  });
});

describe('writeTransaction', () => {
  // The hook purges per operation, before COMMIT. This purge is the one that
  // runs after it, so it is the one that must be last.
  it('purges after COMMIT, for an interactive callback', async () => {
    let purgedBeforeCommit = 0;
    const result = await writeTransaction(async (tx) => {
      await tx.event.updateMany({ where: { id: -1 }, data: { name: 'x' } });
      purgedBeforeCommit = dangerouslyDeleteByTag.mock.calls.length;
      return 'done';
    });
    expect(result).toBe('done');
    expect(dangerouslyDeleteByTag.mock.calls.length).toBeGreaterThan(purgedBeforeCommit);
  });

  it('purges after a batch array and returns its results', async () => {
    const result = await writeTransaction([
      db.event.updateMany({ where: { id: -1 }, data: { name: 'x' } }),
    ]);
    expect(result).toEqual([{ count: 0 }]);
    expect(dangerouslyDeleteByTag).toHaveBeenCalledWith('films');
  });

  it('purges once more than the operations inside it did', async () => {
    await writeTransaction([
      db.event.updateMany({ where: { id: -1 }, data: { name: 'x' } }),
    ]);
    // one from the operation's hook, one after COMMIT
    expect(dangerouslyDeleteByTag).toHaveBeenCalledTimes(2);
  });
});
