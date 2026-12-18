import { Elysia } from "elysia";
import { staticPlugin } from "@elysiajs/static";
import { existsSync } from "fs";
import { loadConfig, updateConfig, Config } from "./backend/config";
import { handleAuthWebSocket } from "./backend/auth";
import { initHarIndex } from "./backend/har-parser";
import { offlinePlugin } from "./backend/offline-routes";
import { downloadPlugin } from "./backend/download-routes";
import { readDirectory, quickRoots, normalizePath } from "./backend/fs-browser";
import { buildNativePickCommand, parsePickerOutput } from "./backend/native-picker";

// Initialize HAR mock entries
await initHarIndex();

const config = await loadConfig();

export const app = new Elysia()
  // 1. Serve static frontend assets from src/frontend
  .use(
    staticPlugin({
      assets: "src/frontend",
      prefix: "/"
    })
  )
  .use(offlinePlugin)
  .use(downloadPlugin)
  // 2. Serve main single page application at root
  .get("/", () => Bun.file("src/frontend/index.html"))
  // 3. Expose configuration metadata endpoint
  .get("/api/config", async () => {
    console.log("[Server] GET /api/config requested");
    const activeConfig = await loadConfig();
    console.log(`[Server] config loaded: offlineMode=${activeConfig.offlineMode}, authenticated=${!!activeConfig.cookies.sessionid}`);
    return {
      hue: activeConfig.hue,
      offlineMode: activeConfig.offlineMode,
      downloadDir: activeConfig.downloadDir,
      concurrency: activeConfig.concurrency,
      showArchived: activeConfig.showArchived,
      autoConvertPdf: activeConfig.autoConvertPdf,
      autoConvertPpt: activeConfig.autoConvertPpt,
      yuketangUrl: activeConfig.yuketangUrl,
      yuketangWsUrl: activeConfig.yuketangWsUrl,
      examUrl: activeConfig.examUrl,
      authenticated: !!activeConfig.cookies.sessionid
    };
  })
  .post("/api/config", async ({ body, set }: { body: Partial<Config>; set: any }) => {
    console.log("[Server] POST /api/config received body:", JSON.stringify(body));
    let updated: Config;
    try {
      updated = await updateConfig(body);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[Server] Config update rejected:", message);
      set.status = 400;
      return { success: false, error: message };
    }
    console.log(`[Server] config updated: offlineMode=${updated.offlineMode}, authenticated=${!!updated.cookies.sessionid}`);
    return {
      success: true,
      config: {
        hue: updated.hue,
        offlineMode: updated.offlineMode,
        downloadDir: updated.downloadDir,
        concurrency: updated.concurrency,
        showArchived: updated.showArchived,
        autoConvertPdf: updated.autoConvertPdf,
        autoConvertPpt: updated.autoConvertPpt,
        yuketangUrl: updated.yuketangUrl,
        yuketangWsUrl: updated.yuketangWsUrl,
        examUrl: updated.examUrl,
        authenticated: !!updated.cookies.sessionid
      }
    };
  })
  // 3.5 Directory browser for the "choose download folder" picker
  .get("/api/fs/roots", () => {
    // Only return drives that actually exist to avoid a wall of dead C:..Z: entries.
    const roots = quickRoots().filter((r) => {
      try {
        return existsSync(r.path);
      } catch {
        return false;
      }
    });
    return { roots };
  })
  .get("/api/fs/list", async ({ query }: { query: { path?: string } }) => {
    const result = await readDirectory(query.path || "");
    return result;
  })
  // 3.6 OS-native folder dialog (real Windows/macOS/Linux picker).
  .get("/api/fs/native-pick", async () => {
    const spec = buildNativePickCommand();
    if (!spec) {
      return { ok: false, error: "当前操作系统不支持原生文件夹选择，请使用内置浏览" };
    }
    try {
      const proc = Bun.spawn([spec.cmd, ...spec.args], {
        stdout: "pipe",
        stderr: "pipe"
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited
      ]);
      return parsePickerOutput(stdout, exitCode, stderr);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  })
  // 4. WebSocket route proxying WeChat QR authentication
  .ws("/api/auth/ws", {
    open(ws) {
      console.log("[Server] Auth WebSocket connection opened from client");
      const handler = handleAuthWebSocket(ws);
      // Store the handler on ws data context for cleanup
      ws.data = { handler };
    },
    close(ws) {
      console.log("[Server] Auth WebSocket connection closed from client");
      const sessionData = ws.data as { handler?: { close?: () => void } };
      if (sessionData && sessionData.handler && typeof sessionData.handler.close === "function") {
        sessionData.handler.close();
      }
    }
  })
  // 5. Start listening on the configured port
  .listen(config.port);

console.log(`[Server] Rain Classroom Downloader server is running at http://localhost:${config.port}`);
