import { contextBridge, ipcRenderer } from "electron";

if (!process.isMainFrame) throw new Error("The editor host capability is available only to its main frame");

const commandListeners = new Set<(command: unknown) => void>();

ipcRenderer.on("deckwise-editor:command", async (_event, command) => {
  if (command?.type === "document:open-buffer-file") {
    try {
      const { fileUrl, byteLength, ...payload } = command.payload;
      if (!/^deckwise-editor:\/\/wiseoffice\/__deckwise_document\/[a-f0-9-]{36}$/u.test(fileUrl) ||
          !Number.isSafeInteger(byteLength) || byteLength > 1024 ** 3 || byteLength < 1) throw new Error("Invalid staged document");
      const response = await fetch(fileUrl, { cache: "no-store" });
      if (!response.ok) throw new Error(`Staged document read failed (HTTP ${response.status})`);
      const length = response.headers.get("content-length");
      if (length !== null && Number(length) !== byteLength) throw new Error("Staged document size changed");
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== byteLength) throw new Error("Staged document size changed");
      command = { ...command, type: "document:open-buffer", payload: { ...payload, buffer } };
    } catch (error) {
      ipcRenderer.send("deckwise-editor:event", { type: "message", message: { type: "document:error", id: command?.id,
        payload: { message: error instanceof Error ? error.message : String(error) } } });
      return;
    }
  }
  for (const listener of commandListeners) listener(command);
});

contextBridge.exposeInMainWorld("deckwiseEditorHost", {
  onCommand(listener: (command: unknown) => void) {
    if (typeof listener !== "function") throw new TypeError("editor command listener is required");
    commandListeners.add(listener);
    return () => commandListeners.delete(listener);
  },
  sendEvent(message: unknown) {
    ipcRenderer.send("deckwise-editor:event", message);
  },
});
