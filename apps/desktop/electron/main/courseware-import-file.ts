import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { promises as fs } from "node:fs";
import { pipeline } from "node:stream/promises";
import { basename, dirname, extname, join } from "node:path";
import { COURSEWARE_MAX_TEAM_PPTX_BYTES } from "@pi-desktop/shared";
import { validatePptxFile } from "@pi-desktop/courseware-runtime/node";
import { resolveRealOpenablePath, resolveRealPathForCreateWithinRoot } from "./fs-panel";

export async function importCoursewarePptx(workspace: string, selectedPath: string): Promise<string> {
  // Keep lexical containment checks on the same canonical spelling as created paths.
  // Windows picker/workspace paths can contain 8.3 aliases or directory junctions.
  const workspaceRoot = await fs.realpath(workspace);
  if (extname(selectedPath).toLowerCase() !== ".pptx") throw new Error("请选择 PPTX 文件");
  const leaf = basename(selectedPath).replace(/[^\p{L}\p{N}._-]+/gu, "_");
  const relative = join(".deckwise-ppt", "imports", `${randomUUID()}-${leaf}`);
  const target = await resolveRealPathForCreateWithinRoot(workspaceRoot, relative);
  if (!target) throw new Error("课件导入目录不在当前工作区");
  await fs.mkdir(dirname(target), { recursive: true });
  if (await resolveRealPathForCreateWithinRoot(workspaceRoot, relative) !== target) throw new Error("课件导入目录已变化");
  const file = await fs.open(selectedPath, "r");
  const temporary = `${target}.partial`;
  let created = false;
  try {
    const source = await file.stat();
    if (!source.isFile() || !source.size || source.size > COURSEWARE_MAX_TEAM_PPTX_BYTES) throw new Error("PPTX 文件大小无效");
    const output = createWriteStream(temporary, { flags: "wx", mode: 0o600, flush: true });
    output.once("open", () => { created = true; });
    await pipeline(file.createReadStream({ autoClose: false, end: source.size - 1 }), output);
    const after = await file.stat();
    if (output.bytesWritten !== source.size || after.size !== source.size || after.ctimeMs !== source.ctimeMs) {
      throw new Error("导入时 PPTX 文件发生变化，请重新选择");
    }
    await validatePptxFile(temporary).catch(error => { throw new Error("Invalid PPTX document package", { cause: error }); });
    if (await resolveRealOpenablePath(temporary, workspaceRoot) !== temporary) throw new Error("导入后的课件不在当前工作区");
    await fs.link(temporary, target);
    return target;
  } finally {
    await file.close();
    if (created) await fs.rm(temporary, { force: true });
  }
}
