CREATE TYPE "public"."oauth_purpose" AS ENUM('calendar', 'mail');--> statement-breakpoint
ALTER TYPE "public"."event_source" ADD VALUE 'outlook';--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "purpose" "oauth_purpose" DEFAULT 'calendar' NOT NULL;