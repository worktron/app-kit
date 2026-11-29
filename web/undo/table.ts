/*
 * The undo piece's table (app-kit/web/undo/table): one row for each act a person can still undo, which the app's own
 * schema re-exports, `export { undoActs } from 'app-kit/web/undo/table'`, so drizzle-kit writes it into the app's own
 * migrations. It imports only drizzle-orm, so drizzle-kit loads it as it loads the app's schema.
 */
import { index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const undoActs = pgTable(
  'undo_acts',
  {
    /** Made by the page, so a removal sent twice records one act. */
    id: text('id').primaryKey(),
    /** Whose act it is: only they can undo it. */
    personId: text('person_id').notNull(),
    /** Which of the app's kinds of act, each with its own way back. */
    kind: text('kind').notNull(),
    /** The item the act was done to, in the app's own table: its id names one item for the kind, whoever acts on it. */
    itemId: text('item_id').notNull(),
    /** What happened, as the line in the item's slot says it: "Removed Dish soap." */
    words: text('words').notNull(),
    /** What the item held before a change, for the way back; null for a removal, which keeps the item itself. */
    before: jsonb('before'),
    doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
    /** When Undo stops working and the act is finished for good. */
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    /** When it was undone; an undone act is never finished. */
    undoneAt: timestamp('undone_at', { withTimezone: true }),
  },
  (table) => [index('undo_acts_person_kind').on(table.personId, table.kind), index('undo_acts_ends_at').on(table.endsAt)],
);

export type UndoAct = typeof undoActs.$inferSelect;
