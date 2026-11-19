CREATE TYPE "public"."accent_color" AS ENUM('blue', 'purple', 'pink', 'orange', 'green', 'cyan');--> statement-breakpoint
CREATE TYPE "public"."calendar_view" AS ENUM('day', 'week', 'month');--> statement-breakpoint
CREATE TYPE "public"."time_format" AS ENUM('24h', '12h');--> statement-breakpoint
CREATE TYPE "public"."user_color" AS ENUM('blue', 'purple', 'green', 'yellow', 'orange', 'pink', 'cyan', 'gray');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('available', 'busy', 'away');--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"accent_color" "accent_color" DEFAULT 'blue' NOT NULL,
	"week_starts_on" smallint DEFAULT 1 NOT NULL,
	"weekend_days" smallint[] DEFAULT '{0,6}'::smallint[] NOT NULL,
	"default_view" "calendar_view" DEFAULT 'week' NOT NULL,
	"day_start_hour" smallint DEFAULT 7 NOT NULL,
	"default_event_minutes" smallint DEFAULT 60 NOT NULL,
	"time_format" time_format DEFAULT '24h' NOT NULL,
	"show_weekends" boolean DEFAULT true NOT NULL,
	"notify_email" boolean DEFAULT true NOT NULL,
	"notify_push" boolean DEFAULT false NOT NULL,
	"reminder_minutes" smallint DEFAULT 10 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_week_starts_on" CHECK ("user_settings"."week_starts_on" IN (0, 1)),
	CONSTRAINT "settings_day_start_hour" CHECK ("user_settings"."day_start_hour" BETWEEN 0 AND 23),
	CONSTRAINT "settings_default_event_minutes" CHECK ("user_settings"."default_event_minutes" BETWEEN 5 AND 1440),
	CONSTRAINT "settings_reminder_minutes" CHECK ("user_settings"."reminder_minutes" BETWEEN 0 AND 10080)
);
--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "user_username_lowercase";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "phone" varchar(32);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "location" varchar(120);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "color" "user_color" DEFAULT 'blue' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "status" "user_status" DEFAULT 'available' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "work_start_hour" smallint DEFAULT 9 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "work_end_hour" smallint DEFAULT 18 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "timezone" varchar(64) DEFAULT 'Europe/Paris' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "user_work_hours_range" CHECK ("users"."work_start_hour" >= 0 AND "users"."work_end_hour" <= 24 AND "users"."work_start_hour" < "users"."work_end_hour");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "user_username_lowercase" CHECK ("users"."username" IS NULL OR "users"."username" = lower("users"."username"));