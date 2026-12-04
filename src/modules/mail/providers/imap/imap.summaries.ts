import type { FetchMessageObject, ImapFlow } from "imapflow";
import { ImapNotFoundError } from "@/modules/mail/providers/imap/imap.ids";
import {
  decodePreview,
  findTextPart,
  PREVIEW_BYTES,
  SUMMARY_QUERY,
  type TextPart,
  toImapSummary,
} from "@/modules/mail/providers/imap/imap.mapper";

const addPreviews = async (client: ImapFlow, messages: FetchMessageObject[]) => {
  const previews = new Map<number, string>();
  const groups = new Map<string, { uids: number[]; parts: Map<number, TextPart> }>();
  for (const message of messages) {
    const part = findTextPart(message.bodyStructure);
    if (!part) continue;
    const group = groups.get(part.part) ?? { uids: [] as number[], parts: new Map<number, TextPart>() };
    group.uids.push(message.uid);
    group.parts.set(message.uid, part);
    groups.set(part.part, group);
  }
  for (const [key, group] of groups) {
    const fetched = await client.fetchAll(
      group.uids,
      { uid: true, bodyParts: [{ key, maxLength: PREVIEW_BYTES }] },
      { uid: true },
    );
    for (const item of fetched) {
      const raw = item.bodyParts?.get(key);
      const part = group.parts.get(item.uid);
      if (raw && part) previews.set(item.uid, decodePreview(raw, part));
    }
  }
  return previews;
};

export const summarize = async (client: ImapFlow, messages: FetchMessageObject[], path: string, uidValidity: bigint) => {
  const previews = await addPreviews(client, messages).catch(() => new Map<number, string>());
  return messages.map((m) => toImapSummary(m, path, uidValidity, previews.get(m.uid) ?? ""));
};

export const fetchSummary = async (client: ImapFlow, path: string, uidValidity: bigint, uid: number) => {
  const message = await client.fetchOne(String(uid), SUMMARY_QUERY, { uid: true });
  if (!message) throw new ImapNotFoundError();
  const [summary] = await summarize(client, [message], path, uidValidity);
  if (!summary) throw new ImapNotFoundError();
  return summary;
};
