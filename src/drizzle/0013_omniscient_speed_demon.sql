ALTER TYPE "public"."notification_kind" ADD VALUE 'group_added';--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "image" text;