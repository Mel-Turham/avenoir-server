import { z } from "zod";
import { paginationQuerySchema } from "@/lib/pagination";
import { taskColumnIconEnum, taskPriorityEnum, userColorEnum } from "@/models";
import { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

const color = z.enum(userColorEnum.enumValues);
const icon = z.enum(taskColumnIconEnum.enumValues);
const priority = z.enum(taskPriorityEnum.enumValues);
const resourceId = z.string().trim().min(1).max(64);

const atLeastOne = <T extends z.ZodObject>(schema: T) =>
  schema.partial().refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `${max} caractères maximum.`)
    .nullable()
    .transform((value) => value || null);

export const columnParamsSchema = workspaceParamsSchema.extend({
  columnId: resourceId,
});
export const categoryParamsSchema = workspaceParamsSchema.extend({
  categoryId: resourceId,
});
export const taskParamsSchema = workspaceParamsSchema.extend({
  taskId: z.uuid("Tâche introuvable."),
});

const columnLabel = z
  .string()
  .trim()
  .min(1, "Le nom est obligatoire.")
  .max(60, "60 caractères maximum.");

export const createColumnSchema = z.strictObject({
  label: columnLabel,
  color: color.default("blue"),
  icon: icon.default("bookmark"),
});
export type CreateColumnInput = z.infer<typeof createColumnSchema>;

export const updateColumnSchema = atLeastOne(
  z.strictObject({ label: columnLabel, color, icon }),
);
export type UpdateColumnInput = z.infer<typeof updateColumnSchema>;

export const moveColumnSchema = z.strictObject({
  beforeId: resourceId.nullable(),
});
export type MoveColumnInput = z.infer<typeof moveColumnSchema>;

export const sortColumnSchema = z.strictObject({
  by: z.enum(["priority", "due"]),
});
export type SortColumnInput = z.infer<typeof sortColumnSchema>;

const categoryName = z
  .string()
  .trim()
  .min(1, "Le nom est obligatoire.")
  .max(60, "60 caractères maximum.");

export const createCategorySchema = z.strictObject({
  name: categoryName,
  color: color.default("blue"),
  description: optionalText(300).optional(),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = atLeastOne(
  z.strictObject({ name: categoryName, color, description: optionalText(300) }),
);
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

const title = z
  .string()
  .trim()
  .min(1, "Le titre est obligatoire.")
  .max(200, "200 caractères maximum.");
const dueDate = z.iso.date("Date invalide (AAAA-MM-JJ).");
const dueTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure invalide (HH:MM).");

export const createTaskSchema = z
  .strictObject({
    title,
    description: optionalText(5000).optional(),
    status: resourceId.optional(),
    priority: priority.default("medium"),
    completed: z.boolean().default(false),
    dueDate: dueDate.nullable().optional(),
    dueTime: dueTime.nullable().optional(),
    categoryId: resourceId.optional(),
    assigneeId: z.uuid().nullable().optional(),
  })
  .refine((data) => !data.dueTime || data.dueDate, {
    message: "Une heure nécessite une date d'échéance.",
    path: ["dueTime"],
  });
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = atLeastOne(
  z.strictObject({
    title,
    description: optionalText(5000),
    status: resourceId,
    priority,
    completed: z.boolean(),
    dueDate: dueDate.nullable(),
    dueTime: dueTime.nullable(),
    categoryId: resourceId,
    assigneeId: z.uuid().nullable(),
  }),
);
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const moveTaskSchema = z.strictObject({
  status: resourceId,
  beforeId: z.uuid().nullable(),
});
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;

export const taskListQuerySchema = paginationQuerySchema.extend({
  status: resourceId.optional(),
  q: z.string().trim().max(200).optional(),
  due: z.enum(["all", "overdue", "today", "week", "none"]).default("all"),
  assigneeId: z.uuid().optional(),
  priority: priority.optional(),
  categoryId: resourceId.optional(),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
