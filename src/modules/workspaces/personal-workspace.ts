import type { db } from "@/config/db";
import { type User, workspaceMembers, workspaces } from "@/models";
import { seedWorkspaceDefaults } from "@/modules/tasks/defaults";
import { PERSONAL_WORKSPACE_NAME } from "@/modules/workspaces/workspaces.constant";

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const createPersonalWorkspace = async (
  tx: DbOrTx,
  user: Pick<User, "id" | "color">,
) => {
  const [created] = await tx
    .insert(workspaces)
    .values({
      name: PERSONAL_WORKSPACE_NAME,
      color: user.color,
      kind: "personal",
      ownerId: user.id,
    })
    .onConflictDoNothing()
    .returning({ id: workspaces.id });
  if (!created) return;

  await tx
    .insert(workspaceMembers)
    .values({ workspaceId: created.id, userId: user.id, role: "owner" });
  await seedWorkspaceDefaults(tx, created.id);
};
