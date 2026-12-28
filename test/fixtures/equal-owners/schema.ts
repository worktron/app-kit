// The equal owners piece's test schema, as an app's would be and as the README's is: the kit's tables re-exported by
// their import name, beside a list of the app's own. Its migration in drizzle/ beside it is drizzle-kit's, generated
// from this file.
import { boolean, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { sharedAccounts } from 'app-kit/server/equal-owners/table';
export { sharedAccounts, sharedDeletions, sharedInvitations, sharedOwners } from 'app-kit/server/equal-owners/table';

const accountId = () => uuid('account_id').notNull().references(() => sharedAccounts.id, { onDelete: 'cascade' });

export const lists = pgTable('lists', {
  accountId: accountId().primaryKey(),
  name: text('name').notNull(),
});

export const items = pgTable(
  'items',
  {
    accountId: accountId(),
    id: text('id').notNull(),
    words: text('words').notNull(),
    done: boolean('done').notNull().default(false),
    changedBy: text('changed_by').notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.id] })],
);
