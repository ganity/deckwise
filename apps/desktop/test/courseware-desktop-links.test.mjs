import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
const exports = {};
new Function("exports", ts.transpileModule(readFileSync(new URL("../electron/main/courseware-desktop-links.ts", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText)(exports);
const { parseDesktopCoursewareLink: parse, queueDesktopCoursewareLink: queue, pendingDesktopCoursewareLink: pending,
  acknowledgeDesktopCoursewareLink: acknowledge, resolveDesktopCoursewareLink: resolve } = exports;
const url = "deckwise://courseware/open?courseId=42&tenantId=1";
test("desktop links admit only course and tenant IDs, never tokens, paths or arbitrary URLs", () => {
  assert.deepEqual(parse(url), { courseId: 42, tenantId: 1 });
  for (const invalid of [url + "&token=secret", url + "#fragment", url.replace("42", "0"), url.replace("42", "1e2"),
    url.replace("42", "9007199254740993"), url + "&courseId=8", url.replace("courseware", "attacker@courseware"), "https://example.test/", url.replace("/open", "/other")]) assert.equal(parse(invalid), null);
});
test("pending requests survive login delay; old acknowledgements cannot clear a newer link", () => {
  queue(url); const first = pending(); queue(url.replace("42", "43")); acknowledge(first.id);
  assert.equal(pending().courseId, 43); acknowledge(pending().id); assert.equal(pending(), null);
});
test("resolution reauthorizes and opens team sources without reading local files", async () => {
  queue(url); let changed = false;
  const auth = { getCoursewarePrincipal: () => ({ key: "a".repeat(64), assertCurrent() { if (changed) throw new Error("account changed"); } }),
    getCoursewareOnlineClient: () => ({ async desktopCourse(id) { assert.equal(id, 42); return { tenantId: 1, documentId: "native-1", teamProjectId: "team-1" }; } }) };
  const host = { async call() { assert.fail("Team sources must not require a local file"); } };
  assert.deepEqual(await resolve({ id: pending().id, auth, host }), { teamProjectId: "team-1", sessionId: null });
  changed = true;
  await assert.rejects(resolve({ id: pending().id, auth, host }), /account changed/);
  changed = false; queue(url.replace("tenantId=1", "tenantId=2"));
  await assert.rejects(resolve({ id: pending().id, auth, host }), /TENANT_MISMATCH/);
});
test("personal courses open one exact local source and report missing or duplicate copies", async () => {
  queue(url); let ids = ["local-1"];
  const auth = { getCoursewarePrincipal: () => ({ key: "a".repeat(64), assertCurrent() {} }),
    getCoursewareOnlineClient: () => ({ async desktopCourse() { return { tenantId: 1, documentId: "native-1", teamProjectId: null }; } }) };
  const host = { async call(method, params) { assert.equal(method, "courseware.task.findDocument"); assert.equal(params.documentId, "native-1"); return { sessionIds: ids }; } };
  assert.deepEqual(await resolve({ id: pending().id, auth, host }), { teamProjectId: null, sessionId: "local-1" });
  ids = []; await assert.rejects(resolve({ id: pending().id, auth, host }), /SOURCE_NOT_FOUND/);
  ids = ["one", "two"]; await assert.rejects(resolve({ id: pending().id, auth, host }), /SOURCE_AMBIGUOUS/);
});

test("packaged cold-start and second-instance activation queue IDs and restore the same window", () => {
  const app = new EventEmitter(), schemes = [];
  app.isPackaged = true; app.setAsDefaultProtocolClient = scheme => schemes.push(scheme);
  const activation = {};
  const code = ts.transpileModule(readFileSync(new URL("../electron/main/bootstrap/app-activation.ts", import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  new Function("require", "exports", code)(id => id === "electron" ? { app } : exports, activation);
  activation.registerDesktopLinkProtocol();
  let prevented = false, restored = 0;
  app.emit("open-url", { preventDefault() { prevented = true; } }, url);
  assert(prevented); assert.equal(pending().courseId, 42);
  app.emit("ready"); assert.deepEqual(schemes, ["deckwise"]);
  activation.registerApplicationActivation({ restoreMainWindow() { restored++; }, isQuitting: () => false, isApplicationBooted: () => true, hasVisibleWindow: () => true });
  app.emit("second-instance", {}, ["deckwise", url.replace("42", "43")]);
  assert.equal(restored, 1); assert.equal(pending().courseId, 43);
});
