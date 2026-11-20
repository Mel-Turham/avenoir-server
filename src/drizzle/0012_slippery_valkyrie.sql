CREATE TYPE "public"."event_source" AS ENUM('avenoir', 'google');--> statement-breakpoint
CREATE TYPE "public"."integration_provider" AS ENUM('google');--> statement-breakpoint
CREATE TYPE "public"."integration_status" AS ENUM('active', 'error', 'revoked');--> statement-breakpoint
CREATE TABLE "calendar_integrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "integration_provider" NOT NULL,
	"account_email" varchar(255),
	"account_id" varchar(255) NOT NULL,
	"refresh_token" text NOT NULL,
	"access_token" text,
	"access_token_expires_at" timestamp with time zone,
	"scopes" text NOT NULL,
	"export_calendar_id" varchar(255),
	"status" "integration_status" DEFAULT 'active' NOT NULL,
	"last_error" varchar(500),
	"last_synced_at" timestamp with time zone,
	"sync_started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exported_events" (
	"integration_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"external_id" varchar(1024) NOT NULL,
	"hash" varchar(64) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_calendars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"integration_id" uuid NOT NULL,
	"external_id" varchar(255) NOT NULL,
	"name" varchar(255) NOT NULL,
	"color" varchar(16),
	"primary" boolean DEFAULT false NOT NULL,
	"selected" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_states" (
	"state_hash" varchar(64) PRIMARY KEY NOT NULL,
	"binding_hash" varchar(64) NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "integration_provider" NOT NULL,
	"code_verifier" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "source" "event_source" DEFAULT 'avenoir' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "external_calendar_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "external_id" varchar(1024);--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "external_url" text;--> statement-breakpoint
ALTER TABLE "calendar_integrations" ADD CONSTRAINT "calendar_integrations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exported_events" ADD CONSTRAINT "exported_events_integration_id_calendar_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."calendar_integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_calendars" ADD CONSTRAINT "external_calendars_integration_id_calendar_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."calendar_integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD CONSTRAINT "oauth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_integration_user_provider" ON "calendar_integrations" USING btree ("user_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "exported_event_unique" ON "exported_events" USING btree ("integration_id","event_id");--> statement-breakpoint
CREATE INDEX "exported_event_integration_idx" ON "exported_events" USING btree ("integration_id");--> statement-breakpoint
CREATE UNIQUE INDEX "external_calendar_unique" ON "external_calendars" USING btree ("integration_id","external_id");--> statement-breakpoint
CREATE INDEX "oauth_state_expires_idx" ON "oauth_states" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_external_calendar_id_external_calendars_id_fk" FOREIGN KEY ("external_calendar_id") REFERENCES "public"."external_calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_external_unique" ON "events" USING btree ("external_calendar_id","external_id") WHERE "events"."external_calendar_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "event_external_source" CHECK (("events"."source" = 'avenoir') = ("events"."external_calendar_id" IS NULL));