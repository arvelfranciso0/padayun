CREATE TABLE "analysis_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text,
	"material_id" uuid,
	"pass" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analysis_run_tokens_not_negative" CHECK (least("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_micros") >= 0)
);
--> statement-breakpoint
CREATE TABLE "concept" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"section_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	"name" text NOT NULL,
	"lede" text NOT NULL,
	"focus_points" text[] NOT NULL,
	"page_start" integer,
	"page_end" integer,
	CONSTRAINT "concept_section_id_sort_order_unique" UNIQUE("section_id","sort_order"),
	CONSTRAINT "concept_focus_points_count" CHECK (cardinality("focus_points") between 1 and 3),
	CONSTRAINT "concept_page_range" CHECK ("page_start" is null or "page_end" is null or "page_end" >= "page_start"),
	CONSTRAINT "concept_page_start_positive" CHECK ("page_start" is null or "page_start" >= 1)
);
--> statement-breakpoint
CREATE INDEX "analysis_run_created_at_index" ON "analysis_run" ("created_at");--> statement-breakpoint
CREATE INDEX "analysis_run_user_id_created_at_index" ON "analysis_run" ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "analysis_run" ADD CONSTRAINT "analysis_run_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "concept" ADD CONSTRAINT "concept_section_id_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "section"("id") ON DELETE CASCADE;