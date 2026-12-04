import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { sealSecret } from "@/lib/secret-box";
import { mailAccounts } from "@/models";
import { CallbackError } from "@/modules/integrations/oauth-state";
import { countMailAccounts } from "@/modules/mail/mail.account";
import { MAX_MAIL_ACCOUNTS } from "@/modules/mail/mail.schema";

export type OauthMailGrant = {
  accountId: string;
  email: string;
  displayName: string | null;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  scopes: string;
};

const sameEmail = (email: string) => sql`lower(${mailAccounts.email}) = lower(${email})`;

export const saveOauthMailAccount = async (userId: string, provider: "outlook" | "gmail", grant: OauthMailGrant) => {
  const values = {
    email: grant.email,
    displayName: grant.displayName,
    refreshToken: sealSecret(grant.refreshToken),
    accessToken: sealSecret(grant.accessToken),
    accessTokenExpiresAt: grant.expiresAt,
    scopes: grant.scopes,
    status: "active" as const,
    lastError: null,
  };

  const existing = await db.query.mailAccounts.findFirst({
    where: and(
      eq(mailAccounts.userId, userId),
      eq(mailAccounts.provider, provider),
      eq(mailAccounts.accountId, grant.accountId),
    ),
  });

  const clash = await db.query.mailAccounts.findFirst({
    where: and(
      eq(mailAccounts.userId, userId),
      existing ? ne(mailAccounts.id, existing.id) : undefined,
      sameEmail(grant.email),
    ),
    columns: { id: true },
  });
  if (clash) throw new CallbackError("already_connected", "mail");
  if (!existing && (await countMailAccounts(userId)) >= MAX_MAIL_ACCOUNTS) {
    throw new CallbackError("too_many_accounts", "mail");
  }

  const [account] = existing
    ? await db.update(mailAccounts).set(values).where(eq(mailAccounts.id, existing.id)).returning()
    : await db
        .insert(mailAccounts)
        .values({ userId, provider, accountId: grant.accountId, ...values })
        .returning();
  if (!account) throw new CallbackError("failed", "mail");
  return account;
};
