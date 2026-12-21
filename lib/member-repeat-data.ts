import { dashboardClient } from "@/lib/dashboard-browser";
import { createSnapshotCache } from "@/lib/snapshot-cache";
import type { RepeatData } from "@/lib/member-repeat-import";

const cache = createSnapshotCache<RepeatData | null>(async () => {
  const { data, error } = await dashboardClient.from("dashboard_state").select("value")
    .eq("key", "member_repeat_published").maybeSingle();
  if (error) throw error;
  return data?.value as RepeatData ?? null;
});
if (typeof window !== "undefined") {
  for (const event of ["dashboard-state-changed", "dashboard-refresh-requested", "dashboard-remote-configs"])
    window.addEventListener(event, () => cache.invalidate());
}
export const cachedMemberRepeatData = cache.peek;
export const loadMemberRepeatData = cache.load;
