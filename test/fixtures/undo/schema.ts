// The undo piece's test schema, as an app's would be: the kit's table re-exported by its import name, so drizzle-kit
// loads it the way it does for an app, beside one table of the app's own. Its migration in drizzle/ beside it is
// drizzle-kit's, generated from this file. The browser test's server (web/e2e/serve.ts) opens it too.
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
export { undoActs } from 'app-kit/web/undo/table';

export const tasks = pgTable('tasks', {
  id: text('id').primaryKey(),
  personId: text('person_id').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull().default('open'),
  /** Set when the task is removed; the undo piece's clock deletes it for good once its act's time is up. */
  removedAt: timestamp('removed_at', { withTimezone: true }),
});
