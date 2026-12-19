import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { promises as fs } from "fs";
import { join } from "path";
import { broadcastProgress, downloadLesson, progressClients, writeManifest } from "../src/backend/downloader";
import { updateConfig, resetConfigCache } from "../src/backend/config";
import { app } from "../src/index";
import { HAS_HAR_SAMPLES } from "./har-fixtures";

describe("Downloader Queue and Problem Extraction Tests", () => {
  const testDownloadDir = "test_downloads";

  beforeAll(async () => {
    resetConfigCache();
    await updateConfig({
      offlineMode: true,
      downloadDir: testDownloadDir,
      concurrency: 3
    });
  });

  afterAll(async () => {
    // Clean up test_downloads folder
    try {
      await fs.rm(join(process.cwd(), testDownloadDir), { recursive: true, force: true });
    } catch {}
    resetConfigCache();
  });

  test.skipIf(!HAS_HAR_SAMPLES)("should download slides and extract problems in offline mode", async () => {
    const classroomId = "29291320"; // 编译原理
    const lessonId = "1689657328074605440";
    const courseName = "编译原理";
    const lessonIndex = 11;
    const lessonTitle = "第5章（2）";

    // Run the download process directly
    await downloadLesson(classroomId, lessonId, courseName, lessonIndex, lessonTitle);

    // Verify slide files exist
    const lessonDir = join(process.cwd(), testDownloadDir, courseName, "11_编译原理_20260520");
    const slide1 = join(lessonDir, "001.jpg"); // First slide index is 1
    const slideExists = await fs.stat(slide1).then(() => true).catch(() => false);
    expect(slideExists).toBe(true);

    // Verify problems folder and extracted problem exists
    const problemDir = join(process.cwd(), testDownloadDir, courseName, "problem");
    const problemFile = join(problemDir, "11_01.jpg");
    const problemExists = await fs.stat(problemFile).then(() => true).catch(() => false);
    expect(problemExists).toBe(true);
    
    // Check that we can hit the triggering HTTP endpoint too
    const res = await app.handle(new Request("http://localhost/api/download/lesson", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classroomId,
        lessonId,
        courseName,
        lessonIndex,
        lessonTitle
      })
    }));
    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean };
    expect(body.success).toBe(true);
  });

  test.skipIf(!HAS_HAR_SAMPLES)("should download exam in offline mode", async () => {
    const classroomId = "29287752"; // 计算机图形学
    const lessonId = "4327178";
    const courseName = "计算机图形学";
    const lessonIndex = 1;
    const lessonTitle = "CG-6&7";

    // Run the download process directly with leafType = 5
    await downloadLesson(classroomId, lessonId, courseName, lessonIndex, lessonTitle, 5);

    // Verify md file exists
    const lessonDir = join(process.cwd(), testDownloadDir, courseName, "01_CG-6&7");
    const mdFile = join(lessonDir, "CG-6&7.md");
    const mdExists = await fs.stat(mdFile).then(() => true).catch(() => false);
    expect(mdExists).toBe(true);

    const content = await fs.readFile(mdFile, "utf-8");
    expect(content).toContain("考试详情: CG-6&7");
  });

  test.skipIf(!HAS_HAR_SAMPLES)("should download multiple presentations in offline mode without conflict", async () => {
    const classroomId = "29287752";
    const lessonId = "1647680549202234496";
    const courseName = "计算机图形学";
    const lessonIndex = 3;
    const lessonTitle = "计算机图形学 Computer Graphics-0323";

    // Enable PDF/PPT conversion for testing
    await updateConfig({
      autoConvertPdf: true,
      autoConvertPpt: true
    });

    // Run the download process directly
    await downloadLesson(classroomId, lessonId, courseName, lessonIndex, lessonTitle);

    // Verify multiple presentation subfolders exist directly under courseName
    const courseNameDir = join(process.cwd(), testDownloadDir, courseName);
    
    // We expect two directories for presentations:
    // 1. "03_计算机图形学_20260323_1"
    // 2. "03_计算机图形学_20260323_2"
    const subfolder1 = join(courseNameDir, "03_计算机图形学_20260323_1");
    const subfolder2 = join(courseNameDir, "03_计算机图形学_20260323_2");
    
    const subfolder1Exists = await fs.stat(subfolder1).then(() => true).catch(() => false);
    const subfolder2Exists = await fs.stat(subfolder2).then(() => true).catch(() => false);
    
    expect(subfolder1Exists).toBe(true);
    expect(subfolder2Exists).toBe(true);

    // Verify slide files exist in each subfolder
    const files1 = await fs.readdir(subfolder1);
    const files2 = await fs.readdir(subfolder2);
    expect(files1.length).toBeGreaterThan(0);
    expect(files2.length).toBeGreaterThan(0);

    // Verify PDF and PPTX files were successfully generated
    const pdf1 = join(subfolder1, "03_计算机图形学_20260323_1.pdf");
    const pptx1 = join(subfolder1, "03_计算机图形学_20260323_1.pptx");
    const pdf2 = join(subfolder2, "03_计算机图形学_20260323_2.pdf");
    const pptx2 = join(subfolder2, "03_计算机图形学_20260323_2.pptx");

    expect(await fs.stat(pdf1).then(() => true).catch(() => false)).toBe(true);
    expect(await fs.stat(pptx1).then(() => true).catch(() => false)).toBe(true);
    expect(await fs.stat(pdf2).then(() => true).catch(() => false)).toBe(true);
    expect(await fs.stat(pptx2).then(() => true).catch(() => false)).toBe(true);

    // Verify problems folder and extracted problems exist with correct naming
    const problemDir = join(courseNameDir, "problem");
    const prob1 = join(problemDir, "03_1_01.jpg");
    const prob2 = join(problemDir, "03_2_01.jpg");
    const prob1Exists = await fs.stat(prob1).then(() => true).catch(() => false);
    const prob2Exists = await fs.stat(prob2).then(() => true).catch(() => false);

    expect(prob1Exists).toBe(true);
    expect(prob2Exists).toBe(true);

    // Reset config options
    await updateConfig({
      autoConvertPdf: false,
      autoConvertPpt: false
    });
  });
});

describe("Progress broadcast detail (no false success)", () => {
  function captureBroadcast() {
    const received: any[] = [];
    const mockClient = { send: (payload: string) => received.push(JSON.parse(payload)) };
    progressClients.add(mockClient);
    return {
      received,
      cleanup: () => progressClients.delete(mockClient)
    };
  }

  test("partial status carries counts and warnings", () => {
    const cap = captureBroadcast();
    try {
      broadcastProgress("lesson-1", 100, "0 KB/s", "partial", {
        downloaded: 8,
        skipped: 2,
        failed: 1,
        total: 11,
        warnings: ["1 张幻灯片下载失败"]
      });
      expect(cap.received).toHaveLength(1);
      const msg = cap.received[0];
      expect(msg.status).toBe("partial");
      expect(msg.detail.failed).toBe(1);
      expect(msg.detail.skipped).toBe(2);
      expect(msg.detail.warnings[0]).toContain("幻灯片下载失败");
    } finally {
      cap.cleanup();
    }
  });

  test("failed status carries the reason instead of a bare flag", () => {
    const cap = captureBroadcast();
    try {
      broadcastProgress("lesson-2", 0, "0 KB/s", "failed", {
        warnings: ["未获取到任何可用数据"]
      });
      expect(cap.received[0].status).toBe("failed");
      expect(cap.received[0].detail.warnings[0]).toContain("未获取到任何可用数据");
    } finally {
      cap.cleanup();
    }
  });

  test("completed status still works without detail for backward compatibility", () => {
    const cap = captureBroadcast();
    try {
      broadcastProgress("lesson-3", 100, "0 KB/s", "completed");
      expect(cap.received[0].status).toBe("completed");
      expect(cap.received[0].detail).toBeUndefined();
    } finally {
      cap.cleanup();
    }
  });
});

describe("Download manifest", () => {
  test("writes a readable manifest with files and warnings", async () => {
    const dir = join(process.cwd(), "test_downloads", "manifest-check");
    await fs.mkdir(dir, { recursive: true });
    try {
      await writeManifest(dir, {
        courseName: "测试课程",
        lessonTitle: "第一节",
        lessonId: "123",
        leafType: 8,
        downloadedAt: "2026-12-19T00:00:00.000Z",
        sourceUrl: "https://example.com/chapter",
        files: ["001.jpg", "002.jpg"],
        warnings: ["缺失幻灯片：003.jpg"]
      });
      const manifest = JSON.parse(await fs.readFile(join(dir, "manifest.json"), "utf-8"));
      expect(manifest.courseName).toBe("测试课程");
      expect(manifest.files).toHaveLength(2);
      expect(manifest.warnings[0]).toContain("缺失幻灯片");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
