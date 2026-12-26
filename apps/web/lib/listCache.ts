import type { DocSummary, InvitationInfo, MemberInfo } from "@collab/shared";

interface Lists {
  docs?: Pick<DocSummary, "id" | "name" | "role">[];
  members: Record<string, MemberInfo[]>;
  invitations?: InvitationInfo[];
}

let owner: string | undefined;
let lists: Lists = { members: {} };

/**
 * Last lists the server sent, kept in memory so moving between pages shows them at once.
 * A full reload clears it, and another user never sees it.
 */
export function listCache(userId: string | undefined): Lists {
  if (!userId) return { members: {} };
  if (owner !== userId) {
    owner = userId;
    lists = { members: {} };
  }
  return lists;
}
