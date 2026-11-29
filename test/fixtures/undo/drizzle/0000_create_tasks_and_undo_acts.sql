CREATE TABLE "tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"person_id" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "undo_acts" (
	"id" text PRIMARY KEY NOT NULL,
	"person_id" text NOT NULL,
	"kind" text NOT NULL,
	"item_id" text NOT NULL,
	"words" text NOT NULL,
	"before" jsonb,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"undone_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "undo_acts_person_kind" ON "undo_acts" USING btree ("person_id","kind");--> statement-breakpoint
CREATE INDEX "undo_acts_ends_at" ON "undo_acts" USING btree ("ends_at");