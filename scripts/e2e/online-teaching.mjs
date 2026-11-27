import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

/** Isolated Platform fixture for recovering pauses from older team editing sessions. */
export function onlineTeachingPlatform({ projectId, source }) {
  const prefix = `/courseware/team/projects/${projectId}`;
  const project = { schemaVersion: "deckwise-courseware/1", projectId, taskType: "plain", title: "Teaching fixture",
    source, teachingRevision: randomUUID(), pages: [
      { pageId: "logical-page-1", actions: [{ id: "speech-1", type: "speech", text: "Original narration" }], locked: false, reviewState: "ready" },
    ] };
  const events = [];
  let pause, dropNextResume = false;
  return {
    events, project,
    holdWrites() {
      assert(!pause || pause.state === "released");
      pause = { projectId, sessionEpoch: 5, pauseId: randomUUID(), state: "held",
        teaching: { project, mappingRevision: "initial-logical-mapping" } };
      events.push({ type: "fixture-held", pauseId: pause.pauseId });
      return structuredClone(pause);
    },
    dropNextResume() { dropNextResume = true; },
    async handle({ request, response, route, actor, send }) {
      if (route === `${prefix}/editing-session/5/write-pauses/current` && request.method === "GET") {
        const held = pause?.state === "held" ? structuredClone(pause) : null;
        events.push({ type: "pause-read", pauseId: held?.pauseId ?? null }); send(held); return true;
      }
      if (pause && route === `${prefix}/editing-session/5/write-pauses/${pause.pauseId}` && request.method === "DELETE") {
        assert.equal(actor.role, "OWNER"); pause.state = "released";
        events.push({ type: "resume", pauseId: pause.pauseId });
        if (dropNextResume) {
          dropNextResume = false; events.push({ type: "resume-response-lost", pauseId: pause.pauseId });
          response.writeHead(503, { "content-type": "text/plain" }); response.end("Isolated gateway lost the resume result");
        } else send(structuredClone(pause));
        return true;
      }
      if (route === `${prefix}/teaching` || route === `${prefix}/teaching/writes` || /^\/pages\/.+\/lease$/u.test(route.slice(prefix.length))) {
        events.push({ type: "unexpected-teaching-edit", route });
        send(null, 46606); return true;
      }
      return false;
    },
  };
}

export async function verifyOnlineTeaching({ page, expect, invoke, step, teamPanel, opened, nativeFrame, teaching, output }) {
  const panel = page.locator(".courseware-online-editor");
  const evidence = { realElectron: true, realMainAndIPC: true, platformHttpFixture: true, docsProtocolFixture: true,
    realSpringPlatform: false, realDocsEngine: false, sourceRevision: teaching.project.source.revision };
  await step("Team Join mounts the presentation editor without a DeckWise narration editor", async () => {
    await teamPanel(); await opened();
    await expect(panel.locator(".courseware-online-teaching")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "编辑讲解词", exact: true })).toHaveCount(0);
    const frame = await nativeFrame();
    await expect(frame.getByText("Isolated Docs API fixture", { exact: true })).toBeVisible();
    assert(!teaching.events.some(event => event.type === "unexpected-teaching-edit"));
  });
  await step("Owner checks an existing teaching-only pause and explicitly recovers a lost resume response before editing again", async () => {
    const recovery = panel.locator('section[aria-label="恢复讲解词编辑"]');
    const check = recovery.getByRole("button", { name: "检查暂停状态", exact: true });
    const resume = recovery.getByRole("button", { name: "恢复讲解词编辑", exact: true });
    await expect(check).toBeEnabled();
    const held = teaching.holdWrites();
    await check.click();
    await expect(recovery).toContainText(`已暂停的教学版本：${held.teaching.project.teachingRevision}（会话 5）。`);
    await expect(recovery.getByText("仅讲解词编辑暂停，PPT 原生编辑仍可能继续。", { exact: true })).toBeVisible();
    await expect(resume).toBeEnabled();
    assert.equal(teaching.events.filter(event => event.type === "resume").length, 0, "Checking a pause must not resume it");
    await page.screenshot({ path: join(output, "07-existing-teaching-pause.png") });
    teaching.dropNextResume(); await resume.click();
    await expect(recovery.getByText("尚未确认恢复结果；已保留同一暂停记录，请手动重试以核对。", { exact: true })).toBeVisible();
    await expect(resume).toBeEnabled();
    await page.screenshot({ path: join(output, "08-resume-result-uncertain.png") });
    await resume.click(); await expect(recovery.getByText("讲解词编辑未暂停。", { exact: true })).toBeVisible();
    const resumes = teaching.events.filter(event => event.type === "resume"); assert.equal(resumes.length, 2);
    assert.equal(resumes[0].pauseId, held.pauseId); assert.equal(resumes[1].pauseId, held.pauseId);
    await check.click(); await expect(recovery.getByText("讲解词编辑未暂停。", { exact: true })).toBeVisible();
    assert.equal(teaching.events.filter(event => event.type === "pause-read").at(-1).pauseId, null);
    assert(!teaching.events.some(event => event.type === "unexpected-teaching-edit"));
    assert.equal((await invoke("coursewareOnlineState")).status, "ready", "Teaching pause does not stop the native editor");
    evidence.pauseRecovery = { pauseId: held.pauseId, teachingRevision: held.teaching.project.teachingRevision,
      samePauseRetried: true, deleteAttempts: 2, finalCurrentPause: null, nativePauseClaimed: false };
    await page.screenshot({ path: join(output, "09-teaching-pause-recovered.png") });
  });
  evidence.events = teaching.events; evidence.finalProject = structuredClone(teaching.project);
  return evidence;
}
