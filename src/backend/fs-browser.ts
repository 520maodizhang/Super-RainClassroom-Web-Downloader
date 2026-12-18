import { promises as fs } from "fs";
import { resolve, parse, sep } from "path";

export interface FsEntry {
  name: string;
  path: string;
  isDir: boolean;
}

/**
 * Directory browser used by the "choose folder" picker in the UI.
 * Only lists names/paths — never reads file contents.
 */

/** Resolve a path for browsing: empty -> cwd, relative -> cwd-relative, absolute -> as-is. */
export function normalizePath(requestedPath: string, cwd: string = process.cwd()): string {
  const p = (requestedPath || "").trim();
  return resolve(cwd, p || ".");
}

/** Parent directory, or null at filesystem root. */
export function parentOf(dirPath: string): string | null {
  const parsed = parse(dirPath);
  const parent = parsed.root === dirPath ? null : parsed.dir;
  return parent === dirPath ? null : parent;
}

/** Async listing of immediate children (directories first, then files hidden). */
export async function readDirectory(requestedPath: string, cwd: string = process.cwd()): Promise<{ current: string; parent: string | null; entries: FsEntry[]; error?: string }> {
  const current = normalizePath(requestedPath, cwd);
  try {
    const items = await fs.readdir(current, { withFileTypes: true });
    const entries: FsEntry[] = items
      .filter((item) => item.isDirectory())
      .map((item) => ({ name: item.name, path: joinPath(current, item.name), isDir: true }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    return { current, parent: parentOf(current), entries };
  } catch (err) {
    return { current, parent: parentOf(current), entries: [], error: err instanceof Error ? err.message : String(err) };
  }
}

function joinPath(dir: string, name: string): string {
  return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
}

/** Windows drive roots + home — used as quick-jump shortcuts in the picker. */
export function quickRoots(cwd: string = process.cwd()): FsEntry[] {
  const roots: FsEntry[] = [];
  if (process.platform === "win32") {
    for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
      const drive = `${letter}:\\`;
      // Only include drives that exist (best-effort, sync check via cwd access is not possible here)
      roots.push({ name: drive, path: drive, isDir: true });
    }
  }
  const home = process.env.USERPROFILE || process.env.HOME || "";
  if (home) roots.unshift({ name: "用户主目录", path: home, isDir: true });
  roots.unshift({ name: "项目目录", path: cwd, isDir: true });
  return roots;
}
