/*
 * Several people who own one account as equals (app-kit/server/equal-owners), each with their own sign-in. An owner
 * invites and another person accepts; no owner can remove another; closing the account takes every owner's yes; and
 * whoever leaves takes a full copy. What is in the account is the app's: this piece knows only who owns it, who is
 * invited and what is deleted, and asks the app for the three things it cannot do, copying, erasing and what closing
 * needs first.
 *
 * Everything that changes an account first locks its row (`for update`) until its transaction ends, so two changes to one
 * account never interleave: what is read after the lock is what the change before it left. The app's own writes take the
 * same lock through `hold`, so a write is either in the copy a leaver takes or refused to them.
 */
import { and, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { every } from '../every';
import { sharedAccounts, sharedDeletions, sharedInvitations, sharedOwners, type Deleting } from './table';

export { DELETING, sharedAccounts, sharedDeletions, sharedInvitations, sharedOwners, type Deleting } from './table';

/** How long an invitation can be accepted, in days. */
export const INVITATION_DAYS = 7;
/** How long a deleted item can be put back, in days, unless the app sets its own. */
export const KEEP_DAYS = 30;
/** How often the clock looks for deleted items whose time is up. */
export const ERASE_CLOCK_MS = 60 * 60_000;

/**
 * The most rows written, or items handed to `eraseItems`, in one go: Postgres takes at most 65,535 values in one statement,
 * which an account with years in it would pass.
 */
const BATCH = 1000;

/** A Drizzle database on Postgres, as app-kit/server/postgres opens it, with the app's own schema, which the kit never reads. */
type AnyDb = PgDatabase<PgQueryResultHKT, any>;

/** The transaction the database gives. */
export type TransactionOf<TDb extends AnyDb> = Parameters<Parameters<TDb['transaction']>[0]>[0];

export type EqualOwnersOptions<TDb extends AnyDb> = {
  db: TDb;
  /**
   * A person's email addresses the sign-in provider has verified: `clerkVerifiedEmails` from
   * `app-kit/authentication/clerk/server`, or the app's own reader. Only someone with the invited address, verified, sees or
   * accepts an invitation.
   */
  verifiedEmailsOf: (personId: string) => Promise<string[]>;
  /**
   * Copies everything in the account `from` into the new account `to`, for the owner who is leaving, deleted items
   * included, since they can still be put back. It is best done as one `insert ... select` a table, which no account is too
   * large for. An app whose items cannot keep their ids in the copy gives back each
   * item's new id by its old one, so what was deleted stays deleted. If it throws, nobody has left.
   */
  copy: (tx: TransactionOf<TDb>, leaving: { from: string; to: string; personId: string }) => Promise<ReadonlyMap<string, string> | void>;
  /** Erases these items of the account for good, at most a thousand at a time: their time is up. */
  eraseItems: (tx: TransactionOf<TDb>, accountId: string, itemIds: string[]) => Promise<unknown>;
  /**
   * What has to be done before an account every owner agreed to close is erased, such as ending its paid plan. If it
   * throws, the account stays open and the last yes is not recorded, so that person can try again: doing it twice must be
   * harmless.
   */
  beforeClose: (tx: TransactionOf<TDb>, accountId: string) => Promise<unknown>;
  /** How long a deleted item can be put back, KEEP_DAYS (30) unless given. */
  keepDays?: number;
  /** How often the clock erases what has had its time, ERASE_CLOCK_MS (an hour) unless given. */
  clockMs?: number;
  /** Where the lines go, console.log unless given, as the server's other lines. */
  print?: (line: string) => void;
};

/** An invitation as the owners see it. */
export type SentInvitation = {
  id: string;
  email: string;
  invitedBy: string;
  /** The owners who have not agreed yet. While there is one, the invited person does not see it. */
  waitingFor: string[];
  expiresAt: string;
};

/** An invitation as the invited person sees it. */
export type ReceivedInvitation = {
  id: string;
  invitedBy: string;
  /** Everyone who owns the account now. */
  owners: string[];
  /** What deleting does in it, for the app to say before they accept. */
  deleting: Deleting;
  expiresAt: string;
};

/** An item that is deleted as one owner sees it. */
export type DeletedItem = {
  itemId: string;
  deletedBy: string;
  /** Until when it can be put back. Past it, the item stays hidden until it is erased. */
  endsAt: string;
};

/**
 * Every question about an account answers null, and every change to one null or false, for someone who does not own it, as
 * for an account that is not there. A question asked inside a transaction is given it, as its last argument: asked of the
 * database instead, it waits for a second connection, which on PGlite never comes, since it has one.
 */
export type EqualOwners<TDb extends AnyDb> = {
  /** Starts an account with one owner and gives its id. `deleting` is 'for everyone' unless given, and never changes. */
  start: (tx: TransactionOf<TDb>, personId: string, options?: { deleting?: Deleting }) => Promise<string>;
  /** Whether a person owns an account, for the app's reads. */
  owns: (accountId: string, personId: string, tx?: TransactionOf<TDb>) => Promise<boolean>;
  /** Whether a person owns an account, for the app's writes: called first in the write's transaction, it holds the account until that ends. */
  hold: (tx: TransactionOf<TDb>, accountId: string, personId: string) => Promise<boolean>;
  /** The accounts a person owns. */
  accountsOf: (personId: string, tx?: TransactionOf<TDb>) => Promise<{ id: string; deleting: Deleting }[]>;
  /** Everyone who owns an account, in no order that says who came first. */
  owners: (accountId: string, personId: string, tx?: TransactionOf<TDb>) => Promise<string[] | null>;

  /** Invites an address, for INVITATION_DAYS. Inviting it again starts those days over. Throws a RangeError for what is not an address. */
  invite: (accountId: string, personId: string, email: string) => Promise<SentInvitation | null>;
  /** The account's open invitations. */
  invitations: (accountId: string, personId: string, tx?: TransactionOf<TDb>) => Promise<SentInvitation[] | null>;
  /** An owner's yes to an invitation another owner sent. */
  agree: (invitationId: string, personId: string) => Promise<boolean>;
  /** Takes an invitation back, whoever sent it. */
  withdraw: (invitationId: string, personId: string) => Promise<boolean>;
  /** The invitations a person can accept: to an address of theirs, and agreed to by every owner. */
  invitedTo: (personId: string) => Promise<ReceivedInvitation[]>;
  /** Makes the person an owner and gives the account's id; null when it is not an invitation they can accept. */
  accept: (invitationId: string, personId: string) => Promise<string | null>;
  decline: (invitationId: string, personId: string) => Promise<boolean>;

  /**
   * Marks an item deleted, in the app's own transaction, which first checks that the item is there: the mark would hide one
   * made later under the same id. Deleting it again does not start its days over.
   */
  remove: (tx: TransactionOf<TDb>, accountId: string, personId: string, itemId: string) => Promise<boolean>;
  /** Puts a deleted item back, until its days are over. False when it is not deleted for this person, or it is too late. */
  putBack: (tx: TransactionOf<TDb>, accountId: string, personId: string, itemId: string) => Promise<boolean>;
  /** Every item the app hides from this person as deleted. */
  deleted: (accountId: string, personId: string, tx?: TransactionOf<TDb>) => Promise<DeletedItem[] | null>;

  /** An owner's yes to closing the account: 'closed', and all of it erased, once every owner has said it. */
  close: (accountId: string, personId: string) => Promise<'waiting' | 'closed' | null>;
  /** Takes that yes back. */
  keepOpen: (accountId: string, personId: string) => Promise<boolean>;
  /** The owners who have agreed to close the account. */
  closing: (accountId: string, personId: string, tx?: TransactionOf<TDb>) => Promise<string[] | null>;
  /** Leaves, and gives the id of a new account, theirs alone, with a copy of everything. 'alone' for the only owner, who closes it instead. */
  leave: (accountId: string, personId: string) => Promise<{ copy: string } | 'alone' | null>;

  /** Erases every deleted item whose time is up; the clock runs it. Gives how many it erased. */
  eraseEnded: () => Promise<number>;
  /** Stops the clock, waiting for a run in progress, for `listen`'s onStop. */
  stop: () => Promise<void>;
};

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Postgres refuses to compare a uuid with anything else, so an address made up by hand would fail rather than find nothing. */
const isId = (value: string) => UUID.test(value);

const plainEmail = (email: string) => email.trim().toLowerCase();

const daysFromNow = (days: number) => sql`now() + make_interval(secs => ${days * 86_400})`;

/**
 * The items whose time is up: deleted for everyone and past its days, or deleted for themselves by every owner there is
 * now, each past theirs.
 */
const timeIsUp = sql`${sharedDeletions.endsAt} <= now() and (
  exists (select 1 from ${sharedAccounts} a where a.id = ${sharedDeletions.accountId} and a.deleting = 'for everyone')
  or not exists (
    select 1 from ${sharedOwners} o where o.account_id = ${sharedDeletions.accountId} and not exists (
      select 1 from ${sharedDeletions} d
      where d.account_id = o.account_id and d.person_id = o.person_id and d.item_id = ${sharedDeletions.itemId} and d.ends_at <= now()
    )
  )
)`;

export function equalOwners<TDb extends AnyDb>({
  db,
  verifiedEmailsOf,
  copy,
  eraseItems,
  beforeClose,
  keepDays = KEEP_DAYS,
  clockMs = ERASE_CLOCK_MS,
  print = console.log,
}: EqualOwnersOptions<TDb>): EqualOwners<TDb> {
  if (!(keepDays > 0)) throw new RangeError(`equal owners: keepDays must be above 0, not ${keepDays}`);
  type Tx = TransactionOf<TDb>;
  type Account = typeof sharedAccounts.$inferSelect & { owners: string[] };
  // The transaction type the app's steps take; Drizzle's own is the same object, typed for the app's schema.
  const transaction = <T>(work: (tx: Tx) => Promise<T>): Promise<T> => db.transaction((tx) => work(tx as Tx));

  const ownersOf = async (on: TDb | Tx, accountId: string): Promise<string[]> => {
    const rows = await on.select({ personId: sharedOwners.personId }).from(sharedOwners).where(eq(sharedOwners.accountId, accountId)).orderBy(sharedOwners.personId);
    return rows.map(({ personId }) => personId);
  };

  /** Locks the account until the transaction ends, then reads it and its owners, as the change before this one left them. */
  const lock = async (tx: Tx, accountId: string): Promise<Account | null> => {
    if (!isId(accountId)) return null;
    const [account] = await tx.select().from(sharedAccounts).where(eq(sharedAccounts.id, accountId)).for('update');
    return account ? { ...account, owners: await ownersOf(tx, accountId) } : null;
  };
  /** The same, for one of its owners alone. */
  const lockAs = async (tx: Tx, accountId: string, personId: string): Promise<Account | null> => {
    const account = await lock(tx, accountId);
    return account?.owners.includes(personId) ? account : null;
  };

  const insertDeletions = async (tx: Tx, rows: (typeof sharedDeletions.$inferInsert)[]) => {
    for (let at = 0; at < rows.length; at += BATCH) await tx.insert(sharedDeletions).values(rows.slice(at, at + BATCH));
  };

  const start: EqualOwners<TDb>['start'] = async (tx, personId, { deleting = 'for everyone' } = {}) => {
    if (!personId) throw new Error('equal owners: an account starts with a person');
    const [account] = await tx.insert(sharedAccounts).values({ deleting }).returning({ id: sharedAccounts.id });
    await tx.insert(sharedOwners).values({ accountId: account!.id, personId });
    return account!.id;
  };

  const owns: EqualOwners<TDb>['owns'] = async (accountId, personId, tx) => {
    if (!isId(accountId)) return false;
    const found = await (tx ?? db).select({ personId: sharedOwners.personId }).from(sharedOwners).where(and(eq(sharedOwners.accountId, accountId), eq(sharedOwners.personId, personId)));
    return found.length > 0;
  };

  const hold: EqualOwners<TDb>['hold'] = async (tx, accountId, personId) => (await lockAs(tx, accountId, personId)) !== null;

  const accountsOf: EqualOwners<TDb>['accountsOf'] = (personId, tx) =>
    (tx ?? db)
      .select({ id: sharedAccounts.id, deleting: sharedAccounts.deleting })
      .from(sharedOwners)
      .innerJoin(sharedAccounts, eq(sharedAccounts.id, sharedOwners.accountId))
      .where(eq(sharedOwners.personId, personId))
      .orderBy(sharedAccounts.id);

  const owners: EqualOwners<TDb>['owners'] = async (accountId, personId, tx) => {
    if (!isId(accountId)) return null;
    const all = await ownersOf(tx ?? db, accountId);
    return all.includes(personId) ? all : null;
  };

  const sent = (invitation: typeof sharedInvitations.$inferSelect, everyone: string[]): SentInvitation => ({
    id: invitation.id,
    email: invitation.email,
    invitedBy: invitation.invitedBy,
    waitingFor: everyone.filter((owner) => !invitation.agreed.includes(owner)),
    expiresAt: invitation.expiresAt.toISOString(),
  });

  const invite: EqualOwners<TDb>['invite'] = async (accountId, personId, typed) => {
    // What a request's body holds is only said to be text.
    const email = typeof typed === 'string' ? plainEmail(typed) : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new RangeError('equal owners: an invitation goes to one email address');
    return transaction(async (tx) => {
      const account = await lockAs(tx, accountId, personId);
      if (!account) return null;
      // One that ran out goes first, with the yeses it had: a new invitation is agreed to anew.
      await tx.delete(sharedInvitations).where(and(eq(sharedInvitations.accountId, accountId), lte(sharedInvitations.expiresAt, sql`now()`)));
      const expiresAt = daysFromNow(INVITATION_DAYS);
      const [open] = await tx.select().from(sharedInvitations).where(and(eq(sharedInvitations.accountId, accountId), eq(sharedInvitations.email, email)));
      const [invitation] = open
        ? await tx.update(sharedInvitations).set({ agreed: [...new Set([...open.agreed, personId])], expiresAt }).where(eq(sharedInvitations.id, open.id)).returning()
        : await tx.insert(sharedInvitations).values({ accountId, email, invitedBy: personId, agreed: [personId], expiresAt }).returning();
      return sent(invitation!, account.owners);
    });
  };

  const invitations: EqualOwners<TDb>['invitations'] = async (accountId, personId, tx) => {
    const everyone = await owners(accountId, personId, tx);
    if (!everyone) return null;
    const open = await (tx ?? db)
      .select()
      .from(sharedInvitations)
      .where(and(eq(sharedInvitations.accountId, accountId), gt(sharedInvitations.expiresAt, sql`now()`)))
      .orderBy(sharedInvitations.email);
    return open.map((invitation) => sent(invitation, everyone));
  };

  /** Runs a change to an open invitation with its account locked, both read after the lock; null when it is not open. */
  const withInvitation = async <T>(
    invitationId: string,
    change: (tx: Tx, invitation: typeof sharedInvitations.$inferSelect, account: Account) => Promise<T>,
  ): Promise<T | null> => {
    if (!isId(invitationId)) return null;
    return transaction(async (tx) => {
      const [named] = await tx.select({ accountId: sharedInvitations.accountId }).from(sharedInvitations).where(eq(sharedInvitations.id, invitationId));
      const account = named ? await lock(tx, named.accountId) : null;
      if (!account) return null;
      const [invitation] = await tx.select().from(sharedInvitations).where(and(eq(sharedInvitations.id, invitationId), gt(sharedInvitations.expiresAt, sql`now()`)));
      return invitation ? change(tx, invitation, account) : null;
    });
  };
  const forget = (tx: Tx, invitationId: string) => tx.delete(sharedInvitations).where(eq(sharedInvitations.id, invitationId));

  const agree: EqualOwners<TDb>['agree'] = async (invitationId, personId) =>
    (await withInvitation(invitationId, async (tx, invitation, account) => {
      if (!account.owners.includes(personId)) return false;
      await tx.update(sharedInvitations).set({ agreed: [...new Set([...invitation.agreed, personId])] }).where(eq(sharedInvitations.id, invitationId));
      return true;
    })) ?? false;

  const withdraw: EqualOwners<TDb>['withdraw'] = async (invitationId, personId) =>
    (await withInvitation(invitationId, async (tx, _, account) => {
      if (!account.owners.includes(personId)) return false;
      await forget(tx, invitationId);
      return true;
    })) ?? false;

  const addressesOf = async (personId: string) => (await verifiedEmailsOf(personId)).map(plainEmail);
  const isAgreed = (invitation: { agreed: string[] }, everyone: string[]) => everyone.every((owner) => invitation.agreed.includes(owner));

  const invitedTo: EqualOwners<TDb>['invitedTo'] = async (personId) => {
    const addresses = await addressesOf(personId);
    if (addresses.length === 0) return [];
    const open = await db
      .select({ invitation: sharedInvitations, deleting: sharedAccounts.deleting })
      .from(sharedInvitations)
      .innerJoin(sharedAccounts, eq(sharedAccounts.id, sharedInvitations.accountId))
      .where(and(inArray(sharedInvitations.email, addresses), gt(sharedInvitations.expiresAt, sql`now()`)))
      .orderBy(sharedInvitations.expiresAt);
    const received: ReceivedInvitation[] = [];
    for (const { invitation, deleting } of open) {
      const everyone = await ownersOf(db, invitation.accountId);
      if (everyone.includes(personId) || !isAgreed(invitation, everyone)) continue;
      received.push({ id: invitation.id, invitedBy: invitation.invitedBy, owners: everyone, deleting, expiresAt: invitation.expiresAt.toISOString() });
    }
    return received;
  };

  const accept: EqualOwners<TDb>['accept'] = async (invitationId, personId) => {
    // Asked before the account is locked, so the sign-in provider being slow holds up nobody.
    const addresses = await addressesOf(personId);
    const accountId = await withInvitation(invitationId, async (tx, invitation, account) => {
      if (!addresses.includes(invitation.email) || !isAgreed(invitation, account.owners)) return null;
      await forget(tx, invitationId);
      if (account.owners.includes(personId)) return account.id;
      if (account.deleting === 'for yourself') {
        // What every owner had deleted is on its way out: it is in the newcomer's deleted items too, and not live again.
        const gone = await tx
          .select({ itemId: sharedDeletions.itemId, endsAt: sql`max(${sharedDeletions.endsAt})`.mapWith(sharedDeletions.endsAt) })
          .from(sharedDeletions)
          .where(eq(sharedDeletions.accountId, account.id))
          .groupBy(sharedDeletions.itemId)
          .having(sql`count(*) = ${account.owners.length}`);
        await insertDeletions(tx, gone.map((item) => ({ ...item, accountId: account.id, personId })));
      }
      await tx.insert(sharedOwners).values({ accountId: account.id, personId });
      await tx.update(sharedAccounts).set({ closing: [] }).where(eq(sharedAccounts.id, account.id));
      return account.id;
    });
    if (accountId) print(`equal owners: ${personId} joined account ${accountId}`);
    return accountId;
  };

  const decline: EqualOwners<TDb>['decline'] = async (invitationId, personId) => {
    const addresses = await addressesOf(personId);
    return (
      (await withInvitation(invitationId, async (tx, invitation, account) => {
        if (!addresses.includes(invitation.email) || !isAgreed(invitation, account.owners)) return false;
        await forget(tx, invitationId);
        return true;
      })) ?? false
    );
  };

  /** The deletions of an account that count for one person. */
  const countingFor = (account: { id: string; deleting: Deleting }, personId: string) =>
    and(eq(sharedDeletions.accountId, account.id), account.deleting === 'for yourself' ? eq(sharedDeletions.personId, personId) : undefined);

  const remove: EqualOwners<TDb>['remove'] = async (tx, accountId, personId, itemId) => {
    const account = await lockAs(tx, accountId, personId);
    if (!account) return false;
    const [already] = await tx.select({ itemId: sharedDeletions.itemId }).from(sharedDeletions).where(and(countingFor(account, personId), eq(sharedDeletions.itemId, itemId)));
    if (!already) await tx.insert(sharedDeletions).values({ accountId, itemId, personId, endsAt: daysFromNow(keepDays) });
    return true;
  };

  const putBack: EqualOwners<TDb>['putBack'] = async (tx, accountId, personId, itemId) => {
    const account = await lockAs(tx, accountId, personId);
    if (!account) return false;
    // Not past its days, even while it is still there: in an account that is for yourself, that would tell this person that
    // another owner has it still.
    const back = await tx.delete(sharedDeletions).where(and(countingFor(account, personId), eq(sharedDeletions.itemId, itemId), gt(sharedDeletions.endsAt, sql`now()`))).returning({ itemId: sharedDeletions.itemId });
    return back.length > 0;
  };

  const deleted: EqualOwners<TDb>['deleted'] = async (accountId, personId, tx) => {
    const on = tx ?? db;
    if (!(await owns(accountId, personId, tx))) return null;
    const [account] = await on.select().from(sharedAccounts).where(eq(sharedAccounts.id, accountId));
    if (!account) return null;
    const rows = await on.select().from(sharedDeletions).where(countingFor(account, personId)).orderBy(sharedDeletions.endsAt, sharedDeletions.itemId);
    return rows.map((row) => ({ itemId: row.itemId, deletedBy: row.personId, endsAt: row.endsAt.toISOString() }));
  };

  const close: EqualOwners<TDb>['close'] = async (accountId, personId) => {
    const answer = await transaction(async (tx) => {
      const account = await lockAs(tx, accountId, personId);
      if (!account) return null;
      const agreed = [...new Set([...account.closing, personId])];
      if (!account.owners.every((owner) => agreed.includes(owner))) {
        await tx.update(sharedAccounts).set({ closing: agreed }).where(eq(sharedAccounts.id, accountId));
        return 'waiting' as const;
      }
      await beforeClose(tx, accountId);
      await tx.delete(sharedAccounts).where(eq(sharedAccounts.id, accountId));
      return 'closed' as const;
    });
    if (answer === 'closed') print(`equal owners: account ${accountId} closed, agreed by every owner`);
    return answer;
  };

  const keepOpen: EqualOwners<TDb>['keepOpen'] = (accountId, personId) =>
    transaction(async (tx) => {
      const account = await lockAs(tx, accountId, personId);
      if (!account) return false;
      await tx.update(sharedAccounts).set({ closing: account.closing.filter((owner) => owner !== personId) }).where(eq(sharedAccounts.id, accountId));
      return true;
    });

  const closing: EqualOwners<TDb>['closing'] = async (accountId, personId, tx) => {
    if (!(await owns(accountId, personId, tx))) return null;
    const [account] = await (tx ?? db).select({ closing: sharedAccounts.closing }).from(sharedAccounts).where(eq(sharedAccounts.id, accountId));
    return account?.closing ?? null;
  };

  const leave: EqualOwners<TDb>['leave'] = async (accountId, personId) => {
    const answer = await transaction(async (tx) => {
      const account = await lockAs(tx, accountId, personId);
      if (!account) return null;
      if (account.owners.length === 1) return 'alone' as const;
      const to = await start(tx, personId, { deleting: account.deleting });
      const renamed = await copy(tx, { from: accountId, to, personId });
      const carried = await tx.select().from(sharedDeletions).where(countingFor(account, personId));
      await insertDeletions(tx, carried.map((row) => ({ ...row, accountId: to, itemId: renamed?.get(row.itemId) ?? row.itemId })));
      // For everyone, what the leaver deleted stays deleted for the others.
      if (account.deleting === 'for yourself') await tx.delete(sharedDeletions).where(countingFor(account, personId));
      await tx.delete(sharedOwners).where(and(eq(sharedOwners.accountId, accountId), eq(sharedOwners.personId, personId)));
      // Those left may all have said yes already, and nobody's leaving closes an account.
      await tx.update(sharedAccounts).set({ closing: [] }).where(eq(sharedAccounts.id, accountId));
      return { copy: to };
    });
    if (answer && answer !== 'alone') print(`equal owners: ${personId} left account ${accountId} with a copy, ${answer.copy}`);
    return answer;
  };

  const eraseEnded = async (): Promise<number> => {
    const due = await db.selectDistinct({ accountId: sharedDeletions.accountId }).from(sharedDeletions).where(timeIsUp);
    let erased = 0;
    /** Erases a batch of the account's items, and gives how many there were. */
    const eraseBatch = (accountId: string) =>
      transaction(async (tx) => {
        if (!(await lock(tx, accountId))) return 0;
        // Read again under the lock: an item may have been put back since.
        const items = await tx.selectDistinct({ itemId: sharedDeletions.itemId }).from(sharedDeletions).where(and(eq(sharedDeletions.accountId, accountId), timeIsUp)).limit(BATCH);
        const itemIds = items.map(({ itemId }) => itemId);
        if (itemIds.length === 0) return 0;
        await eraseItems(tx, accountId, itemIds);
        await tx.delete(sharedDeletions).where(and(eq(sharedDeletions.accountId, accountId), inArray(sharedDeletions.itemId, itemIds)));
        return itemIds.length;
      });
    for (const { accountId } of due) {
      try {
        for (let batch = BATCH; batch === BATCH; ) {
          batch = await eraseBatch(accountId);
          erased += batch;
        }
      } catch (error) {
        // Left in place, so the next run tries again; the other accounts still have theirs erased.
        print(`equal owners: erasing deleted items of account ${accountId} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      }
    }
    if (erased > 0) print(`equal owners: erased ${erased} deleted item${erased === 1 ? '' : 's'} whose time was up`);
    return erased;
  };

  const stop = every('equal owners: erase deleted items', clockMs, eraseEnded, { print });
  return { start, owns, hold, accountsOf, owners, invite, invitations, agree, withdraw, invitedTo, accept, decline, remove, putBack, deleted, close, keepOpen, closing, leave, eraseEnded, stop };
}
