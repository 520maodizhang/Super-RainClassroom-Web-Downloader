/**
 * Shared academic-term helpers.
 *
 * Rain Classroom term codes look like 202601 (fall) / 202502 (spring),
 * where the leading four digits are the academic year the term starts.
 * Both the online course filter and the offline HAR parser use this module
 * so the active-term rule has a single source of truth.
 */

/** Returns the term code that should be treated as "currently active". */
export function currentTermCode(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  if (month >= 9) return `${year}01`;
  if (month <= 6) return `${year - 1}02`;
  return `${year}01`;
}

/**
 * Whether a term should be visible when "show archived" is disabled.
 * `latest` is always kept; otherwise only the active term passes.
 */
export function isActiveTerm(term: string, showArchived: boolean, now?: Date): boolean {
  if (showArchived) return true;
  const code = String(term || "");
  return code === "latest" || code === currentTermCode(now);
}
