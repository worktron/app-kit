// Regenerates the undo fixture's migration after a change to schema.ts or web/undo/table.ts: bunx drizzle-kit generate --config test/fixtures/undo/drizzle.config.ts
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './test/fixtures/undo/schema.ts',
  out: './test/fixtures/undo/drizzle',
});
