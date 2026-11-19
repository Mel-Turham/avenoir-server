import { Router } from "express";
import { paginationQuerySchema } from "@/lib/pagination";
import { requireAuth } from "@/middlewares/require-auth";
import { validate } from "@/middlewares/validate";
import {
  createCategoryController,
  createColumnController,
  createTaskController,
  deleteCategoryController,
  deleteTaskController,
  getTaskController,
  listCategoriesController,
  listColumnsController,
  listTasksController,
  moveColumnController,
  moveTaskController,
  sortColumnController,
  updateCategoryController,
  updateColumnController,
  updateTaskController,
} from "@/modules/tasks/tasks.controller";
import {
  categoryParamsSchema,
  columnParamsSchema,
  createCategorySchema,
  createColumnSchema,
  createTaskSchema,
  moveColumnSchema,
  moveTaskSchema,
  sortColumnSchema,
  taskListQuerySchema,
  taskParamsSchema,
  updateCategorySchema,
  updateColumnSchema,
  updateTaskSchema,
} from "@/modules/tasks/tasks.schema";
import { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

export const tasksRouter = Router({ mergeParams: true });
tasksRouter.use(requireAuth);

const ws = workspaceParamsSchema;

tasksRouter.get(
  "/task-columns",
  validate({ params: ws, query: paginationQuerySchema }),
  listColumnsController,
);
tasksRouter.post(
  "/task-columns",
  validate({ params: ws, body: createColumnSchema }),
  createColumnController,
);
tasksRouter.patch(
  "/task-columns/:columnId",
  validate({ params: columnParamsSchema, body: updateColumnSchema }),
  updateColumnController,
);
tasksRouter.post(
  "/task-columns/:columnId/move",
  validate({ params: columnParamsSchema, body: moveColumnSchema }),
  moveColumnController,
);
tasksRouter.post(
  "/task-columns/:columnId/sort",
  validate({ params: columnParamsSchema, body: sortColumnSchema }),
  sortColumnController,
);

tasksRouter.get(
  "/categories",
  validate({ params: ws, query: paginationQuerySchema }),
  listCategoriesController,
);
tasksRouter.post(
  "/categories",
  validate({ params: ws, body: createCategorySchema }),
  createCategoryController,
);
tasksRouter.patch(
  "/categories/:categoryId",
  validate({ params: categoryParamsSchema, body: updateCategorySchema }),
  updateCategoryController,
);
tasksRouter.delete(
  "/categories/:categoryId",
  validate({ params: categoryParamsSchema }),
  deleteCategoryController,
);

tasksRouter.get(
  "/tasks",
  validate({ params: ws, query: taskListQuerySchema }),
  listTasksController,
);
tasksRouter.post(
  "/tasks",
  validate({ params: ws, body: createTaskSchema }),
  createTaskController,
);
tasksRouter.get(
  "/tasks/:taskId",
  validate({ params: taskParamsSchema }),
  getTaskController,
);
tasksRouter.patch(
  "/tasks/:taskId",
  validate({ params: taskParamsSchema, body: updateTaskSchema }),
  updateTaskController,
);
tasksRouter.delete(
  "/tasks/:taskId",
  validate({ params: taskParamsSchema }),
  deleteTaskController,
);
tasksRouter.post(
  "/tasks/:taskId/move",
  validate({ params: taskParamsSchema, body: moveTaskSchema }),
  moveTaskController,
);
