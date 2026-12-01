import type { DesktopAuthSession } from "./auth-session";

type Link = { id: number; courseId: number; tenantId: number };
let sequence = 0;
let pending: Link | null = null;

export function parseDesktopCoursewareLink(raw: string): Omit<Link, "id"> | null {
  if (raw.length > 256 || !raw.startsWith("deckwise://courseware/open?")) return null;
  try {
    const url = new URL(raw);
    const positive = (value: string | null) => !!value && /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value));
    if (url.username || url.password || url.port || url.hash || url.pathname !== "/open" ||
        [...url.searchParams.keys()].sort().join(",") !== "courseId,tenantId" ||
        !positive(url.searchParams.get("courseId")) || !positive(url.searchParams.get("tenantId"))) return null;
    return { courseId: Number(url.searchParams.get("courseId")), tenantId: Number(url.searchParams.get("tenantId")) };
  } catch { return null; }
}

export function queueDesktopCoursewareLink(raw: string): boolean {
  const link = parseDesktopCoursewareLink(raw);
  if (!link) return false;
  pending = { ...link, id: ++sequence };
  return true;
}
export function pendingDesktopCoursewareLink(): Link | null { return pending && { ...pending }; }
export function acknowledgeDesktopCoursewareLink(id: number): void { if (pending?.id === id) pending = null; }

export async function resolveDesktopCoursewareLink(input: {
  id: number; auth: Pick<DesktopAuthSession, "getCoursewarePrincipal" | "getCoursewareOnlineClient">;
  host: { call<T>(method: string, params?: unknown): Promise<T> };
}): Promise<{ teamProjectId: string | null; sessionId: string | null }> {
  const link = pending;
  if (!link || link.id !== input.id) throw new Error("COURSEWARE_DESKTOP_LINK_CHANGED");
  const principal = input.auth.getCoursewarePrincipal();
  const check = () => {
    principal.assertCurrent();
    if (pending?.id !== link.id) throw new Error("COURSEWARE_DESKTOP_LINK_CHANGED");
  };
  const resolved = await input.auth.getCoursewareOnlineClient().desktopCourse(link.courseId);
  check();
  if (resolved.tenantId !== link.tenantId) throw new Error("COURSEWARE_DESKTOP_TENANT_MISMATCH");
  if (resolved.teamProjectId) return { teamProjectId: resolved.teamProjectId, sessionId: null };
  const result = await input.host.call<{ sessionIds: string[] }>("courseware.task.findDocument", { documentId: resolved.documentId, principal: principal.key });
  check();
  const matches = result.sessionIds;
  if (matches.length !== 1) throw new Error(matches.length ? "COURSEWARE_DESKTOP_SOURCE_AMBIGUOUS" : "COURSEWARE_DESKTOP_SOURCE_NOT_FOUND");
  return { teamProjectId: null, sessionId: matches[0] };
}
