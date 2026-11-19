import type { Category, Task, TaskColumn } from "@/models";

export const toTaskColumn = (column: TaskColumn) => ({
  id: column.id,
  label: column.label,
  color: column.color,
  icon: column.icon,
});

export const toCategory = (category: Category) => ({
  id: category.id,
  name: category.name,
  color: category.color,
  ...(category.description ? { description: category.description } : {}),
});

export const toTask = (task: Task) => ({
  id: task.id,
  title: task.title,
  ...(task.description ? { description: task.description } : {}),
  status: task.status,
  priority: task.priority,
  completed: task.completed,
  ...(task.dueDate ? { dueDate: task.dueDate } : {}),
  ...(task.dueTime ? { dueTime: task.dueTime } : {}),
  categoryId: task.categoryId,
  ...(task.assigneeId ? { assigneeId: task.assigneeId } : {}),
  createdById: task.createdById,
  createdAt: task.createdAt,
  updatedAt: task.updatedAt,
});
