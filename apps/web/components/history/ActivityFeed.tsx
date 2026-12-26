"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { activityCache } from "@/lib/panelCache";
import { colorForUser, initials, type ActivityItem } from "@collab/shared";
import { listActivity } from "@/lib/api";
import { describeActivity, timeAgo } from "@/lib/activityText";

/** Who changed what. Reloads every 5 s while the panel is open (simple and enough for a feed). */
export function ActivityFeed({ docId }: { docId: string }) {
  const { data: session } = useSession();
  const cacheKey = `${session?.user?.id}:${docId}`;
  const [items, setItems] = useState<ActivityItem[] | null>(() => activityCache.get(cacheKey) ?? null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      listActivity(docId).then((i) => { activityCache.set(cacheKey, i); if (alive) { setItems(i); setError(false); } }).catch(() => { if (alive) setError(true); });
    void load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [docId, cacheKey]);

  return (
    <div>
      {error && <p className="muted small" role="status">Can’t reach the server. Showing the last list.</p>}
      {items === null && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && <p className="muted">Nothing yet. Edits will show up here.</p>}
      <ul className="feed">
        {items?.map((i) => (
          <li key={i.id}>
            <span className="avatar" style={{ background: i.userId ? colorForUser(i.userId) : "var(--muted)" }} aria-hidden>
              {initials(i.userName ?? "")}
            </span>
            <span className="feed-text"><strong>{i.userName ?? "Someone"}</strong> {describeActivity(i)}</span>
            <time className="muted small" dateTime={i.createdAt}>{timeAgo(i.createdAt)}</time>
          </li>
        ))}
      </ul>
    </div>
  );
}