import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = new URL("../electron/main/", import.meta.url);
function load(file, dependencies) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, root), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  new Function("require", "exports", code)(id => dependencies[id] ?? {}, exports);
  return exports;
}

test("startup registers all schemes together so the native editor retains Web Crypto", () => {
  const calls = [];
  const electron = { app: { whenReady: () => ({ then() {} }) }, protocol: {
    registerSchemesAsPrivileged: value => calls.push(value),
  } };
  const dependencies = { electron, "@pi-desktop/plugin-sdk": { THEME_ASSET_SCHEME: "plugin-asset" } };
  const plugin = load("plugin-asset-protocol.ts", dependencies);
  const editor = load("editor-host-protocol.ts", dependencies);
  const player = load("courseware-player-preview.ts", dependencies);
  load("bootstrap/startup.ts", { electron,
    "../plugin-asset-protocol": plugin, "../editor-host-protocol": editor, "../courseware-player-preview": player,
  }).registerApplicationStartup({});
  assert.equal(calls.length, 1, "Electron replaces scheme privilege lists on repeated registration");
  assert.deepEqual(calls[0].map(entry => entry.scheme).sort(), ["deckwise-editor", "deckwise-player", "plugin-asset"]);
  for (const entry of calls[0]) assert.equal(entry.privileges.secure, true);

  const directory = mkdtempSync(join(tmpdir(), "deckwise-scheme-"));
  try {
    const probe = join(directory, "probe.cjs");
    writeFileSync(probe, `const {app,protocol,BrowserWindow}=require('electron');
      protocol.registerSchemesAsPrivileged(${JSON.stringify(calls[0])});
      app.setPath('userData',${JSON.stringify(join(directory, "profile"))});
      app.whenReady().then(async()=>{
        protocol.handle('deckwise-editor',()=>new Response('<html>probe</html>',{headers:{'Content-Type':'text/html'}}));
        const window=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
        await window.loadURL('deckwise-editor://wiseoffice/probe');
        const ready=await window.webContents.executeJavaScript("isSecureContext && typeof crypto.subtle?.digest==='function'");
        console.log('EDITOR_CRYPTO_READY='+ready);app.exit(ready?0:1);
      }).catch(error=>{console.error(error);app.exit(1)});
      setTimeout(()=>app.exit(2),10000).unref();`);
    const result = spawnSync(require("electron"), ["--no-sandbox", probe], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "" }, encoding: "utf8", timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.match(result.stdout, /EDITOR_CRYPTO_READY=true/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
