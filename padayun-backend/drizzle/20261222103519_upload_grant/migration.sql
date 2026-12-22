CREATE TABLE "upload_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "upload_grant_size_positive" CHECK ("size_bytes" > 0),
	CONSTRAINT "upload_grant_expires_after_issue" CHECK ("expires_at" > "issued_at")
);
--> statement-breakpoint
CREATE INDEX "upload_grant_user_id_issued_at_index" ON "upload_grant" ("user_id","issued_at");--> statement-breakpoint
ALTER TABLE "upload_grant" ADD CONSTRAINT "upload_grant_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;