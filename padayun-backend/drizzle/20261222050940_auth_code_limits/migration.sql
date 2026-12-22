CREATE TYPE "auth_code_kind" AS ENUM('verification', 'reset', 'email_change');--> statement-breakpoint
CREATE TABLE "auth_code_failure" (
	"email_key" text,
	"kind" "auth_code_kind",
	"failures" integer NOT NULL,
	"last_failed_at" timestamp with time zone NOT NULL,
	"previous_failed_at" timestamp with time zone,
	CONSTRAINT "auth_code_failure_pkey" PRIMARY KEY("email_key","kind"),
	CONSTRAINT "auth_code_failure_failures_not_negative" CHECK ("failures" >= 0)
);
--> statement-breakpoint
CREATE TABLE "auth_code_send" (
	"email_key" text,
	"kind" "auth_code_kind",
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "auth_code_send_pkey" PRIMARY KEY("email_key","kind"),
	CONSTRAINT "auth_code_send_count_not_negative" CHECK ("count" >= 0)
);
--> statement-breakpoint
DROP TABLE "auth_limit";--> statement-breakpoint
DROP TYPE "auth_limit_action";