CREATE TABLE "entitlement_check" (
	"user_id" text PRIMARY KEY,
	"asked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entitlement_check" ADD CONSTRAINT "entitlement_check_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;