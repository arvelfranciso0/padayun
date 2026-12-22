CREATE TYPE "session_type" AS ENUM('learn', 'practice', 'review');--> statement-breakpoint
CREATE TABLE "plan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"topic_id" uuid NOT NULL UNIQUE,
	"starts_on" date NOT NULL,
	"minutes_per_night" integer NOT NULL,
	"rest_weekdays" smallint[] NOT NULL,
	"needed_minutes" integer NOT NULL,
	"sections_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_needed_positive" CHECK ("needed_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "session_block" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"plan_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"on" date NOT NULL,
	"sort_order" integer NOT NULL,
	"type" "session_type" NOT NULL,
	"minutes" integer NOT NULL,
	"part" integer DEFAULT 1 NOT NULL,
	"parts" integer DEFAULT 1 NOT NULL,
	"first_concept" integer,
	"last_concept" integer,
	CONSTRAINT "session_block_plan_id_on_sort_order_unique" UNIQUE("plan_id","on","sort_order"),
	CONSTRAINT "session_block_minutes_positive" CHECK ("minutes" > 0),
	CONSTRAINT "session_block_part" CHECK ("part" between 1 and "parts"),
	CONSTRAINT "session_block_concepts" CHECK (("first_concept" is null) = ("last_concept" is null) and ("first_concept" is null or ("first_concept" >= 0 and "last_concept" >= "first_concept")))
);
--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "plan_topic_id_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topic"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session_block" ADD CONSTRAINT "session_block_plan_id_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plan"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session_block" ADD CONSTRAINT "session_block_section_id_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "section"("id") ON DELETE CASCADE;