CREATE TABLE "mail_trusted_senders" (
	"user_id" uuid NOT NULL,
	"email" varchar(320) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_trusted_senders" ADD CONSTRAINT "mail_trusted_senders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_trusted_sender_unique" ON "mail_trusted_senders" USING btree ("user_id","email");