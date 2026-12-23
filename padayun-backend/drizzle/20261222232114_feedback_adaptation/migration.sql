CREATE TYPE "adaptation_cause" AS ENUM('feedback', 'raise', 'cut');--> statement-breakpoint
CREATE TYPE "confidence" AS ENUM('lost_me', 'shaky', 'getting_it', 'solid');--> statement-breakpoint
CREATE TABLE "adaptation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"plan_id" uuid NOT NULL,
	"cause" "adaptation_cause" NOT NULL,
	"headline" text NOT NULL,
	"changes" jsonb NOT NULL,
	"fits" boolean NOT NULL,
	"short_by" integer DEFAULT 0 NOT NULL,
	"minutes_before" integer NOT NULL,
	"minutes_after" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adaptation_short_by" CHECK ("short_by" >= 0 and ("fits" = ("short_by" = 0))),
	CONSTRAINT "adaptation_minutes" CHECK ("minutes_before" between 10 and 120 and "minutes_after" between 10 and 120)
);
--> statement-breakpoint
CREATE TABLE "concept_state" (
	"concept_id" uuid PRIMARY KEY,
	"confidence" "confidence" NOT NULL,
	"shaky_streak" integer DEFAULT 0 NOT NULL,
	"gap_days" integer DEFAULT 0 NOT NULL,
	"rated_on" date NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concept_state_streak" CHECK ("shaky_streak" >= 0),
	CONSTRAINT "concept_state_gap" CHECK ("gap_days" between 0 and 21)
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"session_id" uuid NOT NULL UNIQUE,
	"key" text NOT NULL,
	"level" "confidence" NOT NULL,
	"hard_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"adaptation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_key_length" CHECK (length("key") between 8 and 100),
	CONSTRAINT "feedback_hard_tags" CHECK (cardinality("hard_tags") <= 4)
);
--> statement-breakpoint
ALTER TABLE "session_block" ADD COLUMN "not_before" date;--> statement-breakpoint
ALTER TABLE "adaptation" ADD CONSTRAINT "adaptation_plan_id_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plan"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "concept_state" ADD CONSTRAINT "concept_state_concept_id_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "concept"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_session_id_session_block_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session_block"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_adaptation_id_adaptation_id_fkey" FOREIGN KEY ("adaptation_id") REFERENCES "adaptation"("id") ON DELETE SET NULL;