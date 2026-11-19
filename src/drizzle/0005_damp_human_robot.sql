CREATE TYPE "public"."invitation_status" AS ENUM('pending', 'accepted', 'declined', 'revoked', 'expired');--> statement-breakpoint
DROP INDEX "workspace_invitation_email";--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD COLUMN "status" "invitation_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD COLUMN "responded_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_invitation_pending_email" ON "workspace_invitations" USING btree ("workspace_id","email") WHERE "workspace_invitations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "workspace_invitation_email_idx" ON "workspace_invitations" USING btree ("email");