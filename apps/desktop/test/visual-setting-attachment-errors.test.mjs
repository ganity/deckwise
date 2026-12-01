import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
const code = ts.transpileModule(readFileSync(new URL("../src/features/chat/composer/hooks/useComposerAttachments.ts", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
function fixture(inputBlocked = false) {
  const api = { async attachVisualSetting() { throw new Error("Visual library changed"); }, async pickFiles() { throw new Error("Picker failed"); } };
  const toasts = [];
  const deps = { react: { useState: value => [value, () => {}] },
    "../../../../stores/app-store": { useAppStore: { getState: () => ({ showToast: (...args) => toasts.push(args) }) } },
    "../../../../lib/api": { api }, "../../../../lib/composer-draft-cache": {}, "../../../../lib/composer-drop": {}, "../editor": {} };
  const exports = {};
  new Function("require", "exports", code)(id => deps[id] ?? assert.fail(id), exports);
  const hook = exports.useComposerAttachments({ inputBlocked, activeSessionId: "chat-1", draftKey: "chat-1", largePasteThreshold: 1000,
    t: key => key, draft: { ref: { current: null }, valueRef: { current: "" }, snapshotReferences: () => [] } });
  return { hook, toasts };
}
test("setting attachment errors reject to the open picker instead of reporting false success", async () => {
  const f = fixture();
  await assert.rejects(f.hook.pickAndAttach({ libraryId: 1, revision: 2, selections: [{ itemId: 3, imageId: 4 }] }), /Visual library changed/);
  assert.equal(f.toasts.length, 0);
  await assert.rejects(fixture(true).hook.pickAndAttach({ libraryId: 1, revision: 2, itemId: 3, imageId: 4 }), /temporarily unavailable/);
});
test("ordinary file picker failures retain their existing toast handling", async () => {
  const f = fixture(); await f.hook.pickAndAttach();
  assert.equal(f.toasts.length, 1);
});
