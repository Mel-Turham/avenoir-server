import {
  and,
  asc,
  between,
  count,
  eq,
  ilike,
  isNull,
  lt,
  max,
  min,
  ne,
  type SQL,
} from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { type PaginationQuery, pageMeta, pageOffset } from "@/lib/pagination";
import { canOrOwns } from "@/lib/permissions";
import {
  categories,
  events,
  type Task,
  taskColumns,
  tasks,
  users,
  workspaceMembers,
} from "@/models";
import {
  notifySafely,
  notifyTaskAssigned,
  notifyTaskCompleted,
} from "@/modules/notifications/notifications.service";
import { PRIORITY_ORDER } from "@/modules/tasks/tasks.constant";
import {
  toCategory,
  toTask,
  toTaskColumn,
} from "@/modules/tasks/tasks.mapper";
import type {
  CreateCategoryInput,
  CreateColumnInput,
  CreateTaskInput,
  MoveColumnInput,
  MoveTaskInput,
  SortColumnInput,
  TaskListQuery,
  UpdateCategoryInput,
  UpdateColumnInput,
  UpdateTaskInput,
} from "@/modules/tasks/tasks.schema";
import { getAccess, getAccessWith } from "@/modules/workspaces/workspaces.service";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const COLUMN_NOT_FOUND = "Board introuvable";
const CATEGORY_NOT_FOUND = "Catégorie introuvable";
const TASK_NOT_FOUND = "Tâche introuvable";
const MIN_GAP = 1e-6;

const fieldError = (field: string, message: string) =>
  new HttpError(422, message, [{ source: "body", field, message }]);

const slugify = (value: string, separator: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, separator)
    .replace(new RegExp(`^\\${separator}+|\\${separator}+$`, "g"), "");

const uniqueId = (taken: Set<string>, base: string, separator: string) => {
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}${separator}${n++}`;
  return id;
};

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const findColumn = (workspaceId: string, columnId: string) =>
  db.query.taskColumns.findFirst({
    where: and(
      eq(taskColumns.workspaceId, workspaceId),
      eq(taskColumns.id, columnId),
    ),
  });

const findCategory = (workspaceId: string, categoryId: string) =>
  db.query.categories.findFirst({
    where: and(
      eq(categories.workspaceId, workspaceId),
      eq(categories.id, categoryId),
    ),
  });

const getColumnOrThrow = async (workspaceId: string, columnId: string) => {
  const column = await findColumn(workspaceId, columnId);
  if (!column) throw new HttpError(404, COLUMN_NOT_FOUND);
  return column;
};

const getCategoryOrThrow = async (workspaceId: string, categoryId: string) => {
  const category = await findCategory(workspaceId, categoryId);
  if (!category) throw new HttpError(404, CATEGORY_NOT_FOUND);
  return category;
};

const getTaskOrThrow = async (workspaceId: string, taskId: string) => {
  const task = await db.query.tasks.findFirst({
    where: and(eq(tasks.workspaceId, workspaceId), eq(tasks.id, taskId)),
  });
  if (!task) throw new HttpError(404, TASK_NOT_FOUND);
  return task;
};

const assertColumnField = async (workspaceId: string, columnId: string) => {
  if (!(await findColumn(workspaceId, columnId))) {
    throw fieldError("status", "Ce board n'existe pas dans l'espace.");
  }
};

const assertCategoryField = async (workspaceId: string, categoryId: string) => {
  if (!(await findCategory(workspaceId, categoryId))) {
    throw fieldError("categoryId", "Cette catégorie n'existe pas dans l'espace.");
  }
};

const assertAssignee = async (workspaceId: string, assigneeId: string) => {
  const member = await db.query.workspaceMembers.findFirst({
    where: and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(workspaceMembers.userId, assigneeId),
    ),
    columns: { userId: true },
  });
  if (!member) {
    throw fieldError("assigneeId", "Ce membre ne fait pas partie de l'espace.");
  }
};

const firstColumnId = async (workspaceId: string) => {
  const [column] = await db
    .select({ id: taskColumns.id })
    .from(taskColumns)
    .where(eq(taskColumns.workspaceId, workspaceId))
    .orderBy(asc(taskColumns.position))
    .limit(1);
  if (!column) {
    throw fieldError("status", "Créez d'abord un board pour ajouter des tâches.");
  }
  return column.id;
};

const firstCategoryId = async (workspaceId: string) => {
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.workspaceId, workspaceId))
    .orderBy(asc(categories.position))
    .limit(1);
  if (!category) throw fieldError("categoryId", "L'espace n'a aucune catégorie.");
  return category.id;
};

const columnTasks = (workspaceId: string, status: string) =>
  and(eq(tasks.workspaceId, workspaceId), eq(tasks.status, status));

const topPosition = async (tx: Tx | typeof db, workspaceId: string, status: string) => {
  const [row] = await tx
    .select({ value: min(tasks.position) })
    .from(tasks)
    .where(columnTasks(workspaceId, status));
  return row?.value === null || row?.value === undefined ? 1 : row.value - 1;
};

const bottomPosition = async (tx: Tx | typeof db, workspaceId: string, status: string) => {
  const [row] = await tx
    .select({ value: max(tasks.position) })
    .from(tasks)
    .where(columnTasks(workspaceId, status));
  return row?.value === null || row?.value === undefined ? 1 : row.value + 1;
};

const renumberColumnTasks = async (
  tx: Tx,
  workspaceId: string,
  status: string,
  ordered?: Pick<Task, "id">[],
) => {
  const rows =
    ordered ??
    (await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(columnTasks(workspaceId, status))
      .orderBy(asc(tasks.position), asc(tasks.createdAt), asc(tasks.id)));
  for (const [index, row] of rows.entries()) {
    await tx
      .update(tasks)
      .set({ position: index + 1 })
      .where(eq(tasks.id, row.id));
  }
};

const positionBefore = async (
  tx: Tx,
  workspaceId: string,
  status: string,
  target: Pick<Task, "id" | "position">,
  movingId: string,
) => {
  const [previous] = await tx
    .select({ value: max(tasks.position) })
    .from(tasks)
    .where(
      and(
        columnTasks(workspaceId, status),
        lt(tasks.position, target.position),
        ne(tasks.id, movingId),
      ),
    );
  const prev = previous?.value ?? null;
  if (prev === null) return target.position - 1;
  if (target.position - prev < MIN_GAP) return null;
  return (prev + target.position) / 2;
};

const zonedToday = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const shiftDate = (isoDate: string, days: number) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const dueFilter = (due: TaskListQuery["due"], today: string): SQL | undefined => {
  switch (due) {
    case "all":
      return undefined;
    case "none":
      return isNull(tasks.dueDate);
    case "overdue":
      return and(eq(tasks.completed, false), lt(tasks.dueDate, today));
    case "today":
      return eq(tasks.dueDate, today);
    case "week": {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      const monday = shiftDate(today, -((weekday + 6) % 7));
      return between(tasks.dueDate, monday, shiftDate(monday, 6));
    }
  }
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

export const listColumnsService = async (
  userId: string,
  workspaceId: string,
  page: PaginationQuery,
) => {
  await getAccess(workspaceId, userId);
  const where = eq(taskColumns.workspaceId, workspaceId);
  const [rows, total] = await Promise.all([
    db
      .select()
      .from(taskColumns)
      .where(where)
      .orderBy(asc(taskColumns.position), asc(taskColumns.createdAt))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(taskColumns, where),
  ]);
  return { taskColumns: rows.map(toTaskColumn), pagination: pageMeta(page, total) };
};

export const createColumnService = async (
  userId: string,
  workspaceId: string,
  { label, color, icon }: CreateColumnInput,
) => {
  await getAccessWith(workspaceId, userId, "boards:manage");
  const existing = await db
    .select({ id: taskColumns.id, label: taskColumns.label, position: taskColumns.position })
    .from(taskColumns)
    .where(eq(taskColumns.workspaceId, workspaceId));

  if (existing.some((c) => sameName(c.label, label))) {
    throw new HttpError(409, "Un board porte déjà ce nom.");
  }

  const id = uniqueId(
    new Set(existing.map((c) => c.id)),
    slugify(label, "_") || "board",
    "_",
  );
  const position = Math.max(0, ...existing.map((c) => c.position)) + 1;

  const [column] = await db
    .insert(taskColumns)
    .values({ workspaceId, id, label, color, icon, position })
    .returning();
  if (!column) throw new HttpError(500, "Impossible de créer le board");
  return toTaskColumn(column);
};

export const updateColumnService = async (
  userId: string,
  workspaceId: string,
  columnId: string,
  input: UpdateColumnInput,
) => {
  await getAccessWith(workspaceId, userId, "boards:manage");
  await getColumnOrThrow(workspaceId, columnId);

  if (input.label) {
    const others = await db
      .select({ label: taskColumns.label })
      .from(taskColumns)
      .where(and(eq(taskColumns.workspaceId, workspaceId), ne(taskColumns.id, columnId)));
    if (others.some((c) => sameName(c.label, input.label as string))) {
      throw new HttpError(409, "Un board porte déjà ce nom.");
    }
  }

  const [column] = await db
    .update(taskColumns)
    .set(input)
    .where(and(eq(taskColumns.workspaceId, workspaceId), eq(taskColumns.id, columnId)))
    .returning();
  if (!column) throw new HttpError(404, COLUMN_NOT_FOUND);
  return toTaskColumn(column);
};

export const moveColumnService = async (
  userId: string,
  workspaceId: string,
  columnId: string,
  { beforeId }: MoveColumnInput,
) => {
  await getAccessWith(workspaceId, userId, "boards:manage");
  const moving = await getColumnOrThrow(workspaceId, columnId);

  const ordered = await db
    .select()
    .from(taskColumns)
    .where(and(eq(taskColumns.workspaceId, workspaceId), ne(taskColumns.id, columnId)))
    .orderBy(asc(taskColumns.position), asc(taskColumns.createdAt));

  let at = ordered.length;
  if (beforeId) {
    at = ordered.findIndex((c) => c.id === beforeId);
    if (at === -1) throw fieldError("beforeId", "Ce board n'existe pas dans l'espace.");
  }
  const next = [...ordered.slice(0, at), moving, ...ordered.slice(at)];

  await db.transaction(async (tx) => {
    for (const [index, column] of next.entries()) {
      await tx
        .update(taskColumns)
        .set({ position: index + 1 })
        .where(and(eq(taskColumns.workspaceId, workspaceId), eq(taskColumns.id, column.id)));
    }
  });

  return next.map(toTaskColumn);
};

export const sortColumnService = async (
  userId: string,
  workspaceId: string,
  columnId: string,
  { by }: SortColumnInput,
) => {
  await getAccess(workspaceId, userId);
  const column = await getColumnOrThrow(workspaceId, columnId);

  const rows = await db
    .select({ id: tasks.id, priority: tasks.priority, dueDate: tasks.dueDate })
    .from(tasks)
    .where(columnTasks(workspaceId, columnId))
    .orderBy(asc(tasks.position), asc(tasks.createdAt), asc(tasks.id));

  const sorted = [...rows].sort((a, b) =>
    by === "priority"
      ? PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
      : (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31"),
  );

  await db.transaction((tx) => renumberColumnTasks(tx, workspaceId, columnId, sorted));
  return { taskColumn: toTaskColumn(column), sortedTasks: sorted.length };
};

export const listCategoriesService = async (
  userId: string,
  workspaceId: string,
  page: PaginationQuery,
) => {
  await getAccess(workspaceId, userId);
  const where = eq(categories.workspaceId, workspaceId);
  const [rows, total] = await Promise.all([
    db
      .select()
      .from(categories)
      .where(where)
      .orderBy(asc(categories.position), asc(categories.createdAt))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(categories, where),
  ]);
  return { categories: rows.map(toCategory), pagination: pageMeta(page, total) };
};

export const createCategoryService = async (
  userId: string,
  workspaceId: string,
  { name, color, description }: CreateCategoryInput,
) => {
  await getAccessWith(workspaceId, userId, "categories:manage");
  const existing = await db
    .select({ id: categories.id, name: categories.name, position: categories.position })
    .from(categories)
    .where(eq(categories.workspaceId, workspaceId));

  if (existing.some((c) => sameName(c.name, name))) {
    throw new HttpError(409, "Une catégorie porte déjà ce nom.");
  }

  const slug = slugify(name, "-");
  const id = uniqueId(
    new Set(existing.map((c) => c.id)),
    slug ? `cat-${slug}` : "cat",
    "-",
  );
  const position = Math.max(0, ...existing.map((c) => c.position)) + 1;

  const [category] = await db
    .insert(categories)
    .values({ workspaceId, id, name, color, description: description ?? null, position })
    .returning();
  if (!category) throw new HttpError(500, "Impossible de créer la catégorie");
  return toCategory(category);
};

export const updateCategoryService = async (
  userId: string,
  workspaceId: string,
  categoryId: string,
  input: UpdateCategoryInput,
) => {
  await getAccessWith(workspaceId, userId, "categories:manage");
  await getCategoryOrThrow(workspaceId, categoryId);

  if (input.name) {
    const others = await db
      .select({ name: categories.name })
      .from(categories)
      .where(and(eq(categories.workspaceId, workspaceId), ne(categories.id, categoryId)));
    if (others.some((c) => sameName(c.name, input.name as string))) {
      throw new HttpError(409, "Une catégorie porte déjà ce nom.");
    }
  }

  const [category] = await db
    .update(categories)
    .set(input)
    .where(and(eq(categories.workspaceId, workspaceId), eq(categories.id, categoryId)))
    .returning();
  if (!category) throw new HttpError(404, CATEGORY_NOT_FOUND);
  return toCategory(category);
};

export const deleteCategoryService = async (
  userId: string,
  workspaceId: string,
  categoryId: string,
) => {
  await getAccessWith(workspaceId, userId, "categories:manage");
  await getCategoryOrThrow(workspaceId, categoryId);

  const [fallback] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.workspaceId, workspaceId), ne(categories.id, categoryId)))
    .orderBy(asc(categories.position), asc(categories.createdAt))
    .limit(1);
  if (!fallback) {
    const inUse = and(
      eq(tasks.workspaceId, workspaceId),
      eq(tasks.categoryId, categoryId),
    );
    const eventsInUse = and(
      eq(events.workspaceId, workspaceId),
      eq(events.categoryId, categoryId),
    );
    const [taskCount, eventCount] = await Promise.all([
      db.$count(tasks, inUse),
      db.$count(events, eventsInUse),
    ]);
    if (taskCount + eventCount > 0) {
      throw new HttpError(
        400,
        "Impossible de supprimer la dernière catégorie tant que des tâches ou des événements l'utilisent. Créez d'abord une autre catégorie.",
      );
    }
    await db
      .delete(categories)
      .where(and(eq(categories.workspaceId, workspaceId), eq(categories.id, categoryId)));
    return { fallbackCategoryId: null, movedTasks: 0, movedEvents: 0 };
  }

  const { movedTasks, movedEvents } = await db.transaction(async (tx) => {
    const tasksMoved = await tx
      .update(tasks)
      .set({ categoryId: fallback.id })
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.categoryId, categoryId)))
      .returning({ id: tasks.id });
    const eventsMoved = await tx
      .update(events)
      .set({ categoryId: fallback.id })
      .where(and(eq(events.workspaceId, workspaceId), eq(events.categoryId, categoryId)))
      .returning({ id: events.id });
    await tx
      .delete(categories)
      .where(and(eq(categories.workspaceId, workspaceId), eq(categories.id, categoryId)));
    return { movedTasks: tasksMoved.length, movedEvents: eventsMoved.length };
  });

  return { fallbackCategoryId: fallback.id, movedTasks, movedEvents };
};

export const listTasksService = async (
  userId: string,
  workspaceId: string,
  { page, limit, status, q, due, assigneeId, priority, categoryId }: TaskListQuery,
) => {
  await getAccess(workspaceId, userId);

  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { timezone: true },
  });
  const today = zonedToday(user?.timezone ?? "Europe/Paris");

  const where = and(
    eq(tasks.workspaceId, workspaceId),
    status ? eq(tasks.status, status) : undefined,
    q ? ilike(tasks.title, `%${escapeLike(q)}%`) : undefined,
    dueFilter(due, today),
    assigneeId ? eq(tasks.assigneeId, assigneeId) : undefined,
    priority ? eq(tasks.priority, priority) : undefined,
    categoryId ? eq(tasks.categoryId, categoryId) : undefined,
  );

  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ task: tasks })
      .from(tasks)
      .innerJoin(
        taskColumns,
        and(
          eq(taskColumns.workspaceId, tasks.workspaceId),
          eq(taskColumns.id, tasks.status),
        ),
      )
      .where(where)
      .orderBy(
        asc(taskColumns.position),
        asc(tasks.position),
        asc(tasks.createdAt),
        asc(tasks.id),
      )
      .limit(limit)
      .offset(pageOffset({ page, limit })),
    db.select({ value: count() }).from(tasks).where(where),
  ]);

  return {
    tasks: rows.map((r) => toTask(r.task)),
    pagination: pageMeta({ page, limit }, totalRow?.value ?? 0),
  };
};

export const getTaskService = async (
  userId: string,
  workspaceId: string,
  taskId: string,
) => {
  await getAccess(workspaceId, userId);
  return toTask(await getTaskOrThrow(workspaceId, taskId));
};

export const createTaskService = async (
  userId: string,
  workspaceId: string,
  input: CreateTaskInput,
) => {
  await getAccess(workspaceId, userId);

  const status = input.status ?? (await firstColumnId(workspaceId));
  if (input.status) await assertColumnField(workspaceId, status);
  const categoryId = input.categoryId ?? (await firstCategoryId(workspaceId));
  if (input.categoryId) await assertCategoryField(workspaceId, categoryId);
  if (input.assigneeId) await assertAssignee(workspaceId, input.assigneeId);

  const task = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(tasks)
      .values({
        workspaceId,
        title: input.title,
        description: input.description ?? null,
        status,
        priority: input.priority,
        completed: input.completed,
        dueDate: input.dueDate ?? null,
        dueTime: input.dueDate ? (input.dueTime ?? null) : null,
        categoryId,
        assigneeId: input.assigneeId ?? null,
        position: await topPosition(tx, workspaceId, status),
        createdById: userId,
      })
      .returning();
    return created;
  });
  if (!task) throw new HttpError(500, "Impossible de créer la tâche");
  notifySafely(() => notifyTaskAssigned(task, userId));
  return toTask(task);
};

export const updateTaskService = async (
  userId: string,
  workspaceId: string,
  taskId: string,
  input: UpdateTaskInput,
) => {
  await getAccess(workspaceId, userId);
  const current = await getTaskOrThrow(workspaceId, taskId);

  const statusChanged = input.status !== undefined && input.status !== current.status;
  if (statusChanged) await assertColumnField(workspaceId, input.status as string);
  if (input.categoryId) await assertCategoryField(workspaceId, input.categoryId);
  if (input.assigneeId) await assertAssignee(workspaceId, input.assigneeId);

  const dueDate = input.dueDate !== undefined ? input.dueDate : current.dueDate;
  const requestedTime = input.dueTime !== undefined ? input.dueTime : current.dueTime;
  if (input.dueTime && !dueDate) {
    throw fieldError("dueTime", "Une heure nécessite une date d'échéance.");
  }
  const dueTime = dueDate ? requestedTime : null;

  const task = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(tasks)
      .set({
        ...input,
        dueDate,
        dueTime,
        ...(statusChanged && {
          position: await topPosition(tx, workspaceId, input.status as string),
        }),
      })
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.id, taskId)))
      .returning();
    return updated;
  });
  if (!task) throw new HttpError(404, TASK_NOT_FOUND);
  if (task.assigneeId && task.assigneeId !== current.assigneeId) {
    notifySafely(() => notifyTaskAssigned(task, userId));
  }
  if (task.completed && !current.completed) {
    notifySafely(() => notifyTaskCompleted(task, userId));
  }
  return toTask(task);
};

export const deleteTaskService = async (
  userId: string,
  workspaceId: string,
  taskId: string,
) => {
  const { membership } = await getAccess(workspaceId, userId);
  const task = await getTaskOrThrow(workspaceId, taskId);
  if (!canOrOwns(membership.role, "tasks:delete:any", task.createdById, userId)) {
    throw new HttpError(
      403,
      "Seuls la personne qui a créé la tâche, l'owner et les admins peuvent la supprimer.",
    );
  }
  const [deleted] = await db
    .delete(tasks)
    .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.id, taskId)))
    .returning({ id: tasks.id });
  if (!deleted) throw new HttpError(404, TASK_NOT_FOUND);
};

export const moveTaskService = async (
  userId: string,
  workspaceId: string,
  taskId: string,
  { status, beforeId }: MoveTaskInput,
) => {
  await getAccess(workspaceId, userId);
  await getTaskOrThrow(workspaceId, taskId);
  await assertColumnField(workspaceId, status);

  let target: Pick<Task, "id" | "position"> | undefined;
  if (beforeId) {
    if (beforeId === taskId) {
      throw fieldError("beforeId", "Une tâche ne peut pas être placée avant elle-même.");
    }
    target = await db.query.tasks.findFirst({
      where: and(columnTasks(workspaceId, status), eq(tasks.id, beforeId)),
      columns: { id: true, position: true },
    });
    if (!target) {
      throw fieldError("beforeId", "Cette tâche n'est pas dans le board de destination.");
    }
  }

  const task = await db.transaction(async (tx) => {
    let position = target
      ? await positionBefore(tx, workspaceId, status, target, taskId)
      : await bottomPosition(tx, workspaceId, status);

    if (position === null && target) {
      await renumberColumnTasks(tx, workspaceId, status);
      const [refreshed] = await tx
        .select({ id: tasks.id, position: tasks.position })
        .from(tasks)
        .where(eq(tasks.id, target.id));
      position = refreshed
        ? await positionBefore(tx, workspaceId, status, refreshed, taskId)
        : null;
    }

    const [moved] = await tx
      .update(tasks)
      .set({ status, position: position ?? (await bottomPosition(tx, workspaceId, status)) })
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.id, taskId)))
      .returning();
    return moved;
  });
  if (!task) throw new HttpError(404, TASK_NOT_FOUND);
  return toTask(task);
};
