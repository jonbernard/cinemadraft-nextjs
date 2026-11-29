// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const currentUser = vi.hoisted(() => vi.fn());
vi.mock('@clerk/nextjs/server', () => ({ currentUser }));

const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

// The site's active season (admin season control), one beyond this file's
// fixture season: the state in which a league may open its next one (D131).
// `YEAR` is hoisted-safe because it is read only when the mock is called.
vi.mock('@/lib/services/season', async (real) => ({
  ...(await real<typeof import('@/lib/services/season')>()),
  getActiveYear: vi.fn(async () => YEAR + 1),
}));

import { db } from '@/lib/db';
import { leagueRepository } from '@/lib/repositories/leagues';
import { getLeagueBoard, getOpenableSeason } from '@/lib/services/draft';
import { getReturningPeople, getSeasonSetup } from '@/lib/services/season-setup';
import {
  completeDraft,
  openSeason,
  startDraft,
  updateLeagueSettings,
} from './manage-league';
import {
  addDummySeat,
  assignSeats,
  randomiseGroups,
  removeSeat,
  renameDummySeat,
  seatReturning,
} from './manage-seats';

/**
 * Running a season: the owner's yearly work.
 *
 * 🔴 Three source bugs live in this area (`PARITY.md` 4, 5 and 6), and all
 * three are the same shape — a write that does more, or checks less, than its
 * name suggests. The refusals are tested before the successes and assert the
 * database is unchanged.
 */
const TAG = 'season-actions';
const DOMAIN = '@example.test';
const YEAR = 2993;

type Fixture = Awaited<ReturnType<typeof seed>>;

async function seed() {
  const now = new Date();
  const [owner, member, stranger] = await Promise.all(
    ['owner', 'member', 'stranger'].map((role) =>
      db.user.create({
        data: {
          uuid: randomUUID(),
          email: `${TAG}-${role}-${randomUUID().slice(0, 8)}${DOMAIN}`,
          clerkId: `user_${TAG}_${role}_${randomUUID().slice(0, 8)}`,
          createdAt: now,
          updatedAt: now,
        },
        // `uuid` because `profile_feeds` is keyed by it, not by the user id.
        select: { id: true, email: true, clerkId: true, uuid: true },
      }),
    ),
  );

  const league = await db.league.create({
    data: {
      name: `${TAG} league`,
      owner: JSON.stringify([owner?.id]),
      uuid: randomUUID(),
      draftingStatus: 'pending',
      createdAt: now,
      updatedAt: now,
    },
    select: { id: true },
  });

  const seats = await Promise.all(
    [owner, member].map((user) =>
      db.draft.create({
        data: { leagueId: league.id, year: YEAR, userId: user?.id },
        select: { id: true, userId: true },
      }),
    ),
  );

  return { owner, member, stranger, league, seats };
}

function signInAs(user: { clerkId: string | null; email: string } | null | undefined) {
  if (!user) {
    currentUser.mockResolvedValue(null);
    return;
  }
  currentUser.mockResolvedValue({
    id: user.clerkId,
    emailAddresses: [{ emailAddress: user.email, verification: { status: 'verified' } }],
    firstName: null,
    lastName: null,
    imageUrl: null,
  });
}

const seatsOf = (leagueId: number) =>
  db.draft.findMany({
    where: { leagueId },
    select: {
      id: true,
      userId: true,
      year: true,
      group: true,
      order: true,
      dummyName: true,
    },
    orderBy: { id: 'asc' },
  });

async function cleanup() {
  const leagues = await db.league.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = leagues.map((league) => league.id);
  const seats = await db.draft.findMany({
    where: { leagueId: { in: ids } },
    select: { id: true },
  });
  await db.draftPick.deleteMany({
    where: { draftId: { in: seats.map((seat) => seat.id) } },
  });
  await db.draft.deleteMany({ where: { leagueId: { in: ids } } });
  await db.league.deleteMany({ where: { id: { in: ids } } });
  // 🔴 Feed rows BEFORE the users, and by uuid — `profile_feeds` is keyed by
  // `user_uuid` with no foreign key, so deleting the users first strands the
  // rows with nothing left to identify them by. `completeDraft` now writes one
  // per seated member (P12.T5 follow-up), and rows left behind break
  // `lib/db.test.ts`'s exact counts and
  // `lib/services/profile.production.test.ts` in the next run — which reads as
  // a code regression and is scratch data.
  const uuids = (
    await db.user.findMany({
      where: { email: { contains: `${TAG}-` } },
      select: { uuid: true },
    })
  ).flatMap((user) => (user.uuid == null ? [] : [user.uuid]));
  if (uuids.length > 0) {
    await db.profileFeed.deleteMany({ where: { userUuid: { in: uuids } } });
  }

  await db.user.deleteMany({ where: { email: { contains: `${TAG}-` } } });
  await db.movie.deleteMany({ where: { title: { startsWith: TAG } } });
}

let fixture: Fixture;

beforeEach(async () => {
  currentUser.mockReset();
  revalidatePath.mockClear();
  await cleanup();
  fixture = await seed();
});

afterEach(cleanup);

afterAll(async () => {
  await db.$disconnect();
});

describe('seat management — refusals', () => {
  it('a member cannot add a seat to a league they do not own', async () => {
    // Source bug 4: `verifyLeagueOwner` guards on a param that route does not
    // have, so any logged-in user could add a seat to any league.
    signInAs(fixture.member);

    const result = await addDummySeat({
      leagueId: fixture.league.id,
      year: YEAR,
      dummyName: 'Interloper',
    });

    expect(result.ok).toBe(false);
    expect(await seatsOf(fixture.league.id)).toHaveLength(2);
  });

  it('a stranger cannot remove a seat', async () => {
    // Source bug 5: `DELETE /draft/:id` authenticated but never authorised, so
    // any logged-in user could delete any seat in any league.
    signInAs(fixture.stranger);

    const result = await removeSeat({
      leagueId: fixture.league.id,
      draftId: fixture.seats[0]?.id as number,
    });

    expect(result.ok).toBe(false);
    expect(await seatsOf(fixture.league.id)).toHaveLength(2);
  });

  it('a logged-out caller cannot rearrange groups', async () => {
    signInAs(null);

    const result = await randomiseGroups({
      leagueId: fixture.league.id,
      year: YEAR,
      groupCount: 2,
    });

    expect(result.ok).toBe(false);
    expect((await seatsOf(fixture.league.id)).every((seat) => seat.group === null)).toBe(
      true,
    );
  });
});

describe('seat management', () => {
  it('seats a placeholder for someone with no account', async () => {
    // 17 of these exist in production; they are normal.
    signInAs(fixture.owner);

    const result = await addDummySeat({
      leagueId: fixture.league.id,
      year: YEAR,
      dummyName: 'Celebrity Guest',
    });

    expect(result.ok).toBe(true);
    const seats = await seatsOf(fixture.league.id);
    const dummy = seats.find((seat) => seat.dummyName === 'Celebrity Guest');
    expect(dummy?.userId).toBeNull();
  });

  it('renames a placeholder', async () => {
    signInAs(fixture.owner);
    const added = await addDummySeat({
      leagueId: fixture.league.id,
      year: YEAR,
      dummyName: 'Typo',
    });
    const draftId = (added as { data: { draftId: number } }).data.draftId;

    await renameDummySeat({ leagueId: fixture.league.id, draftId, dummyName: 'Fixed' });

    const seats = await seatsOf(fixture.league.id);
    expect(seats.find((seat) => seat.id === draftId)?.dummyName).toBe('Fixed');
  });

  it('refuses to rename a real member’s seat', async () => {
    // Their name is their own, and it is the same person in every league.
    signInAs(fixture.owner);

    const result = await renameDummySeat({
      leagueId: fixture.league.id,
      draftId: fixture.seats[1]?.id as number,
      dummyName: 'Not Their Name',
    });

    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('removes an empty seat', async () => {
    signInAs(fixture.owner);

    const result = await removeSeat({
      leagueId: fixture.league.id,
      draftId: fixture.seats[1]?.id as number,
    });

    expect(result.ok).toBe(true);
    expect(await seatsOf(fixture.league.id)).toHaveLength(1);
  });

  it('refuses to remove a seat that holds picks, which would orphan them', async () => {
    // `draft_picks` has no foreign key, so nothing cascades: the picks would
    // belong to nobody, and the board drops them while scoring keeps them.
    signInAs(fixture.owner);
    const movie = await db.movie.create({
      data: { title: `${TAG} film`, createdAt: new Date(), updatedAt: new Date() },
      select: { id: true },
    });
    await db.draftPick.create({
      data: {
        draftId: fixture.seats[1]?.id as number,
        movieId: BigInt(movie.id),
        order: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const result = await removeSeat({
      leagueId: fixture.league.id,
      draftId: fixture.seats[1]?.id as number,
    });

    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await seatsOf(fixture.league.id)).toHaveLength(2);
  });
});

describe('groups', () => {
  it('deals everyone into groups', async () => {
    signInAs(fixture.owner);

    const result = await randomiseGroups({
      leagueId: fixture.league.id,
      year: YEAR,
      groupCount: 2,
    });

    expect(result).toMatchObject({ ok: true, data: { assigned: 2 } });
    const seats = await seatsOf(fixture.league.id);
    expect(seats.every((seat) => seat.group != null && seat.order != null)).toBe(true);
  });

  it('returns the assignments it made, so the ceremony can show them', async () => {
    signInAs(fixture.owner);
    /**
     * Six seats, not the fixture's two.
     *
     * 🔴 The size is the test. With two seats dealt into two groups there are
     * only two possible outcomes, so a server that rolled a *second* time
     * before answering would return the saved layout half the time and this
     * test would pass on a coin toss. Six seats into two groups is 720
     * outcomes, so a second roll is caught ~719 times out of 720.
     */
    for (const name of ['Ada', 'Grace', 'Katherine', 'Margaret']) {
      await addDummySeat({ leagueId: fixture.league.id, year: YEAR, dummyName: name });
    }

    const result = await randomiseGroups({
      leagueId: fixture.league.id,
      year: YEAR,
      groupCount: 2,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.assignments).toHaveLength(result.data.assigned);
    // Every seat lands in exactly one group, and the groups are 1..n.
    const groups = new Set(result.data.assignments.map((entry) => entry.group));
    expect([...groups].sort()).toEqual([1, 2]);

    /**
     * 🔴 The returned assignments ARE the saved ones.
     *
     * This is the property the whole ceremony rests on: the client animates
     * what the server already wrote, so a viewer who reloads mid-animation
     * sees the same groups. A return value that merely *looked* plausible —
     * the right count, the right group numbers — would satisfy everything
     * above and still be a second, divergent roll. Comparing seat-by-seat
     * against the database is the only assertion that rules that out.
     */
    const saved = (await seatsOf(fixture.league.id))
      .map((seat) => ({ draftId: seat.id, group: seat.group, order: seat.order }))
      .sort((a, b) => a.draftId - b.draftId);
    expect([...result.data.assignments].sort((a, b) => a.draftId - b.draftId)).toEqual(
      saved,
    );
  });

  it('refuses once the draft has started', async () => {
    // Reshuffling mid-draft moves people away from picks they already made,
    // and the board reads `group` to decide which board a seat is on.
    signInAs(fixture.owner);
    await randomiseGroups({ leagueId: fixture.league.id, year: YEAR, groupCount: 1 });
    await startDraft({ leagueId: fixture.league.id, year: YEAR });

    const result = await randomiseGroups({
      leagueId: fixture.league.id,
      year: YEAR,
      groupCount: 2,
    });

    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('closes the season it leaves: its groups can no longer be re-dealt', async () => {
    // 🔴 `drafting_status` is one column for every season (D130). Opening the
    // next season sets it to `pending`, and without `seasonStatus` the season
    // just left read `pending` too, and could be re-dealt with picks in it.
    // The row is written directly: the action that writes it is P16.T4's.
    signInAs(fixture.owner);
    await db.league.update({
      where: { id: fixture.league.id },
      data: { activeYear: YEAR + 1, draftingStatus: 'pending' },
    });
    const before = await seatsOf(fixture.league.id);

    const redeal = await randomiseGroups({
      leagueId: fixture.league.id,
      year: YEAR,
      groupCount: 2,
    });

    expect(redeal.ok).toBe(false);
    expect(await seatsOf(fixture.league.id)).toEqual(before);
  });

  it('saves a layout the owner arranged by hand', async () => {
    signInAs(fixture.owner);

    await assignSeats({
      leagueId: fixture.league.id,
      assignments: [
        { draftId: fixture.seats[0]?.id as number, group: 2, order: 1 },
        { draftId: fixture.seats[1]?.id as number, group: 1, order: 1 },
      ],
    });

    const seats = await seatsOf(fixture.league.id);
    expect(seats.find((s) => s.id === fixture.seats[0]?.id)?.group).toBe(2);
    expect(seats.find((s) => s.id === fixture.seats[1]?.id)?.group).toBe(1);
  });

  it('cannot reassign a seat belonging to another league', async () => {
    // The league is in the WHERE clause, so a foreign seat id matches nothing
    // rather than being silently rewritten.
    const other = await db.league.create({
      data: {
        name: `${TAG} other`,
        owner: JSON.stringify([fixture.stranger?.id]),
        uuid: randomUUID(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      select: { id: true },
    });
    const foreign = await db.draft.create({
      data: { leagueId: other.id, year: YEAR, userId: fixture.stranger?.id },
      select: { id: true },
    });
    signInAs(fixture.owner);

    await assignSeats({
      leagueId: fixture.league.id,
      assignments: [{ draftId: foreign.id, group: 9, order: 9 }],
    });

    const untouched = await db.draft.findUnique({ where: { id: foreign.id } });
    expect(untouched?.group).toBeNull();
  });
});

describe('draft status', () => {
  it('starting the draft does not seat the owner again', async () => {
    // Source bug 6: the equivalent route inserted a `drafts` row for the
    // caller on every call, so an owner who clicked twice got two seats.
    signInAs(fixture.owner);
    await randomiseGroups({ leagueId: fixture.league.id, year: YEAR, groupCount: 1 });

    await startDraft({ leagueId: fixture.league.id, year: YEAR });
    await startDraft({ leagueId: fixture.league.id, year: YEAR });

    expect(await seatsOf(fixture.league.id)).toHaveLength(2);
    expect((await leagueRepository.findById(fixture.league.id)).draftingStatus).toBe(
      'active',
    );
  });

  it('refuses to start with everyone ungrouped', async () => {
    // `getLeagueBoard` groups by `group`; all-null collapses into one group of
    // everybody, which is not the league anyone set up.
    signInAs(fixture.owner);

    const result = await startDraft({ leagueId: fixture.league.id, year: YEAR });

    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect((await leagueRepository.findById(fixture.league.id)).draftingStatus).toBe(
      'pending',
    );
  });

  it('will not start or finish a season that is not the current one', async () => {
    // Writing `active` or `complete` for 2026 while 2027 is open would write it
    // onto 2027: the column has no year (D130).
    signInAs(fixture.owner);
    // Grouped, so the only thing between startDraft and a write is the
    // current-season check, not "set up the groups first".
    await db.draft.updateMany({
      where: { leagueId: fixture.league.id },
      data: { group: 1 },
    });
    await db.league.update({
      where: { id: fixture.league.id },
      data: { activeYear: YEAR + 1, draftingStatus: 'pending' },
    });
    const status = async () =>
      (await db.league.findUnique({ where: { id: fixture.league.id } }))?.draftingStatus;

    expect(await startDraft({ leagueId: fixture.league.id, year: YEAR })).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
    expect(await status()).toBe('pending');

    // Finishing a season that is already over is a no-op, not a write.
    expect((await completeDraft({ leagueId: fixture.league.id, year: YEAR })).ok).toBe(
      true,
    );
    expect(await status()).toBe('pending');

    // A season that has not been opened can be finished no more than started.
    expect(
      (await completeDraft({ leagueId: fixture.league.id, year: YEAR + 2 })).ok,
    ).toBe(false);
    expect(await status()).toBe('pending');
  });

  it('the board and the setup page read a finished season as finished (D130)', async () => {
    await db.league.update({
      where: { id: fixture.league.id },
      data: { activeYear: YEAR + 1, draftingStatus: 'pending' },
    });

    expect((await getLeagueBoard(fixture.league.id, YEAR)).status).toBe('complete');
    expect((await getSeasonSetup(fixture.league.id, YEAR)).status).toBe('complete');
    expect((await getLeagueBoard(fixture.league.id, YEAR + 1)).status).toBe('pending');
  });

  it('marks the draft complete', async () => {
    signInAs(fixture.owner);

    await completeDraft({ leagueId: fixture.league.id, year: YEAR });

    expect((await leagueRepository.findById(fixture.league.id)).draftingStatus).toBe(
      'complete',
    );
  });

  it('posts each seated member their roster', async () => {
    /**
     * 🔴 The capability PARITY.md carried as an italic aside for four phases.
     * Every one of the 125 feed rows in the restored production data came from
     * this write; the manual composer produced none of them. A member's profile
     * would have stayed empty after every season without it.
     */
    signInAs(fixture.owner);
    const before = await db.profileFeed.count();

    await completeDraft({ leagueId: fixture.league.id, year: YEAR });

    const posts = await db.profileFeed.findMany({
      // `uuid` is nullable in the schema; the fixture always sets one, so the
      // nulls are filtered rather than asserted away with a cast.
      where: {
        userUuid: {
          in: [fixture.owner.uuid, fixture.member.uuid].filter(
            (uuid): uuid is string => uuid != null,
          ),
        },
      },
      orderBy: { id: 'desc' },
    });

    expect(await db.profileFeed.count()).toBeGreaterThan(before);
    expect(posts.length).toBeGreaterThan(0);

    const post = posts[0];
    if (!post) throw new Error('expected a roster post');
    expect(post.message).toContain(String(YEAR));
    // 🔴 The pointer, not just the sentence. `lib/services/profile.ts` expands
    // `['draft', id]` into the member's films; a post without it renders as a
    // bare line of text and the roster — the whole point — never appears.
    expect(post.components).toMatch(/\[\s*\[\s*"draft"\s*,\s*\d+/);
    expect(post.icon).toBe('eva:calendar-fill');
  });

  it('does not post twice when the draft is finished twice', async () => {
    /**
     * 🔴 The source re-posted on every update, which is why the SAME roster
     * appears twice in the production data. A feed is the one surface where a
     * duplicate is visible forever, and pressing "Finish the draft" twice is an
     * ordinary thing to do.
     */
    signInAs(fixture.owner);

    await completeDraft({ leagueId: fixture.league.id, year: YEAR });
    const after = await db.profileFeed.count();

    await completeDraft({ leagueId: fixture.league.id, year: YEAR });

    expect(await db.profileFeed.count()).toBe(after);
  });
});

describe('settings', () => {
  it('renames a league', async () => {
    signInAs(fixture.owner);

    await updateLeagueSettings({ leagueId: fixture.league.id, name: `${TAG} renamed` });

    expect((await leagueRepository.findById(fixture.league.id)).name).toBe(
      `${TAG} renamed`,
    );
  });

  it('cannot be used to take the league', async () => {
    // Source bug 6: `PUT /league/:id` wrote req.body straight through, so a
    // request could set `owner` — the column every ownership check reads. The
    // schema here is an allowlist, so the extra field is dropped rather than
    // forwarded.
    signInAs(fixture.owner);

    await updateLeagueSettings({
      leagueId: fixture.league.id,
      name: `${TAG} still mine`,
      // @ts-expect-error deliberately passing a field the schema does not allow
      owner: JSON.stringify([fixture.stranger?.id]),
    });

    expect((await leagueRepository.findById(fixture.league.id)).ownerIds).toEqual([
      fixture.owner?.id,
    ]);
  });

  it('refuses a member changing settings', async () => {
    signInAs(fixture.member);

    const result = await updateLeagueSettings({
      leagueId: fixture.league.id,
      name: 'Hijacked',
    });

    expect(result.ok).toBe(false);
    expect((await leagueRepository.findById(fixture.league.id)).name).toBe(
      `${TAG} league`,
    );
  });
});

describe('opening a season (D131)', () => {
  it('refuses a year the site is not on, and changes nothing', async () => {
    signInAs(fixture.owner);
    const result = await openSeason({ leagueId: fixture.league.id, year: YEAR + 2 });
    expect(result.ok).toBe(false);
    expect(
      await db.draft.count({ where: { leagueId: fixture.league.id, year: YEAR + 2 } }),
    ).toBe(0);
    expect(
      (await db.league.findUnique({ where: { id: fixture.league.id } }))?.activeYear,
    ).not.toBe(YEAR + 2);
  });

  it('refuses a member who is not an owner', async () => {
    signInAs(fixture.member);
    expect((await openSeason({ leagueId: fixture.league.id, year: YEAR + 1 })).ok).toBe(
      false,
    );
    expect(
      (await db.league.findUnique({ where: { id: fixture.league.id } }))?.activeYear,
    ).not.toBe(YEAR + 1);
  });

  it('opens an empty season: nobody carries forward', async () => {
    signInAs(fixture.owner);
    const result = await openSeason({ leagueId: fixture.league.id, year: YEAR + 1 });
    expect(result).toMatchObject({ ok: true, data: { opened: true } });
    expect(
      await db.draft.count({ where: { leagueId: fixture.league.id, year: YEAR + 1 } }),
    ).toBe(0);
    expect(
      await db.league.findUnique({ where: { id: fixture.league.id } }),
    ).toMatchObject({ activeYear: YEAR + 1, draftingStatus: 'pending' });
    // The season it left is untouched: both seats, and read as finished.
    expect(
      await db.draft.count({ where: { leagueId: fixture.league.id, year: YEAR } }),
    ).toBe(2);
    expect((await getLeagueBoard(fixture.league.id, YEAR)).status).toBe('complete');
  });

  it('opening twice changes nothing the second time', async () => {
    signInAs(fixture.owner);
    await openSeason({ leagueId: fixture.league.id, year: YEAR + 1 });
    await markUnderWay();
    expect(
      await openSeason({ leagueId: fixture.league.id, year: YEAR + 1 }),
    ).toMatchObject({
      ok: true,
      data: { opened: false },
    });
    // 🔴 The second press does not reset a season that has moved on.
    expect(
      (await db.league.findUnique({ where: { id: fixture.league.id } }))?.draftingStatus,
    ).toBe('active');
  });

  it('offers the season until it is opened, and not after', async () => {
    // The league page's offer reads the same two checks the action makes. An
    // opened season has no seats yet, so the seasons list alone would keep
    // offering it; the league's active year is what withdraws it.
    signInAs(fixture.owner);
    expect(await getOpenableSeason(fixture.league.id, [YEAR])).toEqual({
      year: YEAR + 1,
      fromYear: YEAR,
    });

    await openSeason({ leagueId: fixture.league.id, year: YEAR + 1 });

    expect(await getOpenableSeason(fixture.league.id, [YEAR])).toBeNull();
  });

  /** The status a season reaches once it is under way, written directly. */
  async function markUnderWay() {
    await db.league.update({
      where: { id: fixture.league.id },
      data: { draftingStatus: 'active' },
    });
  }
});

describe('re-seating people from earlier seasons (D131)', () => {
  /**
   * The fixture's YEAR holds the owner and the member; this adds a person who
   * has not registered and a character, then opens YEAR + 1, which is empty.
   */
  async function openedWithEveryone() {
    signInAs(fixture.owner);
    await addDummySeat({ leagueId: fixture.league.id, year: YEAR, dummyName: 'Aunt Jo' });
    await addDummySeat({ leagueId: fixture.league.id, year: YEAR, dummyName: 'Neo' });
    await openSeason({ leagueId: fixture.league.id, year: YEAR + 1 });
    const seats = await seatsOf(fixture.league.id);
    const from = (match: (seat: (typeof seats)[number]) => boolean) =>
      seats.find((seat) => seat.year === YEAR && match(seat))?.id as number;
    return {
      member: from((seat) => seat.userId === fixture.member?.id),
      auntJo: from((seat) => seat.dummyName === 'Aunt Jo'),
      neo: from((seat) => seat.dummyName === 'Neo'),
    };
  }

  const nextSeason = async () =>
    (await seatsOf(fixture.league.id)).filter((seat) => seat.year === YEAR + 1);

  it('lists the members from earlier seasons, and no placeholders (D140)', async () => {
    const from = await openedWithEveryone();

    const people = await getReturningPeople(fixture.league.id, YEAR + 1);

    expect(people).toHaveLength(2);
    expect(people.every((person) => person.lastYear === YEAR)).toBe(true);
    const ids = people.map((person) => person.fromDraftId);
    expect(ids).toContain(from.member);
    expect(ids).not.toContain(from.auntJo);
    expect(ids).not.toContain(from.neo);
  });

  it('takes each member from their newest seat, and lists them once', async () => {
    // The member also played the season before, in an older seat.
    const older = await db.draft.create({
      data: { leagueId: fixture.league.id, year: YEAR - 1, userId: fixture.member?.id },
      select: { id: true },
    });
    const from = await openedWithEveryone();

    const ids = (await getReturningPeople(fixture.league.id, YEAR + 1)).map(
      (person) => person.fromDraftId,
    );

    expect(ids).toHaveLength(2);
    expect(ids).toContain(from.member);
    expect(ids).not.toContain(older.id);
  });

  it('lists only earlier seasons, never a later one', async () => {
    const later = await db.draft.create({
      data: { leagueId: fixture.league.id, year: YEAR + 2, userId: fixture.member?.id },
      select: { id: true },
    });
    const from = await openedWithEveryone();

    const ids = (await getReturningPeople(fixture.league.id, YEAR + 1)).map(
      (person) => person.fromDraftId,
    );

    expect(ids).toContain(from.member);
    expect(ids).not.toContain(later.id);
  });

  it('seats a member as themselves', async () => {
    const from = await openedWithEveryone();

    const seated = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.member,
    });

    expect(seated.ok).toBe(true);
    const rows = await db.draft.findMany({
      where: { leagueId: fixture.league.id, year: YEAR + 1 },
      select: { userId: true, dummy: true, dummyName: true },
    });
    expect(rows).toEqual([{ userId: fixture.member?.id, dummy: false, dummyName: null }]);
  });

  it('refuses a placeholder seat: "Add a character" is the only way to add one (D140)', async () => {
    const from = await openedWithEveryone();

    const character = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.neo,
    });
    const unregistered = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.auntJo,
    });

    expect(character.ok).toBe(false);
    expect(unregistered.ok).toBe(false);
    expect(await nextSeason()).toHaveLength(0);
  });

  it('refuses the same person twice, and the count does not move', async () => {
    const from = await openedWithEveryone();
    await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.member,
    });

    const again = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.member,
    });

    expect(again.ok).toBe(false);
    expect(await nextSeason()).toHaveLength(1);
  });

  it('refuses a seat from another league', async () => {
    await openedWithEveryone();
    const elsewhere = await db.league.create({
      data: {
        name: `${TAG} elsewhere`,
        owner: '[]',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      select: { id: true },
    });
    // A member's seat, so the refusal is about the league and not D140's
    // placeholder rule.
    const foreign = await db.draft.create({
      data: { leagueId: elsewhere.id, year: YEAR, userId: fixture.member?.id },
      select: { id: true },
    });

    const result = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: foreign.id,
    });

    expect(result.ok).toBe(false);
    expect(await nextSeason()).toHaveLength(0);
  });

  it('refuses a seat from the season being set up itself', async () => {
    const from = await openedWithEveryone();
    const seated = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.member,
    });
    const own = seated.ok ? seated.data.draftId : 0;

    const result = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: own,
    });

    expect(result.ok).toBe(false);
    expect(await nextSeason()).toHaveLength(1);
  });

  it('refuses once the season is no longer pending', async () => {
    const from = await openedWithEveryone();
    await db.league.update({
      where: { id: fixture.league.id },
      data: { draftingStatus: 'active' },
    });

    const result = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.member,
    });

    expect(result.ok).toBe(false);
    expect(await nextSeason()).toHaveLength(0);
  });

  it('refuses a member who is not an owner', async () => {
    const from = await openedWithEveryone();
    signInAs(fixture.member);

    const result = await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.member,
    });

    expect(result.ok).toBe(false);
    expect(await nextSeason()).toHaveLength(0);
  });

  it('drops someone from the list once they are seated', async () => {
    const from = await openedWithEveryone();
    await seatReturning({
      leagueId: fixture.league.id,
      year: YEAR + 1,
      fromDraftId: from.member,
    });

    const people = await getReturningPeople(fixture.league.id, YEAR + 1);

    expect(people).toHaveLength(1);
    expect(people.map((person) => person.fromDraftId)).not.toContain(from.member);
  });
});
