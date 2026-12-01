import { lazy, Suspense, useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { TooltipButton, cx } from "../../components/ui";
import {
  IconNewSession,
  IconPanel,
  IconPanelOpen,
} from "../../components/icons";
import type { CoursewareGroup, CoursewareTeamProject } from "@pi-desktop/shared";
import { CoursewareGroupPanel } from "../../components/workpanel/CoursewareGroupPanel";
import { CoursewareOnlineEditor } from "../../components/workpanel/CoursewareOnlineEditor";
import { Sidebar } from "../../components/Sidebar";
import { ConversationTopbar } from "../../components/ConversationTopbar";
import { WorkPanel } from "../../components/workpanel/WorkPanel";
import { ChatSurface } from "../../components/ChatSurface";
import { SearchDialog } from "../../components/SearchDialog";
import { ToastHost } from "../../components/Toast";
import { ExtensionPromptHost } from "../../components/ExtensionPromptDialog";
import { CoursewareTaskDialog } from "../../components/CoursewareTaskDialog";
import { ProjectCreateDialog } from "../../components/ProjectCreateDialog";
import { UpdateBanner } from "../../components/UpdateBanner";
import { WindowControls } from "../../components/WindowControls";
import { api } from "../../lib/api";
import { useAppStore } from "../../stores/app-store";
import { CollapsedTitlebarActions, RoutePending } from "./chrome";
import { useDesktopCoursewareOpen } from "./useDesktopCoursewareOpen";
import { useAppShellRuntime } from "./useAppShellRuntime";

const SettingsPage = lazy(() =>
  import("../../pages/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);
const PullRequestsPage = lazy(() =>
  import("../../pages/PullRequestsPage").then((module) => ({
    default: module.PullRequestsPage,
  })),
);
const ScheduledPage = lazy(() =>
  import("../../pages/ScheduledPage").then((module) => ({
    default: module.ScheduledPage,
  })),
);
export function AppShell() {
  const newTaskDialogOpen = useAppStore(state => state.newTaskDialog !== null);
  const {
    t,
    ready,
    page,
    activeSessionId,
    subagentPanel,
    subagentPanelOpen,
    closeSubagentPanel,
    workPanelOpen,
    searchOpen,
    setSearchOpen,
    sidebarCollapsed,
    sidebarEntering,
    sidebarExiting,
    sidebarWidth,
    handleSidebarWidthChange,
    handleSidebarWidthCommit,
    toggleSidebar,
    reopenSidebar,
    autoCollapseSidebar,
    appShellRef,
    shellWidth,
    runMenuCommand,
    handleSidebarAnimationEnd,
    presentedWorkPanelOpen,
    workPanelExiting,
    workPanelExitGeneration,
    finishWorkPanelExit,
    togglePresentedWorkPanel,
    workPanelMaximized,
    toggleWorkPanelMaximize,
    backendDown,
    archMismatch,
    setArchMismatch,
    showSplash,
    splash,
    sidebarToggleShortcut,
    workPanelToggleTooltip,
  } = useAppShellRuntime();

  const [teamView, setTeamView] = useState<{ project: CoursewareTeamProject } | { manage: true }>();
  const openLinkedTeam = useCallback((project: CoursewareTeamProject) => setTeamView({ project }), []);
  useDesktopCoursewareOpen(ready, openLinkedTeam);
  const [managedGroup, setManagedGroup] = useState("");
  const [teamDirectory, setTeamDirectory] = useState<{ groups: CoursewareGroup[]; projects: CoursewareTeamProject[] }>();
  const [teamLoadError, setTeamLoadError] = useState(false);
  const [directoryRequest, refreshDirectory] = useState(0);
  const teamRevision = useAppStore(state => state.coursewareTeamRevision);
  const refreshTeams = useCallback(() => refreshDirectory(value => value + 1), []);
  const closeTeam = useCallback(() => setTeamView(undefined), []);
  useEffect(() => {
    window.addEventListener("focus", refreshTeams);
    return () => window.removeEventListener("focus", refreshTeams);
  }, [refreshTeams]);
  useEffect(() => {
    if (!ready) return;
    let current = true;
    void Promise.all([api.coursewareGroups({ action: "list" }), api.coursewareTeamProjects()]).then(([groups, projects]) => {
      if (!current) return;
      setTeamDirectory({ groups, projects });
      setTeamLoadError(false);
    }, () => {
      if (current) setTeamLoadError(true);
    });
    return () => { current = false; };
  }, [ready, directoryRequest, teamRevision]);
  useEffect(closeTeam, [activeSessionId, page, newTaskDialogOpen, closeTeam]);
  const teamProject = teamView && "project" in teamView ? teamView.project : undefined;

  let shell: ReactNode = null;
  if (ready) {
    if (page === "settings") {
      shell = (
        <>
          <WindowControls />
          <Suspense fallback={<RoutePending />}>
            <SettingsPage />
          </Suspense>
          <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
          <ToastHost />
          <ExtensionPromptHost />
          <UpdateBanner />
        </>
      );
    } else {
      shell = (
        <>
          {(teamView || !workPanelMaximized) && (!sidebarCollapsed || sidebarExiting) ? (
            <Sidebar
              className={cx(sidebarEntering && "is-entering", sidebarExiting && "is-exiting")}
              onAnimationEnd={handleSidebarAnimationEnd}
              onToggleSidebar={toggleSidebar}
              sidebarToggleShortcut={sidebarToggleShortcut}
              sidebarWidth={sidebarWidth}
              onWidthChange={handleSidebarWidthChange}
              onWidthCommit={handleSidebarWidthCommit}
              teamDirectory={teamDirectory}
              teamLoadError={teamLoadError}
              selectedTeamProjectId={teamProject?.projectId}
              onRefreshTeams={refreshTeams}
              onOpenTeamProject={project => setTeamView({ project })}
              onManageTeams={groupId => { setManagedGroup(groupId ?? ""); setTeamView({ manage: true }); }}
              onOpenLocal={closeTeam}
            />
          ) : null}

          {!teamView && workPanelMaximized && (
            /* MainChat is absent; the panel header owns dragging while this
               pass-through row keeps the shell controls available. */
            <div
              className={cx(
                "window-chrome-row",
                !sidebarCollapsed && !workPanelMaximized && "sidebar-expanded",
              )}
            >
              {sidebarCollapsed && (
                <CollapsedTitlebarActions
                  onToggleSidebar={toggleSidebar}
                  onNewTask={() => void runMenuCommand("newTask")}
                  sidebarToggleShortcut={sidebarToggleShortcut}
                />
              )}
              {!sidebarCollapsed && (
                <TooltipButton
                  type="button"
                  className="title-nav-btn"
                  tooltip={t("nav.newTask")}
                  ariaLabel={t("nav.newTask")}
                  data-nav="new-task"
                  onClick={() => void runMenuCommand("newTask")}
                >
                  <IconNewSession size={15} />
                </TooltipButton>
              )}
              <div className="window-chrome-drag" aria-hidden />
              <WindowControls contained />
            </div>
          )}

          {(teamView || !workPanelMaximized) && (
          <section className={cx("main-pane", teamView && "team-pane")}>
            <WindowControls contained />
            {page === "chat" && !teamView ? (
              <ConversationTopbar
                sidebarCollapsed={sidebarCollapsed}
                workPanelOpen={!teamView && presentedWorkPanelOpen}
                onToggleSidebar={toggleSidebar}
                onNewTask={() => void runMenuCommand("newTask")}
                onOpenSearch={() => setSearchOpen(true)}
              />
            ) : (
              <div
                className={cx(
                  "main-titlebar",
                  !teamView && presentedWorkPanelOpen && "work-panel-open",
                )}
              >
                {sidebarCollapsed && (
                  <div className="main-titlebar-left no-drag">
                    <CollapsedTitlebarActions
                      onToggleSidebar={reopenSidebar}
                      onNewTask={() => void runMenuCommand("newTask")}
                      sidebarToggleShortcut={sidebarToggleShortcut}
                    />
                  </div>
                )}
              </div>
            )}
            <UpdateBanner />

            {backendDown && (
              <div
                className={`backend-banner no-drag ${backendDown.fatal ? "fatal" : "warn"}`}
                role="status"
              >
                <span className="backend-dot" aria-hidden />
                <span>
                  {backendDown.fatal
                    ? backendDown.message === "GLIBC_UNSUPPORTED"
                      ? t("status.unsupportedGlibc")
                      : backendDown.message === "DB_SCHEMA_TOO_NEW"
                        ? t("status.dbSchemaTooNew", {
                            found: backendDown.schema?.found ?? "?",
                            supported: backendDown.schema?.supported ?? "?",
                          })
                        : t("status.fatal")
                    : t("status.restarting")}
                </span>
                {backendDown.fatal && (
                  <button
                    type="button"
                    className="backend-action"
                    onClick={() => void api.openLogs()}
                  >
                    {t("status.openLogs")}
                  </button>
                )}
              </div>
            )}

            {archMismatch && (
              <div className="backend-banner no-drag warn" role="status">
                <span className="backend-dot" aria-hidden />
                <span>
                  {t("status.archMismatch", {
                    buildArch: t(
                      `status.archNames.${archMismatch.platform}.${archMismatch.processArch}`,
                      { defaultValue: archMismatch.processArch },
                    ),
                    machineArch: t(
                      `status.archNames.${archMismatch.platform}.${archMismatch.machineArch}`,
                      { defaultValue: archMismatch.machineArch },
                    ),
                  })}
                </span>
                <button
                  type="button"
                  className="backend-action"
                  onClick={() => setArchMismatch(null)}
                >
                  {t("status.dismissArchMismatch")}
                </button>
              </div>
            )}

            <Suspense fallback={<RoutePending />}>
              {teamProject ? (
                <div className="route-page">
                  <CoursewareOnlineEditor key={teamProject.projectId} projectId={teamProject.projectId} title={teamProject.title}
                    readOnly={teamProject.role === "VIEWER"} blocked={searchOpen || newTaskDialogOpen} onClose={closeTeam} />
                </div>
              ) : teamView ? (
                <div className="route-page"><section className="team-projects-tab" aria-label={t("panel.teamDirectory.manage")}>
                  <header className="team-projects-header">
                    <h2>{t("panel.teamDirectory.manage")}</h2>
                    <button type="button" className="btn btn-secondary" onClick={closeTeam}>{t("common.close")}</button>
                  </header>
                  <CoursewareGroupPanel projects={teamDirectory?.projects ?? []} groupId={managedGroup}
                    onGroupChange={setManagedGroup} onProjectsChanged={refreshTeams} />
                </section></div>
              ) : page === "pulls" ? (
                <div className="route-surface route-page">
                  <PullRequestsPage />
                </div>
              ) : page === "scheduled" ? (
                <div className="route-surface route-page">
                  <ScheduledPage />
                </div>
              ) : (
                <ChatSurface />
              )}
            </Suspense>
          </section>
          )}

          {!teamView && (presentedWorkPanelOpen || workPanelExiting) && (
            <WorkPanel
              panelBlocked={searchOpen || newTaskDialogOpen}
              exiting={workPanelExiting}
              onExitAnimationEnd={() =>
                finishWorkPanelExit(workPanelExitGeneration.current)
              }
              subagentPanel={subagentPanelOpen ? subagentPanel : null}
              onCloseSubagentPanel={closeSubagentPanel}
              containerWidth={shellWidth}
              sidebarWidth={sidebarWidth}
              sidebarCollapsed={workPanelMaximized || sidebarCollapsed}
              sidebarExiting={workPanelMaximized ? false : sidebarExiting}
              onAutoCollapseSidebar={autoCollapseSidebar}
              maximized={workPanelMaximized}
              onToggleMaximize={toggleWorkPanelMaximize}
            />
          )}

          <TooltipButton
            type="button"
            className="app-work-panel-toggle no-drag"
            tooltip={workPanelToggleTooltip}
            ariaLabel={workPanelToggleTooltip}
            aria-pressed={workPanelOpen || presentedWorkPanelOpen}
            disabled={!activeSessionId && !presentedWorkPanelOpen && !workPanelExiting}
            onClick={togglePresentedWorkPanel}
          >
            <span className="app-work-panel-toggle-icon" aria-hidden>
              <IconPanel size={15} />
              <IconPanelOpen size={15} />
            </span>
          </TooltipButton>

          <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
          <ToastHost />
          <ExtensionPromptHost />
        </>
      );
    }
  }

  return (
    <div
      ref={appShellRef}
      className={cx(
        "app-shell",
        !ready && "app-shell-boot",
        page === "settings" && ready && "settings-mode",
        (sidebarCollapsed || workPanelMaximized) && "sidebar-collapsed",
        workPanelMaximized && "work-panel-maximized",
        showSplash && "is-booting",
      )}
      style={{ "--ds-sidebar-width": `${sidebarWidth}px` } as CSSProperties}
    >
      {shell}
      <ProjectCreateDialog />
      <CoursewareTaskDialog />
      {splash}
    </div>
  );
}
