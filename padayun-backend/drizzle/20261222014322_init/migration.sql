CREATE TYPE "material_status" AS ENUM('queued', 'reading', 'mapping', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "source_type" AS ENUM('pdf', 'slides', 'scan_notes', 'link', 'paste_text', 'photo');--> statement-breakpoint
CREATE TYPE "topic_kind" AS ENUM('exam', 'discussion', 'presentation', 'assignment', 'certification', 'personal');--> statement-breakpoint
CREATE TABLE "material" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"topic_id" uuid NOT NULL,
	"source_type" "source_type" NOT NULL,
	"file_name" text,
	"source_url" text,
	"mime_type" text,
	"size_bytes" integer,
	"storage_key" text,
	"page_count" integer,
	"analysis_requested_at" timestamp with time zone,
	"status" "material_status",
	"fail_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "material_status_needs_consent" CHECK (("analysis_requested_at" is null) = ("status" is null)),
	CONSTRAINT "material_failed_has_message" CHECK ("status" is distinct from 'failed' or coalesce(length(trim("fail_message")), 0) > 0),
	CONSTRAINT "material_link_has_url" CHECK ("source_type" <> 'link' or "source_url" is not null),
	CONSTRAINT "material_size_positive" CHECK ("size_bytes" is null or "size_bytes" > 0),
	CONSTRAINT "material_page_count_positive" CHECK ("page_count" is null or "page_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "material_page" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"material_id" uuid NOT NULL,
	"page_number" integer NOT NULL,
	"extracted_text" text,
	CONSTRAINT "material_page_material_id_page_number_unique" UNIQUE("material_id","page_number"),
	CONSTRAINT "material_page_number_positive" CHECK ("page_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "section" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"material_id" uuid NOT NULL,
	"title" text NOT NULL,
	"sort_order" integer NOT NULL,
	"estimated_minutes" integer NOT NULL,
	"page_start" integer,
	"page_end" integer,
	"exam_weight" integer,
	"dropped" boolean DEFAULT false NOT NULL,
	CONSTRAINT "section_material_id_sort_order_unique" UNIQUE("material_id","sort_order"),
	CONSTRAINT "section_minutes_positive" CHECK ("estimated_minutes" > 0),
	CONSTRAINT "section_page_range" CHECK ("page_start" is null or "page_end" is null or "page_end" >= "page_start"),
	CONSTRAINT "section_page_start_positive" CHECK ("page_start" is null or "page_start" >= 1),
	CONSTRAINT "section_exam_weight" CHECK ("exam_weight" is null or "exam_weight" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "topic" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" "topic_kind" NOT NULL,
	"deadline" date NOT NULL,
	"minutes_per_night" integer DEFAULT 40 NOT NULL,
	"rest_weekdays" smallint[] DEFAULT '{0}'::smallint[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_name_not_blank" CHECK (length(trim("name")) between 1 and 120),
	CONSTRAINT "topic_minutes_per_night" CHECK ("minutes_per_night" between 10 and 120 and "minutes_per_night" % 5 = 0),
	CONSTRAINT "topic_rest_weekdays" CHECK ("rest_weekdays" <@ '{0,1,2,3,4,5,6}'::smallint[])
);
--> statement-breakpoint
CREATE INDEX "material_topic_id_index" ON "material" ("topic_id");--> statement-breakpoint
CREATE INDEX "topic_user_id_deadline_index" ON "topic" ("user_id","deadline");--> statement-breakpoint
ALTER TABLE "material" ADD CONSTRAINT "material_topic_id_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topic"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "material_page" ADD CONSTRAINT "material_page_material_id_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "section" ADD CONSTRAINT "section_material_id_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE CASCADE;