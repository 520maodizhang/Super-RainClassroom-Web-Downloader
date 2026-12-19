import { promises as fs, readFileSync } from "fs";
import { join } from "path";

export interface Cookies {
  sessionid: string;
  csrftoken: string;
  xtbz: string;
  university_id: string;
  platform_id: string;
  _cf_bm?: string;
  x_access_token?: string;
  _abfpc?: string;
  cna?: string;
  sensorsdata2015jssdkcross?: string;
  xt_lang?: string;
}

export interface Config {
  port: number;
  hue: number;
  downloadDir: string;
  concurrency: number;
  offlineMode: boolean;
  showArchived: boolean;
  autoConvertPdf: boolean;
  autoConvertPpt: boolean;
  forceRedownload?: boolean;
  yuketangUrl: string;
  yuketangWsUrl: string;
  examUrl: string;
  cookies: Cookies;
}

// Allow tests to point at an isolated temp directory (set via test/setup.ts preload)
// so the real config/default.json is never touched by the test suite.
const CONFIG_DIR = process.env.RAIN_CONFIG_DIR || join(process.cwd(), "config");
const CONFIG_PATH = join(CONFIG_DIR, "default.json");
const CONFIG_TEMPLATE_PATH = join(CONFIG_DIR, "default.example.json");

let cachedConfig: Config | null = null;

/**
 * Loads the configuration file from disk.
 * If cachedConfig exists, returns the cached version.
 */
export async function loadConfig(): Promise<Config> {
  if (cachedConfig) {
    return cachedConfig;
  }
  try {
    const data = await fs.readFile(CONFIG_PATH, "utf-8");
    cachedConfig = JSON.parse(data) as Config;
    console.log("[Config] Loaded configuration successfully");
    return cachedConfig;
  } catch (error) {
    console.warn("[Config] default.json not found or invalid. Loading default.example.json...");
    try {
      const templateData = await fs.readFile(CONFIG_TEMPLATE_PATH, "utf-8");
      const config = JSON.parse(templateData) as Config;
      cachedConfig = config;
      // Copy it to CONFIG_PATH for future runs
      await saveConfig(config);
      console.log("[Config] Initialized config/default.json from template");
      return cachedConfig;
    } catch (templateError) {
      console.error("[Config] Error loading template configuration, using default skeleton:", templateError);
      const defaultConfig: Config = {
        port: 3000,
        hue: 165,
        downloadDir: "@downloads",
        concurrency: 5,
        offlineMode: false,
        showArchived: false,
        autoConvertPdf: false,
        autoConvertPpt: false,
        forceRedownload: false,
        yuketangUrl: "https://changjiang.yuketang.cn",
        yuketangWsUrl: "wss://changjiang.yuketang.cn/wsapp/",
        examUrl: "https://changjiang-exam.yuketang.cn",
        cookies: {
          sessionid: "",
          csrftoken: "",
          xtbz: "ykt",
          university_id: "",
          platform_id: "3"
        }
      };
      cachedConfig = defaultConfig;
      return defaultConfig;
    }
  }
}

/**
 * Synchronous config snapshot, used by the WebSocket auth handler.
 */
export function getConfigSync(): Config {
  if (cachedConfig) {
    return cachedConfig;
  }
  try {
    const data = readFileSync(CONFIG_PATH, "utf-8");
    cachedConfig = JSON.parse(data) as Config;
    return cachedConfig;
  } catch {
    const data = readFileSync(CONFIG_TEMPLATE_PATH, "utf-8");
    cachedConfig = JSON.parse(data) as Config;
    return cachedConfig;
  }
}

/**
 * Saves the configuration to disk.
 */
export async function saveConfig(config: Config): Promise<void> {
  cachedConfig = config;
  try {
    await fs.mkdir(CONFIG_DIR, { recursive: true });
    await fs.writeFile(CONFIG_PATH, JSON.stringify(config, null, 2), "utf-8");
    console.log("[Config] Saved configuration successfully");
  } catch (error) {
    console.error("[Config] Error saving configuration:", error);
    throw error;
  }
}

/**
 * Validates an update payload before it touches the on-disk config.
 * Throws a descriptive Error so callers (HTTP route / tests) get a clear message.
 */
export function validateConfigUpdates(updates: Partial<Config>, current: Config): void {
  if (updates.concurrency !== undefined) {
    if (!Number.isInteger(updates.concurrency) || updates.concurrency < 1 || updates.concurrency > 10) {
      throw new Error("下载并发限制必须是 1 到 10 之间的整数");
    }
  }

  if (updates.port !== undefined) {
    if (!Number.isInteger(updates.port) || updates.port < 1 || updates.port > 65535) {
      throw new Error("端口号必须是 1 到 65535 之间的整数");
    }
  }

  const urlFields: Array<[keyof Config, string[], string]> = [
    ["yuketangUrl", ["http:", "https:"], "雨课堂站点地址"],
    ["yuketangWsUrl", ["ws:", "wss:"], "WebSocket 地址"],
    ["examUrl", ["http:", "https:"], "考试站地址"]
  ];
  for (const [field, allowedSchemes, label] of urlFields) {
    const value = updates[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") {
      throw new Error(`${label}不能为空`);
    }
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`${label}不是合法的 URL：${value}`);
    }
    if (!allowedSchemes.includes(parsed.protocol)) {
      throw new Error(`${label}协议必须是 ${allowedSchemes.join(" / ")}，当前为 ${parsed.protocol}`);
    }
  }
}

/**
 * Fields that define the login-bearing main site. Changing them invalidates the
 * session cookie (the user switched platforms). examUrl is deliberately excluded:
 * it is auto-overwritten by the exam_host returned from gen_token at download
 * time — that is a programmatic correction, not a site switch, and must NOT
 * wipe the freshly obtained login state.
 */
const SITE_FIELDS: Array<keyof Config> = ["yuketangUrl", "yuketangWsUrl"];

/**
 * Pure merge of a config update against the current config.
 * Exported so it can be tested without touching config/default.json.
 * Validates input and clears stale session cookies whenever the site changes.
 */
export function applyConfigUpdate(current: Config, updates: Partial<Config>): { config: Config; siteChanged: boolean } {
  validateConfigUpdates(updates, current);

  const siteChanged = SITE_FIELDS.some(
    (field) => updates[field] !== undefined && updates[field] !== current[field]
  );

  const mergedCookies = {
    ...current.cookies,
    ...(updates.cookies || {})
  };
  if (siteChanged) {
    mergedCookies.sessionid = "";
    mergedCookies.csrftoken = "";
    mergedCookies.x_access_token = "";
  }

  return {
    siteChanged,
    config: { ...current, ...updates, cookies: mergedCookies }
  };
}

/**
 * Updates a portion of the configuration.
 * Validates input, and clears stale session cookies whenever the site changes
 * (so callers no longer have to remember to clear them manually).
 */
export async function updateConfig(updates: Partial<Config>): Promise<Config> {
  const current = await loadConfig();
  const { config: updated, siteChanged } = applyConfigUpdate(current, updates);
  if (siteChanged) {
    console.log("[Config] Site changed — cleared stale session cookies");
  }
  await saveConfig(updated);
  return updated;
}

/**
 * Resets the in-memory cached configuration (used primarily in tests).
 */
export function resetConfigCache(): void {
  cachedConfig = null;
}

