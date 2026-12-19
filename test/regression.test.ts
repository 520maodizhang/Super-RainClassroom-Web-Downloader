import { expect, test, describe } from "bun:test";
import { currentTermCode, isActiveTerm } from "../src/backend/term";
import { resolveDownloadDir } from "../src/backend/downloader";
import { normalizePath, parentOf, quickRoots } from "../src/backend/fs-browser";
import {
  DOWNLOADS_TOKEN,
  expandDownloadDir,
  systemDownloadDir,
  systemFolders
} from "../src/backend/paths";
import { buildNativePickCommand, parsePickerOutput } from "../src/backend/native-picker";
import { extractTeacher } from "../src/backend/teacher";
import { fetchWithRetry } from "../src/backend/offline-routes";
import {
  applyConfigUpdate,
  validateConfigUpdates,
  type Config
} from "../src/backend/config";

/** A minimal, fully-populated config used as an immutable fixture. */
function baseConfig(overrides: Partial<Config> = {}): Config {
  return {
    port: 3000,
    hue: 165,
    downloadDir: "downloads",
    concurrency: 5,
    offlineMode: false,
    showArchived: false,
    autoConvertPdf: false,
    autoConvertPpt: false,
    yuketangUrl: "https://changjiang.yuketang.cn",
    yuketangWsUrl: "wss://changjiang.yuketang.cn/wsapp/",
    examUrl: "https://changjiang-exam.yuketang.cn",
    cookies: {
      sessionid: "old-session",
      csrftoken: "old-token",
      xtbz: "ykt",
      university_id: "123",
      platform_id: "3"
    },
    ...overrides
  };
}

describe("Term code helpers (shared by online + offline course filters)", () => {
  test("currentTermCode maps September+ to the fall term of the same year", () => {
    expect(currentTermCode(new Date(2026, 11, 18))).toBe("202601");
    expect(currentTermCode(new Date(2025, 8, 1))).toBe("202501");
  });

  // Encoding convention (pre-existing): spring uses the prior calendar year + "02",
  // e.g. spring 2026 -> 202502. The fall branch (current date -> YYYY01) was verified
  // live against the Changjiang site (2026-12 -> 202601). The spring branch has no
  // live sample yet, so these tests pin the current convention rather than redefine it.
  test("currentTermCode maps January-June to the spring term of the prior year", () => {
    expect(currentTermCode(new Date(2026, 2, 10))).toBe("202502");
    expect(currentTermCode(new Date(2024, 5, 30))).toBe("202302");
  });

  test("currentTermCode maps July-August to the upcoming fall term", () => {
    expect(currentTermCode(new Date(2026, 6, 15))).toBe("202601");
  });

  test("isActiveTerm keeps 'latest' and the active term, drops archived terms", () => {
    const now = new Date(2026, 11, 18); // active term = 202601
    expect(isActiveTerm("latest", false, now)).toBe(true);
    expect(isActiveTerm("202601", false, now)).toBe(true);
    expect(isActiveTerm("202502", false, now)).toBe(false);
    expect(isActiveTerm("202402", false, now)).toBe(false);
  });

  test("isActiveTerm keeps everything when showArchived is true", () => {
    const now = new Date(2026, 11, 18);
    expect(isActiveTerm("202402", true, now)).toBe(true);
    expect(isActiveTerm("anything", true, now)).toBe(true);
  });

  test("isActiveTerm handles empty/undefined-like terms safely", () => {
    const now = new Date(2026, 11, 18);
    expect(isActiveTerm("", false, now)).toBe(false);
    expect(isActiveTerm("", true, now)).toBe(true);
  });
});

describe("Teacher extraction (card label + course search)", () => {
  test("reads a plain teacher_name string", () => {
    expect(extractTeacher({ teacher_name: "  张三  " })).toBe("张三");
    expect(extractTeacher({ teacherName: "李四" })).toBe("李四");
  });

  test("reads a single teacher object", () => {
    expect(extractTeacher({ teacher: { name: "王五" } })).toBe("王五");
    expect(extractTeacher({ instructor: { realname: "赵六" } })).toBe("赵六");
  });

  test("joins multiple teachers and de-duplicates them", () => {
    const item = {
      teachers: [
        { name: "张三" },
        { realname: "李四" },
        { name: "张三" }
      ]
    };
    expect(extractTeacher(item)).toBe("张三、李四");
  });

  test("falls back to a nested course object", () => {
    expect(extractTeacher({ course: { name: "物理", teacher_name: "钱七" } })).toBe("钱七");
  });

  test("earlier sources win, later ones fill in the gap", () => {
    const listItem = { name: "课程A", teacher_name: "列表老师" };
    const detail = { data: { teacher: { name: "详情老师" } } };
    expect(extractTeacher(listItem, detail)).toBe("列表老师");
    expect(extractTeacher({}, detail)).toBe("详情老师");
  });

  test("ignores a course website mistakenly stored in the teacher field", () => {
    expect(extractTeacher({ teacher_name: "上课网站 http://zcst.fanya.chaoxing.com/" })).toBe("");
    expect(extractTeacher({ teacher: "https://example.com" })).toBe("");
  });

  test("returns an empty string when no teacher field is present", () => {
    expect(extractTeacher({ name: "课程A", term: "202601" })).toBe("");
    expect(extractTeacher(null, undefined, 42)).toBe("");
  });
});

describe("Upstream 5xx retry (keeps the course list from going empty)", () => {
  test("retries transient 5xx responses and succeeds", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return calls < 3
        ? new Response("upstream error", { status: 503 })
        : new Response("ok", { status: 200 });
    }) as typeof fetch;
    try {
      const res = await fetchWithRetry("https://example.test/list", {}, 3);
      expect(res.status).toBe(200);
      expect(calls).toBe(3);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("does not retry a 4xx response", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response("unauthorized", { status: 401 });
    }) as typeof fetch;
    try {
      const res = await fetchWithRetry("https://example.test/list", {}, 3);
      expect(res.status).toBe(401);
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("throws after exhausting all attempts", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response("down", { status: 500 });
    }) as typeof fetch;
    try {
      let threw = false;
      try {
        await fetchWithRetry("https://example.test/list", {}, 2);
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Config update validation", () => {
  test("accepts valid HTTP/HTTPS/WS/WSS URLs and a valid concurrency", () => {
    const current = baseConfig();
    expect(() =>
      validateConfigUpdates(
        {
          yuketangUrl: "https://www.yuketang.cn",
          yuketangWsUrl: "wss://www.yuketang.cn/wsapp/",
          examUrl: "https://examination.xuetangx.com",
          concurrency: 3
        },
        current
      )
    ).not.toThrow();
  });

  test("rejects a malformed site URL", () => {
    expect(() =>
      validateConfigUpdates({ yuketangUrl: "not-a-url" }, baseConfig())
    ).toThrow(/站点地址/);
  });

  test("rejects a wrong scheme on the WebSocket URL", () => {
    expect(() =>
      validateConfigUpdates({ yuketangWsUrl: "https://wrong.example/ws" }, baseConfig())
    ).toThrow(/WebSocket/);
  });

  test("rejects an empty exam URL", () => {
    expect(() =>
      validateConfigUpdates({ examUrl: "   " }, baseConfig())
    ).toThrow(/考试站/);
  });

  test("rejects out-of-range concurrency values", () => {
    expect(() => validateConfigUpdates({ concurrency: 0 }, baseConfig())).toThrow(/并发/);
    expect(() => validateConfigUpdates({ concurrency: 11 }, baseConfig())).toThrow(/并发/);
    expect(() => validateConfigUpdates({ concurrency: 2.5 }, baseConfig())).toThrow(/并发/);
  });

  test("rejects an out-of-range port", () => {
    expect(() => validateConfigUpdates({ port: 70000 }, baseConfig())).toThrow(/端口/);
  });

  test("accepts and merges forceRedownload without clearing session", () => {
    const current = baseConfig();
    current.cookies.sessionid = "keep-me";
    const { config } = applyConfigUpdate(current, { forceRedownload: true });
    expect(config.forceRedownload).toBe(true);
    expect(config.cookies.sessionid).toBe("keep-me");
  });
});

describe("Config update merge — site change clears stale session", () => {
  test("changing the main site URL clears sessionid/csrftoken/x_access_token", () => {
    const current = baseConfig();
    const { config, siteChanged } = applyConfigUpdate(current, {
      yuketangUrl: "https://www.yuketang.cn"
    });
    expect(siteChanged).toBe(true);
    expect(config.yuketangUrl).toBe("https://www.yuketang.cn");
    expect(config.cookies.sessionid).toBe("");
    expect(config.cookies.csrftoken).toBe("");
    expect(config.cookies.x_access_token).toBe("");
    // Non-session fields must survive.
    expect(config.cookies.xtbz).toBe("ykt");
    expect(config.cookies.university_id).toBe("123");
  });

  test("changing only the WebSocket URL also counts as a site change", () => {
    const { siteChanged } = applyConfigUpdate(baseConfig(), {
      yuketangWsUrl: "wss://www.yuketang.cn/wsapp/"
    });
    expect(siteChanged).toBe(true);
  });

  test("auto-overwriting examUrl (exam_host) must NOT clear the login session", () => {
    // downloader.refreshXuetangxAuth writes back the exam_host returned by the
    // server. This is a programmatic correction, not a user site switch — wiping
    // cookies here would break exam/homework downloads mid-flow.
    const current = baseConfig();
    const { config, siteChanged } = applyConfigUpdate(current, {
      examUrl: "https://changjiang-exam.yuketang.cn"
    });
    expect(siteChanged).toBe(false);
    expect(config.cookies.sessionid).toBe("old-session");
    expect(config.cookies.csrftoken).toBe("old-token");
    expect(config.examUrl).toBe("https://changjiang-exam.yuketang.cn");
  });

  test("setting the same site values does NOT clear the session", () => {
    const current = baseConfig();
    const { config, siteChanged } = applyConfigUpdate(current, {
      yuketangUrl: current.yuketangUrl,
      yuketangWsUrl: current.yuketangWsUrl,
      examUrl: current.examUrl
    });
    expect(siteChanged).toBe(false);
    expect(config.cookies.sessionid).toBe("old-session");
  });

  test("login flow (cookies only) preserves the freshly-written sessionid", () => {
    const { config, siteChanged } = applyConfigUpdate(baseConfig(), {
      cookies: { ...baseConfig().cookies, sessionid: "fresh-login-session", csrftoken: "new-token" }
    });
    expect(siteChanged).toBe(false);
    expect(config.cookies.sessionid).toBe("fresh-login-session");
    expect(config.cookies.csrftoken).toBe("new-token");
  });

  test("non-site settings keep the session intact", () => {
    const { config, siteChanged } = applyConfigUpdate(baseConfig(), {
      concurrency: 8,
      showArchived: true,
      autoConvertPdf: true
    });
    expect(siteChanged).toBe(false);
    expect(config.concurrency).toBe(8);
    expect(config.showArchived).toBe(true);
    expect(config.cookies.sessionid).toBe("old-session");
  });

  test("explicit empty cookies on site switch stay empty (no double-login)", () => {
    const current = baseConfig();
    const { config } = applyConfigUpdate(current, {
      yuketangUrl: "https://huanghe.yuketang.cn",
      cookies: { ...current.cookies, sessionid: "", csrftoken: "" }
    });
    expect(config.cookies.sessionid).toBe("");
    expect(config.cookies.csrftoken).toBe("");
  });
});

describe("Download directory resolution (absolute path bug)", () => {
  test("absolute Windows path is used as-is, not appended under the project", () => {
    const cwd = "C:\\Projects\\RainClassroom-Exam-Downloader";
    expect(resolveDownloadDir("D:\\我的课件", cwd)).toBe("D:\\我的课件");
    expect(resolveDownloadDir("C:/Users/mac/Downloads", cwd)).toBe("C:\\Users\\mac\\Downloads");
  });

  test("relative path stays under project root", () => {
    const cwd = "C:\\Projects\\RainClassroom-Exam-Downloader";
    expect(resolveDownloadDir("downloads", cwd)).toBe("C:\\Projects\\RainClassroom-Exam-Downloader\\downloads");
  });

  test("empty / whitespace dir defaults to the OS Downloads folder (portable)", () => {
    const cwd = "C:\\Projects\\RainClassroom-Exam-Downloader";
    expect(resolveDownloadDir("", cwd)).toBe(systemDownloadDir());
    expect(resolveDownloadDir("   ", cwd)).toBe(systemDownloadDir());
    expect(resolveDownloadDir("", cwd)).not.toContain("RainClassroom-Exam-Downloader");
  });

  test("folder browser normalizes relative and absolute paths consistently", () => {
    const cwd = "C:\\Projects\\RainClassroom-Exam-Downloader";
    expect(normalizePath("downloads", cwd)).toBe("C:\\Projects\\RainClassroom-Exam-Downloader\\downloads");
    expect(normalizePath("D:\\课件", cwd)).toBe("D:\\课件");
  });

  test("folder browser expands @downloads token to real Downloads folder", () => {
    const cwd = "C:\\WorkBuddy\\session\\RainClassroom-Exam-Downloader";
    expect(normalizePath("@downloads", cwd)).toBe(systemDownloadDir());
    expect(normalizePath("@downloads", cwd)).not.toContain("RainClassroom-Exam-Downloader");
  });

  test("parentOf walks up until filesystem root", () => {
    expect(parentOf("C:\\a\\b")).toBe("C:\\a");
    expect(parentOf("C:\\")).toBe(null);
  });
});

describe("Portable download dir + project-independent folder shortcuts", () => {
  test("@downloads token expands to the OS Downloads folder, not the project", () => {
    const cwd = "C:\\WorkBuddy\\some-session\\RainClassroom-Exam-Downloader";
    expect(DOWNLOADS_TOKEN).toBe("@downloads");
    expect(expandDownloadDir("@downloads", cwd)).toBe(systemDownloadDir());
    expect(expandDownloadDir("@downloads", cwd)).not.toContain("RainClassroom-Exam-Downloader");
  });

  test("systemDownloadDir is absolute and outside the project tree", () => {
    const d = systemDownloadDir();
    expect(d.length).toBeGreaterThan(0);
    expect(d).not.toContain("RainClassroom-Exam-Downloader");
  });

  test("systemFolders contains universal locations", () => {
    const names = systemFolders().map((f) => f.name);
    expect(names).toContain("下载");
    expect(names).toContain("用户主目录");
  });

  test("folder picker shortcuts never include a project directory", () => {
    const roots = quickRoots("C:\\WorkBuddy\\session\\RainClassroom-Exam-Downloader");
    expect(roots.some((r) => r.path.includes("RainClassroom-Exam-Downloader"))).toBe(false);
    expect(roots.some((r) => r.name === "项目目录")).toBe(false);
    expect(roots.length).toBeGreaterThan(0);
  });
});

describe("OS-native folder picker command", () => {
  test("Windows uses PowerShell with STA and a FolderBrowserDialog", () => {
    const spec = buildNativePickCommand("win32");
    expect(spec).not.toBeNull();
    expect(spec!.cmd.toLowerCase()).toContain("powershell");
    expect(spec!.args).toContain("-STA");
    expect(spec!.args.join(" ")).toContain("FolderBrowserDialog");
  });

  test("macOS and Linux have native commands; unknown platforms do not", () => {
    expect(buildNativePickCommand("darwin")!.cmd).toBe("osascript");
    expect(buildNativePickCommand("linux")!.cmd).toBe("zenity");
    expect(buildNativePickCommand("plan9")).toBeNull();
  });

  test("native picker output parses path, cancellation and error", () => {
    expect(parsePickerOutput("C:\\Users\\mac\\Downloads\n", 0, "")).toEqual({
      ok: true,
      path: "C:\\Users\\mac\\Downloads"
    });
    expect(parsePickerOutput("__CANCELLED__", 0, "")).toEqual({ ok: false, cancelled: true });
    expect(parsePickerOutput("", 1, "user cancelled").cancelled).toBe(true);
    expect(parsePickerOutput("", 1, "boom").error).toContain("boom");
  });
});
