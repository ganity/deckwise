import { useEffect } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import type { CoursewareTeamProject } from "@pi-desktop/shared";
import { api } from "../../lib/api";
import { useAppStore } from "../../stores/app-store";

/** AuthGate mounts this only after login; links remain queued while signed out. */
export function useDesktopCoursewareOpen(ready: boolean, openTeam: (project: CoursewareTeamProject) => void) {
  const { t } = useTranslation();
  useEffect(() => {
    if (!ready) return;
    let active = true, busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      let id: number | undefined;
      try {
        const link = await api.coursewareDesktopPending();
        if (!active || !link) return;
        id = link.id;
        const target = await api.coursewareDesktopResolve(id);
        if (!active || (await api.coursewareDesktopPending())?.id !== id) return;
        if (target.teamProjectId) {
          const projects = await api.coursewareTeamProjects();
          if (!active || (await api.coursewareDesktopPending())?.id !== id) return;
          const project = projects.find(p => p.projectId === target.teamProjectId);
          if (!project) throw new Error("COURSEWARE_DESKTOP_ACCESS_DENIED");
          // Flush navigation first: its effects close the previous team view.
          flushSync(() => useAppStore.getState().setPage("chat"));
          if (!active) return;
          openTeam(project);
        } else if (target.sessionId) {
          await useAppStore.getState().selectSession(target.sessionId);
          if (!active || useAppStore.getState().activeSessionId !== target.sessionId || (await api.coursewareDesktopPending())?.id !== id) return;
          const { task } = await api.coursewareTaskGet(target.sessionId);
          if (!active || useAppStore.getState().activeSessionId !== target.sessionId || (await api.coursewareDesktopPending())?.id !== id) return;
          const path = task?.generatedPath ?? task?.importPath;
          if (path) useAppStore.getState().openFileInWorkPanel(path);
        }
        if (active) await api.coursewareDesktopAcknowledge(id);
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes("LINK_CHANGED")) return;
        const key = message.includes("SOURCE_NOT_FOUND") ? "missing" : message.includes("SOURCE_AMBIGUOUS") ? "ambiguous" : message.includes("TENANT_MISMATCH") ? "tenant" : "failed";
        useAppStore.getState().showToast(t(`coursewareDesktop.${key}`), { variant: "error", duration: 0 });
        if (id !== undefined) await api.coursewareDesktopAcknowledge(id).catch(() => {});
      } finally { busy = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [ready, openTeam, t]);
}
