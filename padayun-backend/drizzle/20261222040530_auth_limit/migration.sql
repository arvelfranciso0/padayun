CREATE TYPE "auth_limit_action" AS ENUM('code_sent', 'wrong_verification_code', 'wrong_reset_code', 'wrong_email_change_code');--> statement-breakpoint
CREATE TABLE "auth_limit" (
	"email_key" text,
	"action" "auth_limit_action",
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "auth_limit_pkey" PRIMARY KEY("email_key","action"),
	CONSTRAINT "auth_limit_count_not_negative" CHECK ("count" >= 0)
);
