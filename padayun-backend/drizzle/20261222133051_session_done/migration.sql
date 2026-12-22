ALTER TABLE "session_block" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session_block" ADD COLUMN "completed_on" date;--> statement-breakpoint
ALTER TABLE "session_block" ADD CONSTRAINT "session_block_completed" CHECK (("completed_at" is null) = ("completed_on" is null));