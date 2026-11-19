CREATE TYPE "public"."task_column_icon" AS ENUM('todo', 'in_progress', 'done', 'bookmark', 'flag', 'idea', 'rocket', 'checklist', 'bug', 'star', 'flash', 'target');--> statement-breakpoint
CREATE TYPE "public"."task_priority" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TABLE "categories" (
	"workspace_id" uuid NOT NULL,
	"id" varchar(64) NOT NULL,
	"name" varchar(60) NOT NULL,
	"color" "user_color" DEFAULT 'blue' NOT NULL,
	"description" varchar(300),
	"position" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "task_columns" (
	"workspace_id" uuid NOT NULL,
	"id" varchar(64) NOT NULL,
	"label" varchar(60) NOT NULL,
	"color" "user_color" DEFAULT 'blue' NOT NULL,
	"icon" "task_column_icon" DEFAULT 'bookmark' NOT NULL,
	"position" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_columns_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"status" varchar(64) NOT NULL,
	"priority" "task_priority" DEFAULT 'medium' NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"due_date" date,
	"due_time" varchar(5),
	"category_id" varchar(64) NOT NULL,
	"assignee_id" uuid,
	"position" double precision NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_due_time_format" CHECK ("tasks"."due_time" IS NULL OR "tasks"."due_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "task_due_time_needs_date" CHECK ("tasks"."due_time" IS NULL OR "tasks"."due_date" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_columns" ADD CONSTRAINT "task_columns_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "task_column_fk" FOREIGN KEY ("workspace_id","status") REFERENCES "public"."task_columns"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "task_category_fk" FOREIGN KEY ("workspace_id","category_id") REFERENCES "public"."categories"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "category_position_idx" ON "categories" USING btree ("workspace_id","position");--> statement-breakpoint
CREATE INDEX "task_column_position_idx" ON "task_columns" USING btree ("workspace_id","position");--> statement-breakpoint
CREATE INDEX "task_board_idx" ON "tasks" USING btree ("workspace_id","status","position");--> statement-breakpoint
CREATE INDEX "task_assignee_idx" ON "tasks" USING btree ("assignee_id");--> statement-breakpoint
INSERT INTO "categories" ("workspace_id", "id", "name", "color", "description", "position")
SELECT w."id", d."id", d."name", d."color"::"user_color", d."description", d."position"
FROM "workspaces" w
CROSS JOIN (VALUES
  ('cat-meeting', 'Réunion', 'blue', 'Réunions d''équipe et points de synchro', 1),
  ('cat-focus', 'Travail concentré', 'purple', 'Blocs de travail sans interruption', 2),
  ('cat-client', 'Client', 'pink', 'Rendez-vous et appels clients', 3),
  ('cat-personal', 'Personnel', 'green', 'Pauses, déjeuners, rendez-vous perso', 4),
  ('cat-sport', 'Sport', 'orange', 'Activité physique', 5),
  ('cat-leave', 'Congé', 'cyan', 'Absences et jours off', 6)
) AS d("id", "name", "color", "description", "position")
ON CONFLICT DO NOTHING;
