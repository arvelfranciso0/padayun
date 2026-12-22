CREATE TYPE "topic_kind" AS ENUM('exam', 'discussion', 'presentation', 'assignment', 'certification', 'personal');--> statement-breakpoint
CREATE TABLE "topic" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"kind" "topic_kind" NOT NULL,
	"deadline" date NOT NULL,
	"minutes_per_night" integer NOT NULL,
	"rest_days" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
