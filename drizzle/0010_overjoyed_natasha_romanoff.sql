CREATE TYPE "public"."reply_style" AS ENUM('standard', 'outlook');--> statement-breakpoint
ALTER TABLE "mail_account" ADD COLUMN "reply_style" "reply_style" DEFAULT 'standard' NOT NULL;