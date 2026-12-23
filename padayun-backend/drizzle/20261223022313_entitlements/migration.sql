CREATE TABLE "entitlement" (
	"user_id" text PRIMARY KEY,
	"product_id" text NOT NULL,
	"period_type" text NOT NULL,
	"store" text NOT NULL,
	"sandbox" boolean NOT NULL,
	"expires_at" timestamp with time zone,
	"will_renew" boolean NOT NULL,
	"billing_issue" boolean NOT NULL,
	"management_url" text,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "entitlement_period_type" CHECK ("period_type" in ('trial', 'intro', 'normal', 'promotional', 'prepaid'))
);
--> statement-breakpoint
ALTER TABLE "material" ADD COLUMN "fail_code" text;--> statement-breakpoint
ALTER TABLE "entitlement" ADD CONSTRAINT "entitlement_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "material" ADD CONSTRAINT "material_fail_code_only_failed" CHECK ("fail_code" is null or "status" = 'failed');