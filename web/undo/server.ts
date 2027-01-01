/*
 * The server half of undo (app-kit/web/undo/server). The app does a removal or a change at once, in its own table, and
 * in the same transaction records the act here, with what the line in the item's slot says. Until the act's time is up
 * (ten minutes unless its kind sets its own), the person who did it can undo it through the kit's route, which runs the
 * kind's own way back; after that a clock in the server finishes it for good with the kind's own last step (deleting a
 * soft-removed item) and forgets it. Where the item is kept, and how it is put back, is the app's; the record, who may
 * undo it, until when, and which of an undo and the clock wins, are the kit's.
 *
 * An undo and the clock never both act on one record: each claims it with one conditional write first (the undo sets
 * undone_at only while it is unset and the time is not up, the clock deletes it only while undone_at is unset and the
 * time is up), and Postgres holds the row's lock to the end of that transaction, so whichever comes second finds the
 * condition false and does nothing.
 */
import { and, count, eq, gt, inArray, isNotNull, isNull, lte, notInArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Hono, type Context } from 'hono';
import { errorForLog } from '../../server/error-for-log';
import { every } from '../../server/every';
import { UNDO_CLOCK_MS, UNDO_KEEP_MS, UNDO_WORDS, type UndoState } from './names';
import { undoActs, type UndoAct } from './table';

export { UNDO_PATH, UNDO_KEEP_MS, UNDO_CLOCK_MS, type UndoState } from './names';
export { undoActs, type UndoAct } from './table';

/** A Drizzle database on Postgres, as app-kit/server/postgres opens it, with the app's own schema, which the kit never reads. */
type AnyDb = PgDatabase<PgQueryResultHKT, any>;

/** The transaction the database gives, which the app's removal or change runs in and the kind's steps get. */
export type TransactionOf<TDb extends AnyDb> = Parameters<Parameters<TDb['transaction']>[0]>[0];

/** One kind of act the app can undo, such as removing a task or marking a charge as a bill. */
export type UndoKind<Tx> = {
  /** How long it stays undoable, UNDO_KEEP_MS (ten minutes) unless given. */
  keepMs?: number;
  /**
   * Puts the item back as it was, in the kit's transaction: 'undone', or 'changed' when it has changed since (another
   * device put it back, or changed it again), in which case nothing may be written and the act is forgotten.
   */
  undo: (tx: Tx, act: UndoAct) => Promise<'undone' | 'changed'>;
  /**
   * The last step once the time is up, such as deleting the soft-removed item for good; none for a change, which has
   * nothing left to do. Never called for an undone act, nor while a later act on the same item of the same kind is
   * still open, since that one's end finishes it. Check the item is still removed: it may have changed since.
   */
  finish?: (tx: Tx, act: UndoAct) => Promise<unknown>;
};

/** An act still undoable, as the page draws its line: in the item's slot, after a reload too. */
export type OpenAct = { id: string; kind: string; itemId: string; words: string; endsAt: string };

/** What the app records with its removal or change. */
export type ActToRecord = {
  /** The id the page made for this act, so a removal sent twice records one. */
  id: string;
  personId: string;
  kind: string;
  itemId: string;
  /** What the line says: "Removed Dish soap.", "Marked Spotify as a bill." */
  words: string;
  /** What a change replaced, for its way back. */
  before?: unknown;
};

export type UndoOptions<TDb extends AnyDb> = {
  db: TDb;
  kinds: Record<string, UndoKind<TransactionOf<TDb>>>;
  /** How often the clock finishes the acts whose time is up, UNDO_CLOCK_MS (a minute) unless given. */
  clockMs?: number;
  /** Where the clock's lines go, console.log unless given, as the server's other lines. */
  print?: (line: string) => void;
};

export type Undo<TDb extends AnyDb> = {
  /**
   * Records an act inside the app's own removal or change transaction, and gives it back as the page draws it. The
   * same id again for the same person, kind and item is the same act; for anything else, or once that act was undone
   * or its time is up, it throws, so the app's write rolls back rather than leave an item removed with nothing to undo or finish it.
   */
  record: (tx: TDb | TransactionOf<TDb>, act: ActToRecord) => Promise<OpenAct>;
  /** The kit's undo route, `POST /:id`, which the app mounts at UNDO_PATH behind its own sign-in. */
  routes: (personOf: (c: Context) => string | null | undefined | Promise<string | null | undefined>) => Hono;
  /** A person's acts still undoable, of one kind or all, for the app's list route to send with its items. */
  open: (personId: string, kind?: string) => Promise<OpenAct[]>;
  /** Undoes one act for a person: its state, or null when there is no such act of theirs. */
  undo: (id: string, personId: string) => Promise<UndoState | null>;
  /**
   * Finishes every act whose time is up and forgets the undone ones; the clock runs it. Gives how many it finished. Acts
   * past their time of a kind not in `kinds` are left as they are and named in the log, each kind once per start.
   */
  finishEnded: () => Promise<number>;
  /** Stops the clock, waiting for a run in progress, for `listen`'s onStop. */
  stop: () => Promise<void>;
};

const openOf = (act: UndoAct): OpenAct => ({ id: act.id, kind: act.kind, itemId: act.itemId, words: act.words, endsAt: act.endsAt.toISOString() });

/**
 * The server half, with its clock started: from here on, acts whose time is up are finished once a minute, so no app
 * has a step to forget. Each kind names how its acts are undone and finished.
 */
/** The kind, item and words of a marker an undo leaves for an act it found no record of; no app's kind is empty. */
const NO_ACT = '';

/** The longest act id recorded, or marked by an undo that came first: a page's ids are UUIDs, 36 characters. */
const ACT_ID_MAX = 128;

/**
 * Holds one item of one kind until the transaction ends, so recording an act on it and the clock finishing an older
 * act on it never interleave. A Postgres advisory lock on a hash of the two: two items sharing a hash only wait on each
 * other.
 */
async function holdItem(tx: { execute: AnyDb['execute'] }, kind: string, itemId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`undo ${kind} ${itemId}`}, 0))`);
}

export function undoable<TDb extends AnyDb>({ db, kinds, clockMs = UNDO_CLOCK_MS, print = console.log }: UndoOptions<TDb>): Undo<TDb> {
  const known = Object.keys(kinds);
  if (known.length === 0) throw new Error('undo: give at least one kind of act');
  if (NO_ACT in kinds) throw new Error('undo: a kind of act needs a name');
  for (const [name, kind] of Object.entries(kinds)) {
    if (kind.keepMs !== undefined && !(kind.keepMs > 0)) throw new RangeError(`undo: ${name}'s keepMs must be above 0, not ${kind.keepMs}`);
  }
  // The transaction type the app's kinds take; Drizzle's own is the same object, typed for the app's schema.
  const transaction = <T>(work: (tx: TransactionOf<TDb>) => Promise<T>): Promise<T> => db.transaction((tx) => work(tx as TransactionOf<TDb>));

  const record: Undo<TDb>['record'] = async (tx, { id, personId, kind, itemId, words, before }) => {
    const kindOf = kinds[kind];
    if (!kindOf) throw new Error(`undo: no kind of act named ${JSON.stringify(kind)}; the kinds are ${known.join(', ')}`);
    if (!id) throw new Error('undo: an act needs the id the page made for it');
    if (id.length > ACT_ID_MAX) throw new Error(`undo: an act id is at most ${ACT_ID_MAX} characters; the page's are UUIDs`);
    const keepSeconds = (kindOf.keepMs ?? UNDO_KEEP_MS) / 1000;
    await holdItem(tx, kind, itemId);
    const [made] = await tx
      .insert(undoActs)
      .values({ id, personId, kind, itemId, words, before: before ?? null, endsAt: sql`now() + make_interval(secs => ${keepSeconds})` })
      .onConflictDoNothing()
      .returning();
    if (made) return openOf(made);
    const [found] = await tx
      .select({ act: undoActs, timeIsUp: sql<boolean>`${undoActs.endsAt} <= now()` })
      .from(undoActs)
      .where(eq(undoActs.id, id))
      .then((rows) => rows.map(({ act, timeIsUp }) => ({ ...act, timeIsUp })));
    if (found?.kind === NO_ACT) throw new Error(`undo: the act ${JSON.stringify(id)} was undone before it arrived; a new removal needs a new id`);
    if (!found || found.personId !== personId || found.kind !== kind || found.itemId !== itemId) {
      throw new Error(`undo: the act id ${JSON.stringify(id)} belongs to another act`);
    }
    // Sent again after it was undone, or after an undo that came first: doing it would leave the item removed with an act
    // nothing can undo or finish.
    if (found.undoneAt) throw new Error(`undo: the act ${JSON.stringify(id)} was already undone; a new removal needs a new id`);
    // Sent again once its time is up: the clock would finish the item at once, with no line to undo it from.
    if (found.timeIsUp) throw new Error(`undo: the act ${JSON.stringify(id)} is past its time; a new removal needs a new id`);
    return openOf(found);
  };

  const undo: Undo<TDb>['undo'] = (id, personId) =>
    transaction(async (tx) => {
      const [claimed] = await tx
        .update(undoActs)
        .set({ undoneAt: sql`now()` })
        .where(and(eq(undoActs.id, id), eq(undoActs.personId, personId), isNull(undoActs.undoneAt), gt(undoActs.endsAt, sql`now()`), inArray(undoActs.kind, known)))
        .returning();
      if (!claimed) {
        const [found] = await tx.select().from(undoActs).where(eq(undoActs.id, id));
        // An id too long to record leaves no marker: no removal can arrive under it.
        if (!found && id.length > ACT_ID_MAX) return null;
        if (!found) {
          // No such act yet: the removal it names may still be on its way, its answer lost. A marker under its id, undone
          // from the start, makes that removal's record refuse when it arrives, so its write rolls back rather than land
          // after the page was told there was nothing to undo. The clock forgets the marker once its time is up.
          await tx
            .insert(undoActs)
            .values({ id, personId, kind: NO_ACT, itemId: NO_ACT, words: NO_ACT, endsAt: sql`now() + make_interval(secs => ${UNDO_KEEP_MS / 1000})`, undoneAt: sql`now()` })
            .onConflictDoNothing();
          return null;
        }
        if (found.personId !== personId || found.kind === NO_ACT) return null;
        return found.undoneAt ? 'undone' : 'ended';
      }
      const outcome = await kinds[claimed.kind]!.undo(tx, claimed);
      if (outcome === 'changed') {
        await tx.delete(undoActs).where(eq(undoActs.id, id));
        return 'changed';
      }
      return 'undone';
    });

  /** The kinds this build does not know that the log has named since it started. */
  const named = new Set<string>();

  /**
   * Says which acts past their time nothing here will finish, because the app renamed or dropped their kind. They are
   * never finished or deleted: another running copy of the app, or the next build, may know the kind. An act undone in
   * time, and the marker of an undo that came first, are not among them: those are forgotten whatever their kind.
   */
  const nameUnknown = async (): Promise<void> => {
    const left = await db
      .select({ kind: undoActs.kind, acts: count() })
      .from(undoActs)
      .where(and(lte(undoActs.endsAt, sql`now()`), isNull(undoActs.undoneAt), notInArray(undoActs.kind, [...known, ...named])))
      .groupBy(undoActs.kind)
      .orderBy(undoActs.kind);
    for (const { kind, acts } of left) {
      if (named.has(kind)) continue;
      named.add(kind);
      print(`undo: ${acts} act${acts === 1 ? '' : 's'} of the kind ${JSON.stringify(kind)} ${acts === 1 ? 'is past its' : 'are past their'} time and left unfinished: this build has no kind by that name`);
    }
  };

  const finishEnded = async (): Promise<number> => {
    const due = await db
      .select({ id: undoActs.id })
      .from(undoActs)
      .where(and(lte(undoActs.endsAt, sql`now()`), isNull(undoActs.undoneAt), inArray(undoActs.kind, known)))
      .limit(500);
    let finished = 0;
    for (const { id } of due) {
      try {
        await transaction(async (tx) => {
          const [act] = await tx
            .delete(undoActs)
            .where(and(eq(undoActs.id, id), isNull(undoActs.undoneAt), lte(undoActs.endsAt, sql`now()`)))
            .returning();
          if (!act) return;
          // Held until this transaction ends, so an act being recorded on the item now either commits first, and is
          // found below, or waits until the item is finished.
          await holdItem(tx, act.kind, act.itemId);
          // A later act on the same item still open (removed again after an undo, or from another tab) owns it now: its
          // own end finishes it, so this one is forgotten without its last step.
          const [later] = await tx
            .select({ id: undoActs.id })
            .from(undoActs)
            .where(and(eq(undoActs.kind, act.kind), eq(undoActs.itemId, act.itemId), isNull(undoActs.undoneAt), gt(undoActs.endsAt, sql`now()`)))
            .limit(1);
          if (later) return;
          await kinds[act.kind]!.finish?.(tx, act);
          finished += 1;
        });
      } catch (error) {
        // Left in place, so the next run tries again; the others still finish.
        print(`undo: finishing act ${id} failed: ${errorForLog(error)}`);
      }
    }
    await db.delete(undoActs).where(and(lte(undoActs.endsAt, sql`now()`), isNotNull(undoActs.undoneAt)));
    if (finished > 0) print(`undo: finished ${finished} act${finished === 1 ? '' : 's'} whose time was up`);
    await nameUnknown();
    return finished;
  };

  const open: Undo<TDb>['open'] = async (personId, kind) => {
    const acts = await db
      .select()
      .from(undoActs)
      .where(and(eq(undoActs.personId, personId), kind ? eq(undoActs.kind, kind) : undefined, isNull(undoActs.undoneAt), gt(undoActs.endsAt, sql`now()`)))
      .orderBy(undoActs.doneAt);
    return acts.map(openOf);
  };

  const routes: Undo<TDb>['routes'] = (personOf) => {
    const app = new Hono();
    app.post('/:id', async (c) => {
      const personId = await personOf(c);
      if (!personId) return c.json({ error: 'Sign in to undo.' }, 401);
      const state = await undo(c.req.param('id'), personId);
      if (state === null) return c.json({ error: 'There is nothing to undo by that id.' }, 404);
      if (state === 'changed') return c.json({ state, error: UNDO_WORDS.changed }, 409);
      if (state === 'ended') return c.json({ state, error: UNDO_WORDS.ended }, 410);
      return c.json({ state });
    });
    return app;
  };

  const stop = every('undo: finish ended acts', clockMs, finishEnded, { print });
  return { record, routes, open, undo, finishEnded, stop };
}
