import { existsSync, readdirSync } from "fs";
import { join } from "path";

/**
 * Some upstream tests replay real traffic from docs/*.har. Those sample files
 * are gitignored, so a fresh clone never has them. Detect their presence so the
 * dependent tests can skip explicitly (with a reason) instead of failing — and
 * automatically run again once samples are added.
 */
export function hasHarSamples(): boolean {
  const docsDir = join(process.cwd(), "docs");
  if (!existsSync(docsDir)) return false;
  try {
    return readdirSync(docsDir, { recursive: true }).some(
      (name) => typeof name === "string" && name.endsWith(".har")
    );
  } catch {
    return false;
  }
}

export const HAS_HAR_SAMPLES = hasHarSamples();
