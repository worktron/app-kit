/*
 * The equal owners piece's tables (app-kit/server/equal-owners/table), which the app's own schema re-exports, so
 * drizzle-kit writes them into the app's own migrations. They import only drizzle-orm, so drizzle-kit loads them as it
 * loads the app's schema. An account is whatever its owners share: a household, a trip, one child's drawings. The app's
 * tables reference `sharedAccounts.id` with `onDelete: 'cascade'`, so closing an account takes all of it.
 */
import { index, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/**
 * What deleting an item does: `for everyone`, the item is deleted for every owner and any of them can put it back; or
 * `for yourself`, it is deleted for whoever deleted it and stays for the others.
 */
export const DELETING = ['for everyone', 'for yourself'] as const;
export type Deleting = (typeof DELETING)[number];

export const sharedAccounts = pgTable('shared_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Set when the account starts and never changed: a change could erase what an owner was promised to keep. */
  deleting: text('deleting', { enum: DELETING }).notNull().default('for everyone'),
  /** The owners who have agreed to close it. */
  closing: text('closing').array().notNull().default([]),
});

const accountId = () =>
  uuid('account_id')
    .notNull()
    .references(() => sharedAccounts.id, { onDelete: 'cascade' });

/** Who owns an account, all alike: no role, and nothing that says who came first. */
export const sharedOwners = pgTable(
  'shared_owners',
  {
    accountId: accountId(),
    /** The app's own id for the person, such as their Clerk user id. */
    personId: text('person_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.personId] }), index('shared_owners_person').on(table.personId)],
);

/** An invitation to one address, gone once it is accepted, declined or withdrawn. */
export const sharedInvitations = pgTable(
  'shared_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: accountId(),
    /** In lower case. */
    email: text('email').notNull(),
    invitedBy: text('invited_by').notNull(),
    /** The owners who have agreed to it, whoever invited among them. */
    agreed: text('agreed').array().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex('shared_invitations_once').on(table.accountId, table.email), index('shared_invitations_email').on(table.email)],
);

/** An item someone deleted, until it is put back or erased. */
export const sharedDeletions = pgTable(
  'shared_deletions',
  {
    accountId: accountId(),
    /** The app's id for the item, which names one item of the account. */
    itemId: text('item_id').notNull(),
    /** Who deleted it. */
    personId: text('person_id').notNull(),
    /** From when it may be erased. */
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.itemId, table.personId] }), index('shared_deletions_ends_at').on(table.endsAt)],
);
