import { existsSync } from "fs";
import { homedir, platform } from "os";
import { join, resolve } from "path";

/**
 * Portable token for the OS "Downloads" folder. Stored in config so a config
 * file works unchanged on any machine / any user account.
 */
export const DOWNLOADS_TOKEN = "@downloads";

/** Candidate names of the user's Downloads folder across locales/OSes. */
function downloadCandidates(): string[] {
  const homes = [homedir(), process.env.USERPROFILE, process.env.HOME].filter(
    (h): h is string => !!h
  );
  const names = platform() === "win32" ? ["Downloads", "下载"] : ["Downloads"];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const home of homes) {
    for (const name of names) {
      const p = join(home, name);
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
  }
  return out;
}

/**
 * Absolute path to the OS "Downloads" folder. Prefers an existing folder so
 * localised names (e.g. 下载) work; otherwise returns the standard default.
 */
export function systemDownloadDir(): string {
  const candidates = downloadCandidates();
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
}

/**
 * Expand the configured download directory to an absolute path.
 * - empty / "@downloads"  -> OS Downloads folder (portable)
 * - absolute path         -> used as-is
 * - any other string      -> resolved against cwd (legacy relative behaviour)
 */
export function expandDownloadDir(value: string, cwd: string = process.cwd()): string {
  const dir = (value || "").trim();
  if (!dir || dir === DOWNLOADS_TOKEN) return systemDownloadDir();
  return resolve(cwd, dir);
}

export interface SystemFolder {
  name: string;
  path: string;
}

/** Universal folder shortcuts shown in the picker — never project-specific. */
export function systemFolders(): SystemFolder[] {
  const home = homedir();
  const specifics: SystemFolder[] = [
    { name: "下载", path: systemDownloadDir() },
    { name: "桌面", path: join(home, platform() === "win32" ? "Desktop" : "Desktop") },
    { name: "文档", path: join(home, platform() === "win32" ? "Documents" : "Documents") },
    { name: "用户主目录", path: home }
  ];
  if (platform() === "win32") {
    specifics.splice(1, 0, { name: "桌面(中文)", path: join(home, "桌面") });
    specifics.splice(3, 0, { name: "文档(中文)", path: join(home, "文档") });
  }
  // De-duplicate by path, drop non-existing entries (except home, always shown).
  const seen = new Set<string>();
  return specifics.filter((f) => {
    if (seen.has(f.path)) return false;
    seen.add(f.path);
    return f.path === home || existsSync(f.path);
  });
}
