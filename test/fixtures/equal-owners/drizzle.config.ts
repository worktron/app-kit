// Regenerates the equal owners fixture's migration after a change to schema.ts or server/equal-owners/table.ts: bunx drizzle-kit generate --config test/fixtures/equal-owners/drizzle.config.ts
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './test/fixtures/equal-owners/schema.ts',
  out: './test/fixtures/equal-owners/drizzle',
});
