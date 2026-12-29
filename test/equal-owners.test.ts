// The equal owners piece (server/equal-owners) on Postgres (PGlite in memory, migrated from the fixture's drizzle-kit
// migration): who may join, what deleting does in each kind of account, and what closing and leaving take. The people are
// ids here; test/equal-owners-readme.test.ts has them signed in through Clerk's middleware.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { and, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { join } from 'path';
import { equalOwners, sharedAccounts, sharedDeletions, sharedInvitations, sharedOwners, type Deleting, type EqualOwners, type EqualOwnersOptions } from '../server/equal-owners';
import { closeTestDbs, openTestDb, type Db } from '../server/postgres';
import * as schema from './fixtures/equal-owners/schema';

const { items } = schema;
type TestDb = Db<typeof schema>;

let db: TestDb;
let shared: EqualOwners<TestDb>;
let lines: string[];
let addresses: Record<string, string[]>;
const NOWHERE = '00000000-0000-4000-8000-000000000000';

const copy: EqualOwnersOptions<TestDb>['copy'] = async (tx, { from, to }) => {
  const all = await tx.select().from(items).where(eq(items.accountId, from));
  if (all.length > 0) await tx.insert(items).values(all.map((item) => ({ ...item, accountId: to })));
};
const made: EqualOwners<TestDb>[] = [];
function ownersWith(options: Partial<EqualOwnersOptions<TestDb>> = {}) {
  const one = equalOwners({
    db,
    verifiedEmailsOf: async (person) => addresses[person] ?? [],
    copy,
    eraseItems: (tx, accountId, itemIds) => tx.delete(items).where(and(eq(items.accountId, accountId), inArray(items.id, itemIds))),
    beforeClose: async () => {},
    print: (line) => lines.push(line),
    ...options,
  });
  made.push(one);
  return one;
}

beforeEach(async () => {
  lines = [];
  addresses = { ana: ['ana@example.com'], bo: ['bo@example.com'], cam: ['cam@example.com'] };
  db = await openTestDb({ schema, migrationsFolder: join(import.meta.dir, 'fixtures/equal-owners/drizzle') });
  shared = ownersWith();
});
afterEach(async () => {
  await Promise.all(made.splice(0).map((one) => one.stop()));
  await closeTestDbs();
});

const start = (deleting?: Deleting) => db.transaction((tx) => shared.start(tx, 'ana', { deleting }));
/** Everyone after ana joins, each invited by her and agreed to by those already in. */
async function accountOf(others: string[], deleting?: Deleting) {
  const account = await start(deleting);
  const owners = ['ana'];
  for (const person of others) {
    const invitation = await shared.invite(account, 'ana', `${person}@example.com`);
    for (const owner of owners.slice(1)) expect(await shared.agree(invitation!.id, owner)).toBe(true);
    expect(await shared.accept(invitation!.id, person)).toBe(account);
    owners.push(person);
  }
  return account;
}
const put = (accountId: string, person: string, id: string, words = id) =>
  db.transaction(async (tx) => {
    if (!(await shared.hold(tx, accountId, person))) return false;
    await tx.insert(items).values({ accountId, id, words, changedBy: person }).onConflictDoUpdate({ target: [items.accountId, items.id], set: { words, changedBy: person } });
    return true;
  });
const remove = (accountId: string, person: string, id: string) => db.transaction((tx) => shared.remove(tx, accountId, person, id));
const putBack = (accountId: string, person: string, id: string) => db.transaction((tx) => shared.putBack(tx, accountId, person, id));
/** What the person sees in the account: every item but those hidden from them. */
async function seen(accountId: string, person: string) {
  const hidden = new Set((await shared.deleted(accountId, person))!.map((item) => item.itemId));
  const all = await db.select().from(items).where(eq(items.accountId, accountId)).orderBy(items.id);
  return all.filter((item) => !hidden.has(item.id)).map((item) => item.words);
}
const kept = async (accountId: string) => (await db.select().from(items).where(eq(items.accountId, accountId)).orderBy(items.id)).map((item) => item.id);
/** Moves the end of what these people deleted into the past, as 30 days passing would. */
const timePasses = (...people: string[]) => db.update(sharedDeletions).set({ endsAt: sql`now() - interval '1 second'` }).where(inArray(sharedDeletions.personId, people));
const daysUntil = (iso: string) => (Date.parse(iso) - Date.now()) / 86_400_000;

describe('joining', () => {
  test('one invites, the other accepts, and both own it with nothing saying who was first', async () => {
    const account = await start();
    expect(await shared.owners(account, 'ana')).toEqual(['ana']);
    const invitation = await shared.invite(account, 'ana', ` ${'bo@example.com'.toUpperCase()} `);
    expect(invitation).toMatchObject({ email: 'bo@example.com', invitedBy: 'ana', waitingFor: [] });
    expect(daysUntil(invitation!.expiresAt)).toBeGreaterThan(6.9);
    expect(await shared.invitedTo('bo')).toEqual([{ id: invitation!.id, invitedBy: 'ana', owners: ['ana'], deleting: 'for everyone', expiresAt: invitation!.expiresAt }]);

    expect(await shared.accept(invitation!.id, 'bo')).toBe(account);
    for (const person of ['ana', 'bo']) {
      expect(await shared.owners(account, person)).toEqual(['ana', 'bo']);
      expect(await shared.accountsOf(person)).toEqual([{ id: account, deleting: 'for everyone' }]);
      expect(await put(account, person, person)).toBe(true);
    }
    expect(Object.keys((await db.select().from(sharedOwners))[0]!)).toEqual(['accountId', 'personId']);
    expect(await shared.invitedTo('bo')).toEqual([]);
    expect(await shared.accept(invitation!.id, 'bo')).toBeNull();
  });

  test('someone with another address, or with that address unverified, cannot see, accept or decline it', async () => {
    const account = await start();
    const { id } = (await shared.invite(account, 'ana', 'bo@example.com'))!;
    addresses.bo = [];
    for (const person of ['bo', 'cam', 'nobody']) {
      expect(await shared.invitedTo(person)).toEqual([]);
      expect(await shared.accept(id, person)).toBeNull();
      expect(await shared.decline(id, person)).toBe(false);
    }
    expect(await shared.owners(account, 'ana')).toEqual(['ana']);
    addresses.bo = ['bo@example.com'.toUpperCase()];
    expect(await shared.accept(id, 'bo')).toBe(account);
  });

  test('an invitation past its days, withdrawn or declined cannot be accepted, and a new one can', async () => {
    const account = await start();
    const invite = async () => (await shared.invite(account, 'ana', 'bo@example.com'))!.id;

    const old = await invite();
    await db.update(sharedInvitations).set({ expiresAt: sql`now() - interval '1 second'` });
    expect(await shared.invitedTo('bo')).toEqual([]);
    expect(await shared.invitations(account, 'ana')).toEqual([]);
    expect(await shared.accept(old, 'bo')).toBeNull();

    const withdrawn = await invite();
    expect(withdrawn).not.toBe(old);
    expect(await shared.withdraw(withdrawn, 'bo')).toBe(false);
    expect(await shared.withdraw(withdrawn, 'ana')).toBe(true);
    expect(await shared.accept(withdrawn, 'bo')).toBeNull();

    const declined = await invite();
    expect(await shared.decline(declined, 'bo')).toBe(true);
    expect(await shared.accept(declined, 'bo')).toBeNull();

    expect(await shared.accept(await invite(), 'bo')).toBe(account);
  });

  test('inviting an address again is the same invitation with its days started over', async () => {
    const account = await start();
    const first = (await shared.invite(account, 'ana', 'bo@example.com'))!;
    await db.update(sharedInvitations).set({ expiresAt: sql`now() + interval '1 day'` });
    const again = (await shared.invite(account, 'ana', 'bo@example.com'))!;
    expect(again.id).toBe(first.id);
    expect(daysUntil(again.expiresAt)).toBeGreaterThan(6.9);
    await expect(shared.invite(account, 'ana', 'bo')).rejects.toThrow('one email address');
  });

  test("a third person waits for every owner's yes, one who joined since included", async () => {
    const account = await accountOf(['bo']);
    const cam = (await shared.invite(account, 'ana', 'cam@example.com'))!;
    expect(cam.waitingFor).toEqual(['bo']);
    expect(await shared.invitedTo('cam')).toEqual([]);
    expect(await shared.accept(cam.id, 'cam')).toBeNull();
    expect(await shared.agree(cam.id, 'cam')).toBe(false);

    // Dee joins with both yeses, and cam's invitation now waits for dee as well.
    addresses.dee = ['dee@example.com'];
    const dee = (await shared.invite(account, 'bo', 'dee@example.com'))!;
    await shared.agree(dee.id, 'ana');
    expect(await shared.accept(dee.id, 'dee')).toBe(account);
    expect(await shared.agree(cam.id, 'bo')).toBe(true);
    expect((await shared.invitations(account, 'bo'))![0]!.waitingFor).toEqual(['dee']);
    expect(await shared.accept(cam.id, 'cam')).toBeNull();
    expect(await shared.agree(cam.id, 'dee')).toBe(true);
    expect(await shared.accept(cam.id, 'cam')).toBe(account);
    expect(await shared.owners(account, 'cam')).toEqual(['ana', 'bo', 'cam', 'dee']);
  });
});

describe('deleting', () => {
  test('for everyone: what one deletes is deleted for both, either puts it back, and it is erased after its days', async () => {
    const account = await accountOf(['bo']);
    await put(account, 'ana', 'bread');
    await put(account, 'ana', 'milk');
    expect(await remove(account, 'ana', 'milk')).toBe(true);
    expect(await seen(account, 'ana')).toEqual(['bread']);
    expect(await seen(account, 'bo')).toEqual(['bread']);
    const [gone] = (await shared.deleted(account, 'bo'))!;
    expect(gone).toMatchObject({ itemId: 'milk', deletedBy: 'ana' });
    expect(daysUntil(gone!.endsAt)).toBeGreaterThan(29.9);
    expect(daysUntil(gone!.endsAt)).toBeLessThanOrEqual(30);

    // The other deleting it too changes neither who did nor when it ends.
    await remove(account, 'bo', 'milk');
    expect(await shared.deleted(account, 'ana')).toEqual([gone!]);

    expect(await shared.eraseEnded()).toBe(0);
    expect(await putBack(account, 'bo', 'milk')).toBe(true);
    expect(await seen(account, 'ana')).toEqual(['bread', 'milk']);
    expect(await putBack(account, 'ana', 'milk')).toBe(false);

    await remove(account, 'bo', 'milk');
    await timePasses('bo');
    // Too late, though the clock has not come round yet.
    expect(await putBack(account, 'ana', 'milk')).toBe(false);
    expect(await shared.eraseEnded()).toBe(1);
    expect(await kept(account)).toEqual(['bread']);
    expect(await shared.deleted(account, 'ana')).toEqual([]);
    expect(await putBack(account, 'ana', 'milk')).toBe(false);
    expect(lines).toContain('equal owners: erased 1 deleted item whose time was up');
  });

  test('for yourself: it stays for the other, who is not told, and is erased only once everyone has deleted it and every one’s days are over', async () => {
    const account = await accountOf(['bo'], 'for yourself');
    await put(account, 'ana', 'drawing');
    await remove(account, 'ana', 'drawing');
    expect(await seen(account, 'ana')).toEqual([]);
    expect(await seen(account, 'bo')).toEqual(['drawing']);
    expect(await shared.deleted(account, 'bo')).toEqual([]);
    expect(await putBack(account, 'bo', 'drawing')).toBe(false);

    // Its days over, it cannot be put back, though the other has it still: that it could would say so.
    await timePasses('ana');
    expect(await shared.eraseEnded()).toBe(0);
    expect(await putBack(account, 'ana', 'drawing')).toBe(false);
    expect(await seen(account, 'bo')).toEqual(['drawing']);
    expect(await seen(account, 'ana')).toEqual([]);

    await remove(account, 'bo', 'drawing');
    expect(await shared.eraseEnded()).toBe(0);
    await timePasses('bo');
    expect(await shared.eraseEnded()).toBe(1);
    expect(await kept(account)).toEqual([]);
  });

  test('for yourself: an item put back is there again for whoever put it back', async () => {
    const account = await accountOf(['bo'], 'for yourself');
    await put(account, 'bo', 'drawing');
    await remove(account, 'ana', 'drawing');
    expect(await putBack(account, 'ana', 'drawing')).toBe(true);
    expect(await seen(account, 'ana')).toEqual(['drawing']);
  });

  test('for yourself: someone who joins finds what everyone had already deleted in their deleted items, not live again', async () => {
    const account = await accountOf(['bo'], 'for yourself');
    await put(account, 'ana', 'by both');
    await put(account, 'ana', 'by one');
    await remove(account, 'ana', 'by both');
    await remove(account, 'bo', 'by both');
    await remove(account, 'ana', 'by one');
    const cam = (await shared.invite(account, 'ana', 'cam@example.com'))!;
    await shared.agree(cam.id, 'bo');
    await shared.accept(cam.id, 'cam');
    expect(await seen(account, 'cam')).toEqual(['by one']);
    expect((await shared.deleted(account, 'cam'))!.map((item) => item.itemId)).toEqual(['by both']);
    await timePasses('ana', 'bo', 'cam');
    expect(await shared.eraseEnded()).toBe(1);
    expect(await kept(account)).toEqual(['by one']);
  });

  test('erasing that fails is written, is tried again at the next run, and the other accounts still have theirs erased', async () => {
    const [bad, good] = [await start(), await start()];
    for (const account of [bad, good]) {
      await put(account, 'ana', 'milk');
      await remove(account, 'ana', 'milk');
    }
    await timePasses('ana');
    const failing = ownersWith({
      eraseItems: async (tx, accountId) => {
        await tx.delete(items).where(eq(items.accountId, accountId));
        if (accountId === bad) throw new Error('no disk');
      },
    });
    expect(await failing.eraseEnded()).toBe(1);
    expect(await kept(good)).toEqual([]);
    expect(await kept(bad)).toEqual(['milk']);
    expect(lines.filter((line) => line.includes(`${bad} failed: Error: no disk`))).toHaveLength(1);
    // The next run tries it again.
    expect(await shared.eraseEnded()).toBe(1);
    expect(await kept(bad)).toEqual([]);
  });

  test('erasing whose query fails is written by the account, the code and the query', async () => {
    const account = await start();
    await put(account, 'ana', 'milk');
    await remove(account, 'ana', 'milk');
    await timePasses('ana');
    const failing = ownersWith({ eraseItems: (tx) => tx.execute(sql`select ${'dinner at seven'}::int`) });
    expect(await failing.eraseEnded()).toBe(0);
    expect(lines.find((line) => line.includes('failed:'))).toStartWith(`equal owners: erasing deleted items of account ${account} failed: a database query failed (22P02)\nselect $1::int\n`);
    expect(lines.join('\n')).not.toContain('dinner');
  });
});

describe('closing', () => {
  test('one yes does not close an account, every yes does, and a yes can be taken back', async () => {
    const account = await accountOf(['bo']);
    await put(account, 'ana', 'milk');
    expect(await shared.close(account, 'ana')).toBe('waiting');
    expect(await shared.close(account, 'ana')).toBe('waiting');
    expect(await shared.closing(account, 'bo')).toEqual(['ana']);
    expect(await shared.keepOpen(account, 'ana')).toBe(true);
    expect(await shared.close(account, 'bo')).toBe('waiting');
    expect(await kept(account)).toEqual(['milk']);
    expect(await shared.close(account, 'ana')).toBe('closed');
    expect(await kept(account)).toEqual([]);
    expect(await shared.accountsOf('bo')).toEqual([]);
    expect(await db.select().from(sharedAccounts)).toEqual([]);
  });

  test('the only owner closes it alone', async () => {
    expect(await shared.close(await start(), 'ana')).toBe('closed');
  });

  test('what closing needs first failing keeps the account open with everything in it, and it can be tried again', async () => {
    const account = await accountOf(['bo']);
    await put(account, 'ana', 'milk');
    let isDown = true;
    const paid = ownersWith({ beforeClose: async () => { if (isDown) throw new Error('the plan could not be ended'); } });
    await paid.close(account, 'ana');
    await expect(paid.close(account, 'bo')).rejects.toThrow('the plan could not be ended');
    expect(await kept(account)).toEqual(['milk']);
    expect(await paid.closing(account, 'ana')).toEqual(['ana']);
    isDown = false;
    expect(await paid.close(account, 'bo')).toBe('closed');
  });

  test('someone leaving or joining clears a half-agreed close', async () => {
    const account = await accountOf(['bo', 'cam']);
    await shared.close(account, 'ana');
    await shared.close(account, 'bo');
    await shared.leave(account, 'cam');
    expect(await shared.closing(account, 'ana')).toEqual([]);
    expect(await shared.close(account, 'ana')).toBe('waiting');
    const cam = (await shared.invite(account, 'ana', 'cam@example.com'))!;
    await shared.agree(cam.id, 'bo');
    await shared.accept(cam.id, 'cam');
    expect(await shared.closing(account, 'ana')).toEqual([]);
  });
});

describe('leaving', () => {
  for (const [leaver, stays] of [['ana', 'bo'], ['bo', 'ana']] as const) {
    test(`${leaver} leaves with everything, deleted items included, and later changes on one side never reach the other`, async () => {
      const account = await accountOf(['bo']);
      for (const item of ['bread', 'milk', 'tea']) await put(account, 'ana', item);
      await remove(account, stays, 'milk');
      const left = await shared.leave(account, leaver);
      if (left === null || left === 'alone') throw new Error('did not leave');
      expect(await shared.owners(left.copy, leaver)).toEqual([leaver]);
      expect(await shared.owners(account, stays)).toEqual([stays]);
      expect(await seen(left.copy, leaver)).toEqual(['bread', 'tea']);
      expect(await putBack(left.copy, leaver, 'milk')).toBe(true);
      expect(await seen(left.copy, leaver)).toEqual(['bread', 'milk', 'tea']);
      expect(await seen(account, stays)).toEqual(['bread', 'tea']);

      await put(account, stays, 'bread', 'rolls');
      await put(left.copy, leaver, 'tea', 'coffee');
      expect(await shared.close(account, stays)).toBe('closed');
      expect(await seen(left.copy, leaver)).toEqual(['bread', 'milk', 'coffee']);
    });
  }

  test('someone who left can no longer read, write or decide anything', async () => {
    const account = await accountOf(['bo']);
    await put(account, 'ana', 'milk');
    await shared.leave(account, 'bo');
    expect(await shared.owns(account, 'bo')).toBe(false);
    expect(await put(account, 'bo', 'milk', 'gone')).toBe(false);
    expect(await remove(account, 'bo', 'milk')).toBe(false);
    expect(await putBack(account, 'bo', 'milk')).toBe(false);
    for (const answer of [shared.owners, shared.deleted, shared.invitations, shared.closing, shared.close, shared.leave]) expect(await answer(account, 'bo')).toBeNull();
    expect(await shared.keepOpen(account, 'bo')).toBe(false);
    expect(await shared.invite(account, 'bo', 'cam@example.com')).toBeNull();
    expect(await seen(account, 'ana')).toEqual(['milk']);
  });

  test('for yourself: the leaver takes what the other deleted, and what only the leaver kept goes from the account', async () => {
    const account = await accountOf(['bo'], 'for yourself');
    await put(account, 'ana', 'kept by bo');
    await put(account, 'ana', 'kept by ana');
    await remove(account, 'ana', 'kept by bo');
    await remove(account, 'bo', 'kept by ana');
    const left = await shared.leave(account, 'bo');
    if (left === null || left === 'alone') throw new Error('did not leave');
    expect(await shared.accountsOf('bo')).toEqual([{ id: left.copy, deleting: 'for yourself' }]);
    expect(await seen(left.copy, 'bo')).toEqual(['kept by bo']);
    expect(await seen(account, 'ana')).toEqual(['kept by ana']);
    await timePasses('ana', 'bo');
    expect(await shared.eraseEnded()).toBe(2);
    expect(await kept(account)).toEqual(['kept by ana']);
    expect(await kept(left.copy)).toEqual(['kept by bo']);
  });

  test('a copy that gives items new ids keeps what was deleted deleted', async () => {
    const account = await accountOf(['bo']);
    await put(account, 'ana', 'bread');
    await put(account, 'ana', 'milk');
    await remove(account, 'ana', 'milk');
    const renaming = ownersWith({
      copy: async (tx, { from, to }) => {
        const all = await tx.select().from(items).where(eq(items.accountId, from));
        await tx.insert(items).values(all.map((item) => ({ ...item, accountId: to, id: `new ${item.id}` })));
        return new Map(all.map((item) => [item.id, `new ${item.id}`]));
      },
    });
    const left = await renaming.leave(account, 'bo');
    if (left === null || left === 'alone') throw new Error('did not leave');
    expect(await seen(left.copy, 'bo')).toEqual(['bread']);
    expect((await shared.deleted(left.copy, 'bo'))!.map((item) => item.itemId)).toEqual(['new milk']);
  });

  test('a copy that fails leaves both as owners and nothing changed', async () => {
    const account = await accountOf(['bo']);
    await put(account, 'ana', 'milk');
    const failing = ownersWith({ copy: async (tx, leaving) => { await copy(tx, leaving); throw new Error('halfway'); } });
    await expect(failing.leave(account, 'bo')).rejects.toThrow('halfway');
    expect(await shared.owners(account, 'ana')).toEqual(['ana', 'bo']);
    expect(await shared.accountsOf('bo')).toHaveLength(1);
    expect(await db.select().from(items)).toHaveLength(1);
  });

  test('the only owner cannot leave, only close it', async () => {
    const account = await start();
    expect(await shared.leave(account, 'ana')).toBe('alone');
    expect(await shared.owns(account, 'ana')).toBe(true);
  });
});

test('an account with more deleted than one statement holds is left with all of it, joined and erased', async () => {
  // Postgres takes at most 65,535 values in a statement: 17,000 deletions of four each are more.
  const many = 17_000;
  const account = await accountOf(['bo'], 'for yourself');
  await db.execute(sql`insert into items (account_id, id, words, changed_by) select ${account}, 'item ' || n, 'w', 'ana' from generate_series(1, ${many}) n`);
  await db.execute(sql`insert into shared_deletions (account_id, item_id, person_id, ends_at) select ${account}, 'item ' || n, person, now() + interval '30 days' from generate_series(1, ${many}) n, unnest(array['ana', 'bo']) person`);
  const cam = (await shared.invite(account, 'ana', 'cam@example.com'))!;
  await shared.agree(cam.id, 'bo');
  await shared.accept(cam.id, 'cam');
  expect(await shared.deleted(account, 'cam')).toHaveLength(many);
  const inOne = ownersWith({
    copy: (tx, { from, to }) => tx.insert(items).select(tx.select({ ...getTableColumns(items), accountId: sql<string>`${to}::uuid`.as('account_id') }).from(items).where(eq(items.accountId, from))).then(() => {}),
  });
  const left = await inOne.leave(account, 'cam');
  if (left === null || left === 'alone') throw new Error('did not leave');
  expect(await shared.deleted(left.copy, 'cam')).toHaveLength(many);
  await timePasses('ana', 'bo', 'cam');
  expect(await shared.eraseEnded()).toBe(2 * many);
  expect(await db.$count(items)).toBe(0);
}, 15_000);

describe('three owners', () => {
  test('two yeses do not close the account, nothing removes the third, and when one leaves the other two carry on together', async () => {
    const account = await accountOf(['bo', 'cam']);
    await put(account, 'cam', 'milk');
    await remove(account, 'bo', 'milk');
    expect(await seen(account, 'cam')).toEqual([]);
    expect(await putBack(account, 'cam', 'milk')).toBe(true);
    await shared.close(account, 'ana');
    expect(await shared.close(account, 'bo')).toBe('waiting');
    expect(await shared.owners(account, 'cam')).toEqual(['ana', 'bo', 'cam']);
    // Every change there is, by name: a way to remove another owner would have to be one of them.
    expect(Object.keys(shared).sort()).toEqual(
      ['accept', 'accountsOf', 'agree', 'close', 'closing', 'decline', 'deleted', 'eraseEnded', 'hold', 'invitations', 'invite', 'invitedTo', 'keepOpen', 'leave', 'owners', 'owns', 'putBack', 'remove', 'start', 'stop', 'withdraw'],
    );

    const left = await shared.leave(account, 'cam');
    if (left === null || left === 'alone') throw new Error('did not leave');
    expect(await seen(left.copy, 'cam')).toEqual(['milk']);
    expect(await shared.owners(account, 'ana')).toEqual(['ana', 'bo']);
    await put(account, 'ana', 'tea');
    expect(await seen(account, 'bo')).toEqual(['milk', 'tea']);
    expect(await seen(left.copy, 'cam')).toEqual(['milk']);
  });

  test('when one of three stops answering, another leaves with a copy and invites the third into it', async () => {
    const account = await accountOf(['bo', 'cam']);
    await put(account, 'ana', 'milk');
    const left = await shared.leave(account, 'ana');
    if (left === null || left === 'alone') throw new Error('did not leave');
    const bo = (await shared.invite(left.copy, 'ana', 'bo@example.com'))!;
    expect(await shared.accept(bo.id, 'bo')).toBe(left.copy);
    await shared.leave(account, 'bo');
    expect(await shared.owners(left.copy, 'bo')).toEqual(['ana', 'bo']);
    expect(await seen(left.copy, 'bo')).toEqual(['milk']);
    expect(await seen(account, 'cam')).toEqual(['milk']);
  });

  test('for yourself: an item is erased only once all three have deleted it', async () => {
    const account = await accountOf(['bo', 'cam'], 'for yourself');
    await put(account, 'ana', 'drawing');
    await remove(account, 'ana', 'drawing');
    await remove(account, 'bo', 'drawing');
    await timePasses('ana', 'bo');
    expect(await shared.eraseEnded()).toBe(0);
    expect(await seen(account, 'cam')).toEqual(['drawing']);
    await remove(account, 'cam', 'drawing');
    await timePasses('cam');
    expect(await shared.eraseEnded()).toBe(1);
  });
});

test('an id that is not one, and an account that is not there, answer as an account of someone else’s does', async () => {
  for (const id of ['not-an-id', NOWHERE]) {
    expect(await shared.owns(id, 'ana')).toBe(false);
    for (const answer of [shared.owners, shared.deleted, shared.invitations, shared.closing, shared.close, shared.leave]) expect(await answer(id, 'ana')).toBeNull();
    expect(await put(id, 'ana', 'milk')).toBe(false);
    expect(await remove(id, 'ana', 'milk')).toBe(false);
    expect(await shared.accept(id, 'ana')).toBeNull();
    expect(await shared.agree(id, 'ana')).toBe(false);
  }
});

test('every question about an account can be asked inside a transaction, which on PGlite has the only connection', async () => {
  const account = await accountOf(['bo']);
  const answers = await db.transaction(async (tx) => {
    await shared.hold(tx, account, 'ana');
    await shared.remove(tx, account, 'ana', 'milk');
    return {
      owns: await shared.owns(account, 'ana', tx),
      accounts: (await shared.accountsOf('ana', tx)).length,
      owners: await shared.owners(account, 'ana', tx),
      invitations: await shared.invitations(account, 'ana', tx),
      deleted: (await shared.deleted(account, 'ana', tx))!.map((item) => item.itemId),
      closing: await shared.closing(account, 'ana', tx),
    };
  });
  expect(answers).toEqual({ owns: true, accounts: 1, owners: ['ana', 'bo'], invitations: [], deleted: ['milk'], closing: [] });
});

// PGlite runs one transaction at a time, so two changes at once cannot be raced here; what is held is that each locks the
// account's row before it reads or changes anything else of it.
test('every change to an account locks it before anything else', async () => {
  const account = await accountOf(['bo']);
  const invitation = (await shared.invite(account, 'ana', 'cam@example.com'))!;
  await put(account, 'ana', 'milk');
  await remove(account, 'ana', 'milk');
  await timePasses('ana');
  const asked: string[] = [];
  // Each transaction's own queries, written down as PGlite is given them.
  const client = (db as unknown as { $client: PGlite }).$client;
  const transaction = client.transaction.bind(client);
  client.transaction = ((work: (tx: Transaction) => Promise<unknown>) =>
    transaction((tx) => {
      const query = tx.query.bind(tx);
      tx.query = ((text: string, ...rest: []) => (asked.push(text), query(text, ...rest))) as typeof tx.query;
      return work(tx);
    })) as typeof client.transaction;
  const isLock = (query: string) => query.includes('from "shared_accounts"') && query.endsWith('for update');
  const changes: Record<string, () => Promise<unknown>> = {
    erase: () => shared.eraseEnded(),
    hold: () => put(account, 'ana', 'tea'),
    remove: () => remove(account, 'ana', 'tea'),
    putBack: () => putBack(account, 'ana', 'tea'),
    invite: () => shared.invite(account, 'ana', 'dee@example.com'),
    agree: () => shared.agree(invitation.id, 'bo'),
    accept: () => shared.accept(invitation.id, 'cam'),
    keepOpen: () => shared.keepOpen(account, 'ana'),
    leave: () => shared.leave(account, 'cam'),
    close: () => shared.close(account, 'ana'),
  };
  for (const [name, change] of Object.entries(changes)) {
    asked.length = 0;
    await change();
    // Which account an invitation is to is read before the lock, and the invitation again after it.
    const [first] = asked.filter((query) => !query.startsWith('select "account_id" from "shared_invitations"'));
    expect({ name, isLock: first !== undefined && isLock(first) }).toEqual({ name, isLock: true });
  }
});
