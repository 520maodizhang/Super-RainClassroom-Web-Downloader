import { mkdtempSync, copyFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

/**
 * Test bootstrap (loaded via bunfig.toml preload, before any test module).
 * Points every config read/write at a fresh temp directory so the test suite
 * can never mutate the user's real config/default.json — the root cause of
 * "running tests silently flipped my offline mode / download dir".
 */
const dir = mkdtempSync(join(tmpdir(), "rainclassroom-test-"));
const template = join(process.cwd(), "config", "default.example.json");
copyFileSync(template, join(dir, "default.json"));
copyFileSync(template, join(dir, "default.example.json"));
process.env.RAIN_CONFIG_DIR = dir;
