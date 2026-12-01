import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import ts from "typescript";
import * as shared from "@pi-desktop/shared";
import * as runtime from "@pi-desktop/courseware-runtime/node";
import * as authoring from "../../../packages/courseware-runtime/dist/authoring.mjs";
const require = createRequire(import.meta.url), cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file);
  const exports = {}; cache.set(file, exports);
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  new Function("require", "exports", code)(id => id === "@pi-desktop/shared" ? shared : id === "@pi-desktop/courseware-runtime/node" ? runtime :
    id.startsWith(".") ? load(join(dirname(file), id + ".ts")) : require(id), exports);
  return exports;
}
const root = new URL("../electron/main/", import.meta.url).pathname;
const { nativeGenerationTeaching } = load(join(root, "courseware-native-generation.ts"));
const { readNativeTeachingPackage } = load(join(root, "courseware-native-package.ts"));
const teaching = { pageType: "slide", phase: "explore", objective: "Observe", durationSeconds: 60, requiredObjects: [] };
const quiz = { type: "quiz", questions: [{ id: "q1", type: "single", question: "Choose", options: [{ value: "A", label: "One" }, { value: "B", label: "Two" }], answer: ["A"] }] };
const pages = [{ pageId: "first", narration: "Discard this planning paraphrase", teaching }, { pageId: "quiz", teaching: { ...teaching, pageType: "quiz" }, quiz },
  { pageId: "second", teaching }, { pageId: "interactive", teaching: { ...teaching, pageType: "interactive", question: { text: "Explain", response: { kind: "discussion", options: [], answerIndices: [] } } } }];
const script = [{ pageNumber: 1, segments: ["Hello!  1.25 kg.", "Next sentence."] }, { pageNumber: 2, segments: ["Second body page."] }];
test("supplied narration stays bound to body pages across inserted Quiz/interaction and native PPTX round trip", async () => {
  const result = nativeGenerationTeaching(pages, script);
  assert.deepEqual(result.enrichment.originalPages, [{ pageId: "first", pageNumber: 1 }, { pageId: "second", pageNumber: 2 }]);
  assert.deepEqual(result.pages[0].actions.map(action => action.text), script[0].segments);
  assert.deepEqual(result.pages[2].actions.map(action => action.text), script[1].segments);
  assert(!result.pages[1].actions.some(action => action.source === "external"));
  assert(!result.pages[3].actions.some(action => action.source === "external"));
  assert(shared.inspectCoursewareEnrichment(result.enrichment, result.pages).ready);
  const png = authoring.assessmentBackground;
  const scenes = pages.map((page, index) => ({ version: 1, slideId: page.pageId, sourceHash: "sha256:" + "a".repeat(64), canvas: { width: 1280, height: 720 },
    visualMasterAssetId: png.id, cleanPlateAssetId: png.id, elements: [{ id: "text-" + index, type: "native_text", bboxPx: [40, 40, 600, 100], zIndex: 1,
      content: page.teaching.question?.text ?? "Observe", style: { fontFace: "Arial", fontSizePt: 28, color: "#111111" } }] }));
  const source = (await authoring.compileScenesToPptx(scenes, { [png.id]: png.bytes })).pptx;
  const bytes = await authoring.packNativeTeachingPptx({ source, title: "Script lesson", ...result, generation: { pages } });
  const restored = await readNativeTeachingPackage(bytes);
  assert.deepEqual(restored.enrichment, result.enrichment);
  assert.deepEqual(restored.pages[0].actions.map(action => action.text), script[0].segments);
  assert.deepEqual(restored.pages[2].actions.map(action => action.text), script[1].segments);
  assert(shared.inspectCoursewareEnrichment(restored.enrichment, restored.pages).ready);
  const changed = structuredClone(restored.pages); changed[2].actions[0].text = "Rewritten";
  assert(shared.inspectCoursewareEnrichment(restored.enrichment, changed).issues.some(issue => issue.code === "SCRIPT_CHANGED"));
});
test("body count mismatch is actionable before any file is saved, and direct generation remains unchanged", () => {
  assert.throws(() => nativeGenerationTeaching(pages, script.slice(0, 1)), /Expected 1 script body pages, received 2/);
  const result = nativeGenerationTeaching(pages);
  assert.equal(result.enrichment, undefined);
  assert.deepEqual(result.pages[0].actions, []);
});
