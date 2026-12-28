CREATE TABLE "items" (
	"account_id" uuid NOT NULL,
	"id" text NOT NULL,
	"words" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"changed_by" text NOT NULL,
	CONSTRAINT "items_account_id_id_pk" PRIMARY KEY("account_id","id")
);
--> statement-breakpoint
CREATE TABLE "lists" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deleting" text DEFAULT 'for everyone' NOT NULL,
	"closing" text[] DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_deletions" (
	"account_id" uuid NOT NULL,
	"item_id" text NOT NULL,
	"person_id" text NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "shared_deletions_account_id_item_id_person_id_pk" PRIMARY KEY("account_id","item_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "shared_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"email" text NOT NULL,
	"invited_by" text NOT NULL,
	"agreed" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_owners" (
	"account_id" uuid NOT NULL,
	"person_id" text NOT NULL,
	CONSTRAINT "shared_owners_account_id_person_id_pk" PRIMARY KEY("account_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_account_id_shared_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."shared_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_account_id_shared_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."shared_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_deletions" ADD CONSTRAINT "shared_deletions_account_id_shared_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."shared_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_invitations" ADD CONSTRAINT "shared_invitations_account_id_shared_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."shared_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_owners" ADD CONSTRAINT "shared_owners_account_id_shared_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."shared_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shared_deletions_ends_at" ON "shared_deletions" USING btree ("ends_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shared_invitations_once" ON "shared_invitations" USING btree ("account_id","email");--> statement-breakpoint
CREATE INDEX "shared_invitations_email" ON "shared_invitations" USING btree ("email");--> statement-breakpoint
CREATE INDEX "shared_owners_person" ON "shared_owners" USING btree ("person_id");