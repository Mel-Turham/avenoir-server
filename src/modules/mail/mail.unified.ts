import { HttpError } from "@/lib/http-error";
import type { MailAccount } from "@/models";
import { listMailAccounts } from "@/modules/mail/mail.account";
import type { MailSummary } from "@/modules/mail/mail.mapper";
import { decorateSenders } from "@/modules/mail/mail.senders";
import { type UnifiedCursor, type UnifiedInboxQuery, unifiedCursorSchema } from "@/modules/mail/mail.schema";
import { findProvider } from "@/modules/mail/providers";

export type UnifiedMessage = MailSummary & { accountId: string; senderLogo: string | null };

const MAX_ACCOUNT_ERROR = 200;

const invalidCursor = () =>
  new HttpError(422, "Curseur invalide.", [{ source: "query", field: "cursor", message: "Curseur invalide." }]);

const decodeCursor = (cursor: string): UnifiedCursor => {
  try {
    const parsed = unifiedCursorSchema.safeParse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    if (parsed.success) return parsed.data;
  } catch {}
  throw invalidCursor();
};

const encodeCursor = (state: UnifiedCursor) =>
  Object.keys(state).length > 0 ? Buffer.from(JSON.stringify(state), "utf8").toString("base64url") : null;

const timeOf = (message: MailSummary) => {
  const value = message.receivedAt ?? message.sentAt;
  return value ? Date.parse(value) : 0;
};

const usable = (account: MailAccount) => account.status !== "revoked" && Boolean(findProvider(account.provider)?.available());

export const unifiedInboxService = async (userId: string, { limit, cursor, unread }: UnifiedInboxQuery) => {
  const accounts = (await listMailAccounts(userId)).filter(usable);
  const state: UnifiedCursor = cursor
    ? decodeCursor(cursor)
    : Object.fromEntries(accounts.map((a) => [a.id, { c: null, s: 0 }]));

  const targets = accounts.filter((a) => state[a.id]);
  const errors: { accountId: string; message: string }[] = [];

  const pages = await Promise.all(
    targets.map(async (account) => {
      const position = state[account.id] ?? { c: null, s: 0 };
      const provider = findProvider(account.provider);
      if (!provider) return null;
      try {
        const page = await provider.listMessages(account, {
          folder: "inbox",
          limit,
          ...(position.c ? { cursor: position.c } : {}),
          ...(unread ? { unread: true } : {}),
        });
        return { account, position, page, items: page.messages.slice(position.s) };
      } catch (err) {
        const failure = await provider.toHttpError(account, err, "Boîte de réception introuvable.");
        const message = failure instanceof HttpError ? failure.message : "Boîte de réception indisponible.";
        errors.push({ accountId: account.id, message: message.slice(0, MAX_ACCOUNT_ERROR) });
        return null;
      }
    }),
  );

  const merged = pages
    .flatMap((entry) => (entry ? entry.items.map((message) => ({ message, accountId: entry.account.id })) : []))
    .sort((a, b) => timeOf(b.message) - timeOf(a.message))
    .slice(0, limit);

  const next: UnifiedCursor = {};
  for (const entry of pages) {
    if (!entry) continue;
    const consumed = merged.filter((m) => m.accountId === entry.account.id).length;
    if (consumed < entry.items.length) {
      next[entry.account.id] = { c: entry.position.c, s: entry.position.s + consumed };
    } else if (entry.page.nextCursor) {
      next[entry.account.id] = { c: entry.page.nextCursor, s: 0 };
    }
  }

  return {
    messages: (await decorateSenders(userId, merged.map(({ message }) => message))).map(
      (message, index): UnifiedMessage => ({ ...message, accountId: merged[index]?.accountId ?? "" }),
    ),
    nextCursor: encodeCursor(next),
    errors,
  };
};
