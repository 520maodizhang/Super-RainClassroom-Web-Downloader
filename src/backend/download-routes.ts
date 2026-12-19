import { Elysia } from "elysia";
import { broadcastProgress, downloadLesson, progressClients } from "./downloader";

interface LessonRequest {
  lessonId: string;
  lessonIndex: number;
  lessonTitle: string;
  leafType?: number;
}

export const downloadPlugin = new Elysia()
  .post("/api/download/lesson", ({ body }: { body: LessonRequest & { classroomId: string; courseName: string } }) => {
    const { classroomId, courseName, lessonId, lessonIndex, lessonTitle, leafType } = body;
    console.log(`[Download] Triggering download for lesson ${lessonId} (${lessonTitle}), leafType: ${leafType}`);

    // Trigger download in background asynchronously
    downloadLesson(classroomId, lessonId, courseName, lessonIndex, lessonTitle, leafType ?? 8).catch(err => {
      console.error(`[Download] Background download failed for lesson ${lessonId}:`, err);
    });

    return { success: true, message: "Download started in background" };
  })
  .post("/api/download/batch", ({ body }: { body: { classroomId: string; courseName: string; lessons: LessonRequest[] } }) => {
    const { classroomId, courseName, lessons } = body;
    const batchId = `batch_${Date.now()}`;
    console.log(`[Download] Batch ${batchId}: ${lessons.length} lessons for ${courseName}`);

    if (!Array.isArray(lessons) || lessons.length === 0) {
      return { success: false, message: "没有可下载的课程项目", batchId };
    }

    broadcastProgress(batchId, 0, "0 KB/s", "pending", { total: lessons.length, downloaded: 0 });

    (async () => {
      let completed = 0;
      let partial = 0;
      let failed = 0;
      const warnings: string[] = [];
      for (let i = 0; i < lessons.length; i++) {
        const lesson = lessons[i];
        try {
          const result = await downloadLesson(
            classroomId, lesson.lessonId, courseName, lesson.lessonIndex, lesson.lessonTitle, lesson.leafType ?? 8
          );
          if (result.status === "failed") {
            failed++;
            warnings.push(`${lesson.lessonTitle}：${result.detail?.warnings?.join("；") || "下载失败"}`);
          } else if (result.status === "partial") {
            partial++;
            warnings.push(`${lesson.lessonTitle}：${result.detail?.warnings?.join("；") || "部分成功"}`);
          } else {
            completed++;
          }
        } catch (err: any) {
          failed++;
          warnings.push(`${lesson.lessonTitle}：${err?.message || String(err)}`);
        }
        const done = completed + partial + failed;
        broadcastProgress(batchId, Math.round((done / lessons.length) * 100), "0 KB/s", "downloading", {
          downloaded: done, total: lessons.length, failed, partial
        });
      }
      const status = failed > 0 || partial > 0 ? "partial" : "completed";
      const summary = `共 ${lessons.length} 项：${completed} 成功、${partial} 部分成功、${failed} 失败`;
      broadcastProgress(batchId, 100, "0 KB/s", status, {
        downloaded: completed, total: lessons.length, failed, warnings: [summary, ...warnings]
      });
      console.log(`[Download] Batch ${batchId} finished: ${summary}`);
    })();

    return { success: true, message: `Batch started with ${lessons.length} lessons`, batchId };
  })
  .ws("/api/download/ws", {
    open(ws) {
      console.log("[WS] Download progress client connected");
      progressClients.add(ws);
    },
    close(ws) {
      console.log("[WS] Download progress client disconnected");
      progressClients.delete(ws);
    }
  });
