ALTER TYPE "public"."integration_provider" ADD VALUE 'outlook';--> statement-breakpoint
CREATE TABLE "mail_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "integration_provider" NOT NULL,
	"account_id" varchar(255) NOT NULL,
	"account_email" varchar(255),
	"refresh_token" text NOT NULL,
	"access_token" text,
	"access_token_expires_at" timestamp with time zone,
	"scopes" text NOT NULL,
	"status" "integration_status" DEFAULT 'active' NOT NULL,
	"last_error" varchar(500),
	"inbox_folder_id" varchar(512),
	"subscription_id" varchar(255),
	"subscription_secret_hash" varchar(64),
	"subscription_expires_at" timestamp with time zone,
	"delta_link" text,
	"polled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_account_user_provider" ON "mail_accounts" USING btree ("user_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_account_subscription" ON "mail_accounts" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "mail_account_status_idx" ON "mail_accounts" USING btree ("status");