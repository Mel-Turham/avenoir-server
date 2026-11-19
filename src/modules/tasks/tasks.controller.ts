import type { Request, Response } from "express";
import type { z } from "zod";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import type { PaginationQuery } from "@/lib/pagination";
import { validatedQuery } from "@/middlewares/validate";
import type {
  CreateCategoryInput,
  CreateColumnInput,
  CreateTaskInput,
  categoryParamsSchema,
  columnParamsSchema,
  MoveColumnInput,
  MoveTaskInput,
  SortColumnInput,
  TaskListQuery,
  taskParamsSchema,
  UpdateCategoryInput,
  UpdateColumnInput,
  UpdateTaskInput,
} from "@/modules/tasks/tasks.schema";
import {
  createCategoryService,
  createColumnService,
  createTaskService,
  deleteCategoryService,
  deleteTaskService,
  getTaskService,
  listCategoriesService,
  listColumnsService,
  listTasksService,
  moveColumnService,
  moveTaskService,
  sortColumnService,
  updateCategoryService,
  updateColumnService,
  updateTaskService,
} from "@/modules/tasks/tasks.service";
import type { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

type WorkspaceParams = z.infer<typeof workspaceParamsSchema>;
type ColumnParams = z.infer<typeof columnParamsSchema>;
type CategoryParams = z.infer<typeof categoryParamsSchema>;
type TaskParams = z.infer<typeof taskParamsSchema>;

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const listColumnsController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const result = await listColumnsService(
    currentUserId(req),
    req.params.workspaceId,
    validatedQuery<PaginationQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const createColumnController = async (
  req: Request<WorkspaceParams, unknown, CreateColumnInput>,
  res: Response,
) => {
  const taskColumn = await createColumnService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { taskColumn }, 201);
};

export const updateColumnController = async (
  req: Request<ColumnParams, unknown, UpdateColumnInput>,
  res: Response,
) => {
  const taskColumn = await updateColumnService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.columnId,
    req.body,
  );
  return sendSuccessResponse(res, { taskColumn });
};

export const moveColumnController = async (
  req: Request<ColumnParams, unknown, MoveColumnInput>,
  res: Response,
) => {
  const taskColumns = await moveColumnService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.columnId,
    req.body,
  );
  return sendSuccessResponse(res, { taskColumns });
};

export const sortColumnController = async (
  req: Request<ColumnParams, unknown, SortColumnInput>,
  res: Response,
) => {
  const result = await sortColumnService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.columnId,
    req.body,
  );
  return sendSuccessResponse(res, result);
};

export const listCategoriesController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const result = await listCategoriesService(
    currentUserId(req),
    req.params.workspaceId,
    validatedQuery<PaginationQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const createCategoryController = async (
  req: Request<WorkspaceParams, unknown, CreateCategoryInput>,
  res: Response,
) => {
  const category = await createCategoryService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { category }, 201);
};

export const updateCategoryController = async (
  req: Request<CategoryParams, unknown, UpdateCategoryInput>,
  res: Response,
) => {
  const category = await updateCategoryService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.categoryId,
    req.body,
  );
  return sendSuccessResponse(res, { category });
};

export const deleteCategoryController = async (
  req: Request<CategoryParams>,
  res: Response,
) => {
  const result = await deleteCategoryService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.categoryId,
  );
  return sendSuccessResponse(res, result);
};

export const listTasksController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const result = await listTasksService(
    currentUserId(req),
    req.params.workspaceId,
    validatedQuery<TaskListQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const createTaskController = async (
  req: Request<WorkspaceParams, unknown, CreateTaskInput>,
  res: Response,
) => {
  const task = await createTaskService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { task }, 201);
};

export const getTaskController = async (
  req: Request<TaskParams>,
  res: Response,
) => {
  const task = await getTaskService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.taskId,
  );
  return sendSuccessResponse(res, { task });
};

export const updateTaskController = async (
  req: Request<TaskParams, unknown, UpdateTaskInput>,
  res: Response,
) => {
  const task = await updateTaskService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.taskId,
    req.body,
  );
  return sendSuccessResponse(res, { task });
};

export const deleteTaskController = async (
  req: Request<TaskParams>,
  res: Response,
) => {
  await deleteTaskService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.taskId,
  );
  return res.status(204).end();
};

export const moveTaskController = async (
  req: Request<TaskParams, unknown, MoveTaskInput>,
  res: Response,
) => {
  const task = await moveTaskService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.taskId,
    req.body,
  );
  return sendSuccessResponse(res, { task });
};
