/**
 * Best-effort extraction of instructor names from Rain Classroom payloads.
 *
 * The upstream API is not consistent across sites/versions: the teacher can be
 * a plain string, a list of objects, or nested under `course`. This module is
 * the single place that knows all those shapes so both the online course list
 * and the offline HAR cache render the same teacher label.
 */

/** Fields on a course item that may carry the instructor. */
const TEACHER_FIELDS = [
  "teacher_name",
  "teacherName",
  "teacher_names",
  "teacherNames",
  "teacher_list",
  "teacherList",
  "teachers",
  "teacher",
  "instructor_name",
  "instructorName",
  "instructor",
  "lecturer_name",
  "lecturer",
  "creator_name",
  "creatorName",
  "user_name",
  "userName",
  "realname",
  "realName"
];

/** Fields on an instructor object that carry the human-readable name. */
const NAME_FIELDS = [
  "name",
  "realname",
  "realName",
  "nickname",
  "nickName",
  "username",
  "userName",
  "teacher_name",
  "teacherName"
];

/** Inner wrappers sometimes seen around the instructor object. */
const INNER_WRAPPERS = ["info", "user", "data", "teacherInfo", "teacher_info"];

function dedupe(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

/** Resolve one teacher-shaped value (string / object / array) to a label. */
function fromTeacherValue(value: unknown, depth = 0): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    // A few upstream records put a course website into the teacher field.
    // Treat it as missing instead of rendering "👤 上课网站 http://..." on cards.
    if (!trimmed || /^上课网站/i.test(trimmed) || /https?:\/\//i.test(trimmed)) {
      return "";
    }
    return trimmed;
  }

  if (Array.isArray(value)) {
    if (depth > 2) return "";
    return dedupe(value.map((entry) => fromTeacherValue(entry, depth + 1))).join("、");
  }

  if (value && typeof value === "object" && depth <= 2) {
    const obj = value as Record<string, unknown>;
    for (const field of NAME_FIELDS) {
      const label = fromTeacherValue(obj[field], depth + 1);
      if (label) return label;
    }
    for (const wrapper of INNER_WRAPPERS) {
      if (obj[wrapper] != null) {
        const label = fromTeacherValue(obj[wrapper], depth + 1);
        if (label) return label;
      }
    }
  }

  return "";
}

/**
 * Extract a teacher label from one or more candidate payloads.
 * Earlier sources win; pass the course-list item first, then the classroom detail.
 */
export function extractTeacher(...sources: unknown[]): string {
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const obj = source as Record<string, unknown>;

    for (const field of TEACHER_FIELDS) {
      if (obj[field] == null) continue;
      const label = fromTeacherValue(obj[field]);
      if (label) return label;
    }

    // Nested course object: { course: { teacher_name: ... } }
    if (obj.course && typeof obj.course === "object") {
      const label = extractTeacher(obj.course);
      if (label) return label;
    }

    // Some details nest the course under `data`.
    if (obj.data && typeof obj.data === "object") {
      const label = extractTeacher(obj.data);
      if (label) return label;
    }
  }

  return "";
}
