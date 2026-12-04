CREATE TYPE "public"."mail_provider" AS ENUM('outlook', 'gmail', 'imap');--> statement-breakpoint
CREATE TYPE "public"."mail_security" AS ENUM('tls', 'starttls');--> statement-breakpoint
DROP INDEX "mail_account_user_provider";--> statement-breakpoint
ALTER TABLE "mail_accounts" ALTER COLUMN "provider" SET DATA TYPE "public"."mail_provider" USING "provider"::text::"public"."mail_provider";--> statement-breakpoint
ALTER TABLE "mail_accounts" ALTER COLUMN "account_email" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_accounts" ALTER COLUMN "refresh_token" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_accounts" ALTER COLUMN "scopes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "display_name" varchar(120);--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "imap_host" varchar(255);--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "imap_port" integer;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "imap_security" "mail_security";--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "smtp_host" varchar(255);--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "smtp_port" integer;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "smtp_security" "mail_security";--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "username" varchar(255);--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "password" text;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_account_user_email" ON "mail_accounts" USING btree ("user_id",lower("account_email"));--> statement-breakpoint
CREATE UNIQUE INDEX "mail_account_user_identity" ON "mail_accounts" USING btree ("user_id","provider","account_id");--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_account_credentials" CHECK (CASE WHEN "mail_accounts"."provider" = 'imap'
        THEN "mail_accounts"."password" IS NOT NULL AND "mail_accounts"."username" IS NOT NULL
          AND "mail_accounts"."imap_host" IS NOT NULL AND "mail_accounts"."imap_port" IS NOT NULL AND "mail_accounts"."imap_security" IS NOT NULL
          AND "mail_accounts"."smtp_host" IS NOT NULL AND "mail_accounts"."smtp_port" IS NOT NULL AND "mail_accounts"."smtp_security" IS NOT NULL
        ELSE "mail_accounts"."refresh_token" IS NOT NULL AND "mail_accounts"."scopes" IS NOT NULL END);