import type { db } from "@/config/db";
import { categories } from "@/models";
import { DEFAULT_CATEGORIES } from "@/modules/tasks/tasks.constant";

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const seedWorkspaceDefaults = async (tx: DbOrTx, workspaceId: string) => {
  await tx
    .insert(categories)
    .values(
      DEFAULT_CATEGORIES.map((category, index) => ({
        ...category,
        workspaceId,
        position: index + 1,
      })),
    )
    .onConflictDoNothing();
};
