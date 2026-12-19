// DOM Elements
const loginSection = document.getElementById("login-section");
const successSection = document.getElementById("success-section");
const dashboardSection = document.getElementById("dashboard-section");
const qrImage = document.getElementById("qr-image");
const qrSpinner = document.getElementById("qr-spinner");
const qrMask = document.getElementById("qr-mask");
const statusDot = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");
const themeToggle = document.getElementById("theme-toggle");
const themeIcon = document.getElementById("theme-icon");
const btnRelogin = document.getElementById("btn-relogin");

// Offline mode elements
const offlineSwitch = document.getElementById("offline-switch");
const offlineBanner = document.getElementById("offline-banner");
const courseSelect = document.getElementById("course-select");
const chaptersList = document.getElementById("chapters-list");
const coursesGrid = document.getElementById("courses-grid");
const selectedCourseTitle = document.getElementById("selected-course-title");

let socket = null;
let currentOfflineMode = false;
let currentSelectedCourseName = "";
let currentCourseLessons = []; // downloadable lessons of the currently selected course
let currentSiteUrl = "";
let allCourses = []; // full course list; search filters a copy for rendering

function getSiteLabel(url) {
  const labels = {
    "https://changjiang.yuketang.cn": "长江雨课堂",
    "https://www.yuketang.cn": "雨课堂主站",
    "https://huanghe.yuketang.cn": "黄河雨课堂",
    "https://hetang.yuketang.cn": "荷塘雨课堂"
  };
  return labels[url] || url;
}

const sitePresetMap = {
  changjiang: {
    yuketangUrl: "https://changjiang.yuketang.cn",
    yuketangWsUrl: "wss://changjiang.yuketang.cn/wsapp/",
    examUrl: "https://changjiang-exam.yuketang.cn"
  },
  main: {
    yuketangUrl: "https://www.yuketang.cn",
    yuketangWsUrl: "wss://www.yuketang.cn/wsapp/",
    examUrl: "https://examination.xuetangx.com"
  },
  huanghe: {
    yuketangUrl: "https://huanghe.yuketang.cn",
    yuketangWsUrl: "wss://huanghe.yuketang.cn/wsapp/",
    examUrl: "https://huanghe-exam.yuketang.cn"
  },
  hetang: {
    yuketangUrl: "https://hetang.yuketang.cn",
    yuketangWsUrl: "wss://hetang.yuketang.cn/wsapp/",
    examUrl: "https://hetang-exam.yuketang.cn"
  }
};

// Initialize Theme
function initTheme() {
  const currentTheme = localStorage.getItem("theme") || "dark";
  if (currentTheme === "light") {
    document.body.classList.add("light-theme");
    themeIcon.textContent = "☀️";
  } else {
    document.body.classList.remove("light-theme");
    themeIcon.textContent = "🌙";
  }
}

// Toggle Theme Handler
themeToggle.addEventListener("click", () => {
  document.body.classList.toggle("light-theme");
  const isLight = document.body.classList.contains("light-theme");
  themeIcon.textContent = isLight ? "☀️" : "🌙";
  localStorage.setItem("theme", isLight ? "light" : "dark");
});

// Update Status Utility
function updateStatus(state, text) {
  statusDot.className = "status-dot"; // reset
  statusDot.classList.add(`status-${state}`);
  statusText.textContent = text;
}

// Setup WebSocket Authentication Proxy Connection
function connectAuthWebSocket() {
  if (socket) {
    socket.close();
  }

  qrImage.classList.add("hidden");
  qrSpinner.classList.remove("hidden");
  qrMask.classList.add("hidden");
  updateStatus("pending", "正在建立安全登录通道...");

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}/api/auth/ws`;
  console.log(`[App] Connecting to WebSocket at ${wsUrl}`);
  
  socket = new WebSocket(wsUrl);

  socket.onopen = () => {
    console.log("[App] WebSocket connection opened");
    updateStatus("scanning", "通道已建立，正在获取微信二维码...");
  };

  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      console.log("[App] WebSocket message received:", data.type);

      if (data.type === "qr") {
        qrSpinner.classList.add("hidden");
        qrImage.src = data.image;
        qrImage.classList.remove("hidden");
        updateStatus("scanning", `微信二维码加载成功（${getSiteLabel(currentSiteUrl)}），请扫码登录`);
      } else if (data.type === "success") {
        updateStatus("success", "扫码登录成功！");
        socket.close();
        
        setTimeout(() => {
          loginSection.classList.add("hidden");
          successSection.classList.remove("hidden");
          checkSession(); // Reload session status to load dashboard
        }, 800);
      } else if (data.type === "error") {
        updateStatus("error", data.message || "登录错误");
        qrSpinner.classList.add("hidden");
        qrMask.classList.remove("hidden");
      }
    } catch (err) {
      console.error("[App] Error parsing socket message:", err);
    }
  };

  socket.onerror = (err) => {
    console.error("[App] WebSocket connection error:", err);
    updateStatus("error", "连接认证代理服务器失败");
    qrSpinner.classList.add("hidden");
    qrMask.classList.remove("hidden");
  };

  socket.onclose = () => {
    console.log("[App] WebSocket connection closed");
  };
}

// Login-page site selector: switch site before scanning the QR code
document.getElementById("login-site-preset").addEventListener("change", async (e) => {
  const preset = sitePresetMap[e.target.value];
  if (!preset) return;
  try {
    qrImage.src = "";
    qrImage.classList.add("hidden");
    qrSpinner.classList.remove("hidden");
    updateStatus("pending", `正在切换到${getSiteLabel(preset.yuketangUrl)}...`);
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...preset,
        cookies: { sessionid: "", csrftoken: "" }
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    currentSiteUrl = preset.yuketangUrl;
    document.getElementById("setting-site-preset").value = e.target.value;
    document.getElementById("setting-yuketang-url").value = preset.yuketangUrl;
    document.getElementById("setting-ws-url").value = preset.yuketangWsUrl;
    document.getElementById("setting-exam-url").value = preset.examUrl;
    connectAuthWebSocket();
  } catch (err) {
    console.error("[App] Failed to switch site:", err);
    updateStatus("error", "切换站点失败");
  }
});

// Escape text before injecting it into card markup.
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

// A picked card may sit far down the course list while the outline above it is
// short and already scrolled out of view. Bring the outline (with its title)
// back into view immediately, without waiting for chapter data to load.
function revealChapterOutline() {
  const outline = document.querySelector(".chapters-wrapper");
  if (!outline) return;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  outline.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
}

// Render Widescreen Course Card Grid
function renderCourseGrid(courses) {
  coursesGrid.innerHTML = "";
  if (courses.length === 0) {
    const searching = document.getElementById("course-search").value.trim();
    coursesGrid.innerHTML = searching
      ? `<div class="no-result">没有找到匹配「${escapeHtml(searching)}」的课程，试试其他关键词</div>`
      : '<div class="placeholder-text">暂无课程数据，请检查设置</div>';
    return;
  }

  // Curated premium gradients matching Rain Classroom card styles
  const gradients = [
    "linear-gradient(135deg, #f97316 0%, #ea580c 100%)", // Orange-Red
    "linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)", // Blue
    "linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)", // Purple
    "linear-gradient(135deg, #10b981 0%, #059669 100%)", // Green
    "linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)", // Cyan
  ];

  courses.forEach((course, index) => {
    const card = document.createElement("div");
    card.className = "course-card";
    card.setAttribute("data-id", course.id);
    card.setAttribute("data-sign", course.courseSign);

    const grad = gradients[index % gradients.length];
    const termLabel = course.term === "latest" ? "最新学期" : (course.term || "未知学期");
    const teacher = String(course.teacher || "").trim();
    const teacherLabel = escapeHtml(teacher || "教师未标注");

    card.innerHTML = `
      <div class="course-card-header" style="background: ${grad};">
        <span style="font-size: 0.75rem; opacity: 0.9; font-weight: 500;">${escapeHtml(termLabel)}</span>
        <span style="font-size: 1rem; opacity: 0.8;">🏫</span>
      </div>
      <div class="course-card-body">
        <div class="course-card-name" title="${escapeHtml(course.name)}">${escapeHtml(course.name)}</div>
        <div class="course-card-teacher${teacher ? "" : " is-empty"}" title="授课教师：${teacherLabel}">
          <span class="teacher-icon">👤</span><span class="teacher-name">${teacherLabel}</span>
        </div>
        <div class="course-card-meta">
          <span>进入课程大纲</span>
          <span style="font-weight: 600; color: var(--primary);">→</span>
        </div>
      </div>
    `;

    card.addEventListener("click", () => {
      // De-select all
      document.querySelectorAll(".course-card").forEach(c => c.classList.remove("active"));
      card.classList.add("active");

      // Load chapter outline
      const classroomId = course.id;
      const sign = course.courseSign || "";
      currentSelectedCourseName = course.name;
      selectedCourseTitle.textContent = `章节大纲 - ${course.name}`;
      loadCourseChapters(classroomId, sign);
      revealChapterOutline();
    });

    coursesGrid.appendChild(card);
  });
}

// Filter the cached course list by name / term / teacher / sign.
function applyCourseSearch() {
  const q = document.getElementById("course-search").value.trim().toLowerCase();
  const filtered = !q
    ? allCourses
    : allCourses.filter((c) => {
        const haystack = [c.name, c.term, c.teacher, c.courseSign, c.id]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      });
  const countEl = document.getElementById("course-search-count");
  countEl.textContent = q ? `找到 ${filtered.length} / ${allCourses.length} 门课程` : `共 ${allCourses.length} 门课程`;
  renderCourseGrid(filtered);
}

// Populate Courses List
async function loadCourses() {
  console.log("[App] Starting to load courses...");
  try {
    coursesGrid.innerHTML = '<div class="spinner" style="margin: 2rem auto;"></div>';
    console.log("[App] Fetching courses from /api/offline/courses...");
    const res = await fetch("/api/offline/courses");
    console.log("[App] Fetch courses response status:", res.status);
    if (!res.ok) throw new Error(`Failed to fetch HAR courses: HTTP status ${res.status}`);
    
    const courses = await res.json();
    console.log(`[App] Successfully fetched ${courses.length} courses:`, courses);
    allCourses = Array.isArray(courses) ? courses : [];
    applyCourseSearch();
  } catch (err) {
    console.error("[App] Error loading courses list:", err);
    coursesGrid.innerHTML = `<div class="placeholder-text" style="color: var(--error);">加载课程列表失败: ${err.message || err}</div>`;
  }
}

// Leaf Type helpers
function getLeafBadgeInfo(type) {
  switch (type) {
    case 8: return { text: "课件", className: "badge-ppt" };
    case 9: return { text: "作业", className: "badge-homework" };
    case 5: return { text: "考试", className: "badge-exam" };
    default: return { text: "活动", className: "badge-other" };
  }
}

// Render Chapters and Lessons List
async function loadCourseChapters(classroomId, sign) {
  console.log(`[App] Starting to load course chapters for classroomId: ${classroomId}, sign: ${sign}`);
  try {
    chaptersList.innerHTML = '<div class="spinner" style="margin: 2rem auto;"></div>';
    const initBatchBtn = document.getElementById("btn-download-all");
    if (initBatchBtn) initBatchBtn.classList.add("hidden");
    
    // Fetch chapters (intercepted by backend if in offline mode)
    const url = `/mooc-api/v1/lms/learn/course/chapter?cid=${classroomId}&sign=${sign}&term=latest&classroom_id=${classroomId}`;
    console.log(`[App] Fetching chapters from: ${url}`);
    const res = await fetch(url);
    console.log(`[App] Fetch chapters response status: ${res.status}`);
    if (!res.ok) throw new Error(`Failed to fetch course chapters: HTTP status ${res.status}`);

    const payload = await res.json();
    console.log("[App] Chapters API response payload structure:", payload);
    const chapters = payload.data?.course_chapter || [];
    console.log(`[App] Loaded ${chapters.length} chapters`);

    // Pre-calculate sequential indices separately for PPT, exams, and homework
    let pptIndex = 0;
    let examIndex = 0;
    let hwIndex = 0;
    chapters.forEach(chap => {
      const leaves = chap.section_leaf_list || [];
      leaves.forEach(leaf => {
        if (leaf.leaf_type === 8) {
          pptIndex++;
          leaf.lessonIndex = pptIndex;
        } else if (leaf.leaf_type === 5) {
          examIndex++;
          leaf.lessonIndex = examIndex;
        } else if (leaf.leaf_type === 9) {
          hwIndex++;
          leaf.lessonIndex = hwIndex;
        }
      });
    });
    
    chaptersList.innerHTML = "";

    // Collect downloadable lessons for the "download whole course" action
    const downloadable = [];
    chapters.forEach(chap => {
      (chap.section_leaf_list || []).forEach(leaf => {
        if ([8, 5, 9].includes(leaf.leaf_type) && leaf.lessonIndex !== undefined) {
          downloadable.push({
            lessonId: leaf.id,
            lessonIndex: leaf.lessonIndex,
            lessonTitle: leaf.name,
            leafType: leaf.leaf_type
          });
        }
      });
    });
    currentCourseLessons = downloadable;
    const batchBtn = document.getElementById("btn-download-all");
    if (batchBtn) {
      batchBtn.classList.toggle("hidden", downloadable.length === 0);
      batchBtn.textContent = `下载整门课（${downloadable.length} 项）`;
      batchBtn.onclick = () => triggerBatchDownload(classroomId, currentSelectedCourseName, downloadable);
    }

    if (chapters.length === 0) {
      chaptersList.innerHTML = '<div class="placeholder-text">该课程暂无章节大纲数据</div>';
      return;
    }

    chapters.forEach(chapter => {
      const chapDiv = document.createElement("div");
      chapDiv.className = "chapter-item";
      
      const title = document.createElement("div");
      title.className = "chapter-title";
      title.textContent = chapter.name || "未分类教学活动";
      chapDiv.appendChild(title);

      const lessonsDiv = document.createElement("div");
      lessonsDiv.className = "lessons-list";

      const leaves = chapter.section_leaf_list || [];
      leaves.forEach(leaf => {
        const lessonItem = document.createElement("div");
        lessonItem.className = "lesson-item";

        const nameSpan = document.createElement("span");
        nameSpan.className = "lesson-name";
        nameSpan.textContent = leaf.name;

        const rightContainer = document.createElement("div");
        rightContainer.className = "lesson-right";

        // Create styled text badge
        const badgeSpan = document.createElement("span");
        const badgeInfo = getLeafBadgeInfo(leaf.leaf_type);
        badgeSpan.className = `badge ${badgeInfo.className}`;
        badgeSpan.textContent = badgeInfo.text;
        rightContainer.appendChild(badgeSpan);

        // Date text
        if (leaf.start_time) {
          const dateSpan = document.createElement("span");
          dateSpan.className = "lesson-date";
          dateSpan.textContent = new Date(leaf.start_time).toLocaleDateString("zh-CN");
          rightContainer.appendChild(dateSpan);
        }

        // If PPT slide, add download button
        if (leaf.leaf_type === 8 && leaf.lessonIndex !== undefined) {
          const dlBtn = document.createElement("button");
          dlBtn.className = "btn btn-sm btn-download";
          dlBtn.textContent = "下载课件";
          dlBtn.onclick = (e) => {
            e.stopPropagation();
            triggerLessonDownload(classroomId, leaf.id, currentSelectedCourseName, leaf.lessonIndex, leaf.name, 8);
          };
          rightContainer.appendChild(dlBtn);
        } else if (leaf.leaf_type === 5 && leaf.lessonIndex !== undefined) {
          const dlBtn = document.createElement("button");
          dlBtn.className = "btn btn-sm btn-download";
          dlBtn.textContent = "下载考试";
          dlBtn.onclick = (e) => {
            e.stopPropagation();
            triggerLessonDownload(classroomId, leaf.id, currentSelectedCourseName, leaf.lessonIndex, leaf.name, 5);
          };
          rightContainer.appendChild(dlBtn);
        } else if (leaf.leaf_type === 9 && leaf.lessonIndex !== undefined) {
          const dlBtn = document.createElement("button");
          dlBtn.className = "btn btn-sm btn-download";
          dlBtn.textContent = "下载作业";
          dlBtn.onclick = (e) => {
            e.stopPropagation();
            triggerLessonDownload(classroomId, leaf.id, currentSelectedCourseName, leaf.lessonIndex, leaf.name, 9);
          };
          rightContainer.appendChild(dlBtn);
        }

        lessonItem.appendChild(nameSpan);
        lessonItem.appendChild(rightContainer);
        lessonsDiv.appendChild(lessonItem);
      });

      chapDiv.appendChild(lessonsDiv);
      chaptersList.appendChild(chapDiv);
    });
  } catch (err) {
    console.error("[App] Error loading chapters:", err);
    chaptersList.innerHTML = '<div class="placeholder-text" style="color: var(--error);">加载大纲数据失败</div>';
  }
}

// Check Current Session Status
async function checkSession() {
  console.log("[App] checkSession invoked. Fetching configuration...");
  try {
    const res = await fetch("/api/config");
    console.log("[App] /api/config response status:", res.status);
    if (res.ok) {
      const config = await res.json();
      console.log("[App] Config received:", config);
      currentOfflineMode = config.offlineMode;
      offlineSwitch.checked = currentOfflineMode;
      offlineBanner.classList.toggle("hidden", !currentOfflineMode);

      // Populate settings fields
      document.getElementById("setting-download-dir").value = config.downloadDir || "downloads";
      document.getElementById("setting-concurrency").value = config.concurrency || 5;
      document.getElementById("setting-show-archived").checked = !!config.showArchived;
      const pdfEl = document.getElementById("setting-auto-convert-pdf");
      if (pdfEl) pdfEl.checked = !!config.autoConvertPdf;
      const pptEl = document.getElementById("setting-auto-convert-ppt");
      if (pptEl) pptEl.checked = !!config.autoConvertPpt;
      const forceEl = document.getElementById("setting-force-redownload");
      if (forceEl) forceEl.checked = !!config.forceRedownload;

      // Populate Yuketang site settings
      const siteUrl = config.yuketangUrl || "https://changjiang.yuketang.cn";
      currentSiteUrl = siteUrl;
      document.getElementById("setting-yuketang-url").value = siteUrl;
      document.getElementById("setting-ws-url").value = config.yuketangWsUrl || "wss://changjiang.yuketang.cn/wsapp/";
      document.getElementById("setting-exam-url").value = config.examUrl || "https://changjiang-exam.yuketang.cn";
      const sitePresets = {
        "https://changjiang.yuketang.cn": "changjiang",
        "https://www.yuketang.cn": "main",
        "https://huanghe.yuketang.cn": "huanghe",
        "https://hetang.yuketang.cn": "hetang"
      };
      const presetKey = sitePresets[siteUrl] || "custom";
      document.getElementById("setting-site-preset").value = presetKey;
      document.getElementById("login-site-preset").value = presetKey;
      const siteLabel = getSiteLabel(siteUrl);
      document.getElementById("current-site-label").textContent = siteLabel;
      document.getElementById("dashboard-site-label").textContent = `当前站点：${siteLabel}`;

      // Populate xuetangx cookies if stored
      const storedCookies = [];
      const c = config.cookies || {};
      if (c.x_access_token) storedCookies.push(`x_access_token=${c.x_access_token}`);
      if (c._abfpc) storedCookies.push(`_abfpc=${c._abfpc}`);
      if (c.cna) storedCookies.push(`cna=${c.cna}`);
      if (c.sensorsdata2015jssdkcross) storedCookies.push(`sensorsdata2015jssdkcross=${c.sensorsdata2015jssdkcross}`);
      if (c.xt_lang) storedCookies.push(`xt_lang=${c.xt_lang}`);
      document.getElementById("setting-xuetangx-cookie").value = storedCookies.join("; ");

      if (currentOfflineMode) {
        console.log("[App] Operating in offline mode. Showing mock course dashboard.");
        loginSection.classList.add("hidden");
        successSection.classList.add("hidden");
        dashboardSection.classList.remove("hidden");
        loadCourses();
      } else {
        if (config.authenticated) {
          console.log("[App] Session detected in online mode.");
          loginSection.classList.add("hidden");
          successSection.classList.remove("hidden");
          dashboardSection.classList.remove("hidden");
          loadCourses();
        } else {
          console.log("[App] No session in online mode. Loading WeChat WS QR scanner.");
          loginSection.classList.remove("hidden");
          successSection.classList.add("hidden");
          dashboardSection.classList.add("hidden");
          connectAuthWebSocket();
        }
      }
    } else {
      console.error("[App] Failed to fetch /api/config. Status:", res.status);
    }
  } catch (err) {
    console.error("[App] Error loading application config:", err);
    connectAuthWebSocket();
  }
}

// Offline Switch Change Handler
offlineSwitch.addEventListener("change", async (e) => {
  const checked = e.target.checked;
  console.log(`[App] Offline mode toggled to: ${checked}`);
  try {
    const res = await fetch("/api/config/offline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offlineMode: checked })
    });
    if (res.ok) {
      checkSession();
    }
  } catch (err) {
    console.error("[App] Failed to update offline mode configuration on server:", err);
    offlineSwitch.checked = !checked; // revert
  }
});

// Mask click (Refresh QR)
qrMask.addEventListener("click", () => {
  connectAuthWebSocket();
});

// Re-login button
btnRelogin.addEventListener("click", () => {
  successSection.classList.add("hidden");
  dashboardSection.classList.add("hidden");
  loginSection.classList.remove("hidden");
  connectAuthWebSocket();
});

// Dashboard Tabs Switch Handler
const tabConsole = document.getElementById("tab-console");
const tabSettings = document.getElementById("tab-settings");
const consoleTabContent = document.getElementById("console-tab-content");
const settingsTabContent = document.getElementById("settings-tab-content");

tabConsole.addEventListener("click", () => {
  tabConsole.classList.add("active");
  tabSettings.classList.remove("active");
  consoleTabContent.classList.remove("hidden");
  settingsTabContent.classList.add("hidden");
});

tabSettings.addEventListener("click", () => {
  tabSettings.classList.add("active");
  tabConsole.classList.remove("active");
  settingsTabContent.classList.remove("hidden");
  consoleTabContent.classList.add("hidden");
});

// Site preset handler
document.getElementById("setting-site-preset").addEventListener("change", (e) => {
  const preset = sitePresetMap[e.target.value];
  if (!preset) return;
  document.getElementById("setting-yuketang-url").value = preset.yuketangUrl;
  document.getElementById("setting-ws-url").value = preset.yuketangWsUrl;
  document.getElementById("setting-exam-url").value = preset.examUrl;
});

// Save settings button handler
const btnSaveSettings = document.getElementById("btn-save-settings");
btnSaveSettings.addEventListener("click", async () => {
  const downloadDir = document.getElementById("setting-download-dir").value.trim();
  const concurrency = parseInt(document.getElementById("setting-concurrency").value) || 5;
  const showArchived = document.getElementById("setting-show-archived").checked;
  const autoConvertPdfEl = document.getElementById("setting-auto-convert-pdf");
  const autoConvertPdf = autoConvertPdfEl ? autoConvertPdfEl.checked : false;
  const autoConvertPptEl = document.getElementById("setting-auto-convert-ppt");
  const autoConvertPpt = autoConvertPptEl ? autoConvertPptEl.checked : false;
  const forceRedownloadEl = document.getElementById("setting-force-redownload");
  const forceRedownload = forceRedownloadEl ? forceRedownloadEl.checked : false;

  const xuetangxCookieRaw = document.getElementById("setting-xuetangx-cookie").value.trim();
  const xuetangxCookies = {
    x_access_token: "",
    _abfpc: "",
    cna: "",
    sensorsdata2015jssdkcross: "",
    xt_lang: ""
  };
  if (xuetangxCookieRaw) {
    const parts = xuetangxCookieRaw.split(";");
    for (const part of parts) {
      const eqIdx = part.indexOf("=");
      if (eqIdx > 0) {
        const key = part.substring(0, eqIdx).trim();
        const val = part.substring(eqIdx + 1).trim();
        if (["x_access_token", "_abfpc", "cna", "sensorsdata2015jssdkcross", "xt_lang"].includes(key)) {
          xuetangxCookies[key] = val;
        }
      }
    }
  }

  const newSiteUrl = document.getElementById("setting-yuketang-url").value.trim();
  if (newSiteUrl && newSiteUrl !== currentSiteUrl) {
    // Switching site invalidates the old session; force a fresh QR login.
    xuetangxCookies.sessionid = "";
    xuetangxCookies.csrftoken = "";
  }

  try {
    btnSaveSettings.textContent = "正在保存...";
    btnSaveSettings.disabled = true;
    
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        downloadDir,
        concurrency,
        showArchived,
        autoConvertPdf,
        autoConvertPpt,
        forceRedownload,
        yuketangUrl: document.getElementById("setting-yuketang-url").value.trim(),
        yuketangWsUrl: document.getElementById("setting-ws-url").value.trim(),
        examUrl: document.getElementById("setting-exam-url").value.trim(),
        cookies: xuetangxCookies
      })
    });
    if (res.ok) {
      console.log("[App] Settings saved successfully");
      // Reload courses list
      await loadCourses();
      alert("配置参数已成功保存！");
    } else {
      alert("保存设置失败，请稍后重试。");
    }
  } catch (err) {
    console.error("[App] Error saving settings:", err);
    alert("保存设置时发生网络错误。");
  } finally {
    btnSaveSettings.textContent = "保存自定义设置";
    btnSaveSettings.disabled = false;
  }
});

// Modal and Download logic
const progressModal = document.getElementById("progress-modal");
const modalTitle = document.getElementById("modal-title");
const modalProgressBar = document.getElementById("modal-progress-bar");
const modalPercent = document.getElementById("modal-percent");
const modalSpeed = document.getElementById("modal-speed");
const modalStatusText = document.getElementById("modal-status-text");
const btnCloseModal = document.getElementById("btn-close-modal");

let activeDownloadLessonId = null;
let activeBatchId = null;

// Initialize WebSocket progress subscriber connection
let downloadSocket = null;
function connectDownloadWebSocket() {
  if (downloadSocket && downloadSocket.readyState === WebSocket.OPEN) {
    return;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}/api/download/ws`;
  console.log(`[App] Connecting download WebSocket to ${wsUrl}`);
  
  downloadSocket = new WebSocket(wsUrl);
  downloadSocket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "download_progress" && data.lessonId === activeDownloadLessonId) {
        updateProgressUI(data);
      } else if (data.type === "download_progress" && activeBatchId && data.lessonId === activeBatchId) {
        updateProgressUI(data, true);
      }
    } catch (err) {
      console.error("[App] Error parsing download WS message:", err);
    }
  };
  
  downloadSocket.onclose = () => {
    console.log("[App] Download WebSocket closed. Reconnecting in 3s...");
    setTimeout(connectDownloadWebSocket, 3000);
  };
}

function renderModalDetail(detail) {
  const box = document.getElementById("modal-detail");
  if (!box) return;
  if (!detail || (detail.downloaded === undefined && detail.skipped === undefined && detail.failed === undefined && !detail.warnings?.length)) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const doneEl = document.getElementById("detail-done");
  const skippedEl = document.getElementById("detail-skipped");
  const failedEl = document.getElementById("detail-failed");
  const warningsEl = document.getElementById("detail-warnings");
  if (doneEl) doneEl.textContent = detail.total !== undefined ? `${detail.downloaded ?? 0} / ${detail.total}` : String(detail.downloaded ?? 0);
  if (skippedEl) skippedEl.textContent = String(detail.skipped ?? 0);
  if (failedEl) failedEl.textContent = String(detail.failed ?? 0);
  if (warningsEl) {
    warningsEl.innerHTML = "";
    for (const w of detail.warnings || []) {
      const li = document.createElement("li");
      li.textContent = w;
      warningsEl.appendChild(li);
    }
  }
}

function updateProgressUI(data, isBatch = false) {
  modalProgressBar.style.width = `${data.percent}%`;
  modalPercent.textContent = `${data.percent}%`;
  modalSpeed.textContent = data.speed;
  renderModalDetail(data.detail);

  switch (data.status) {
    case "pending":
      modalStatusText.textContent = isBatch
        ? `已提交 ${data.detail?.total ?? 0} 项任务，正在逐项下载...`
        : "正在连接雨课堂 API 准备幻灯片树...";
      break;
    case "downloading":
      modalStatusText.textContent = isBatch
        ? `批量下载中：已完成 ${data.detail?.downloaded ?? "?"}/${data.detail?.total ?? "?"} 项，失败 ${data.detail?.failed ?? 0} 项`
        : "正在多线程并发下载幻灯片及提取测试题...";
      break;
    case "completed":
      modalStatusText.textContent = isBatch
        ? `✓ 整门课下载完成：${data.detail?.downloaded ?? "?"}/${data.detail?.total ?? "?"} 项，文件已保存在指定目录。`
        : "✓ 课件及题库下载提取成功！文件已保存在指定的下载目录。";
      modalProgressBar.style.width = "100%";
      modalPercent.textContent = "100%";
      modalSpeed.textContent = "0 KB/s";
      btnCloseModal.classList.remove("hidden");
      break;
    case "partial": {
      const d = data.detail || {};
      const parts = isBatch
        ? [`⚠️ 整门课部分成功：${d.downloaded ?? "?"}/${d.total ?? "?"} 项完成`]
        : [`⚠️ 部分下载成功：${d.downloaded ?? "?"}/${d.total ?? "?"} 项完成`];
      if (d.skipped) parts.push(`${d.skipped} 项已存在跳过`);
      if (d.failed) parts.push(`${d.failed} 项失败`);
      if (d.warnings?.length) parts.push(d.warnings.join("；"));
      modalStatusText.textContent = parts.join("。") + "。文件已保存在指定目录。";
      modalProgressBar.style.width = "100%";
      modalPercent.textContent = "100%";
      btnCloseModal.classList.remove("hidden");
      break;
    }
    case "failed": {
      const reasons = data.detail?.warnings?.length ? data.detail.warnings.join("；") : "请检查网络连接或 cookie 是否过期";
      modalStatusText.textContent = `❌ 下载失败：${reasons}`;
      modalProgressBar.style.width = "0%";
      modalPercent.textContent = "0%";
      btnCloseModal.classList.remove("hidden");
      break;
    }
  }
}

async function triggerLessonDownload(classroomId, lessonId, courseName, lessonIndex, lessonTitle, leafType = 8) {
  activeDownloadLessonId = lessonId;
  
  // Setup modal starting UI state
  modalTitle.textContent = `正在下载：${lessonTitle}`;
  modalProgressBar.style.width = "0%";
  modalPercent.textContent = "0%";
  modalSpeed.textContent = "0 KB/s";
  modalStatusText.textContent = "正在提交下载任务到队列...";
  renderModalDetail(null);
  btnCloseModal.classList.add("hidden");
  progressModal.classList.remove("hidden");

  // Ensure WebSocket is active
  connectDownloadWebSocket();

  // POST trigger request
  try {
    const res = await fetch("/api/download/lesson", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classroomId,
        lessonId,
        courseName,
        lessonIndex,
        lessonTitle,
        leafType
      })
    });
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}`);
    }
  } catch (err) {
    console.error("[App] Trigger download error:", err);
    updateProgressUI({
      lessonId,
      percent: 0,
      speed: "0 KB/s",
      status: "failed"
    });
  }
}

async function triggerBatchDownload(classroomId, courseName, lessons) {
  if (!lessons || lessons.length === 0) {
    alert("本课程没有可下载的课件、考试或作业。");
    return;
  }
  activeBatchId = `pending_${Date.now()}`;
  activeDownloadLessonId = null;
  modalTitle.textContent = `正在批量下载：${courseName}（${lessons.length} 项）`;
  modalProgressBar.style.width = "0%";
  modalPercent.textContent = "0%";
  modalSpeed.textContent = "0 KB/s";
  modalStatusText.textContent = "正在提交整门课下载任务...";
  renderModalDetail(null);
  btnCloseModal.classList.add("hidden");
  progressModal.classList.remove("hidden");

  connectDownloadWebSocket();

  try {
    const res = await fetch("/api/download/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classroomId, courseName, lessons })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.message || `HTTP ${res.status}`);
    }
    activeBatchId = data.batchId;
  } catch (err) {
    console.error("[App] Trigger batch download error:", err);
    updateProgressUI({
      lessonId: activeBatchId,
      percent: 0,
      speed: "0 KB/s",
      status: "failed",
      detail: { warnings: [err.message || String(err)] }
    }, true);
  }
}

btnCloseModal.addEventListener("click", () => {
  progressModal.classList.add("hidden");
  activeDownloadLessonId = null;
  activeBatchId = null;
});

// ---------- Folder picker ----------
const folderModal = document.getElementById("folder-modal");
const folderPathEl = document.getElementById("folder-path");
const folderListEl = document.getElementById("folder-list");
const folderShortcutsEl = document.getElementById("folder-shortcuts");
let folderCurrentPath = "";

async function loadFolderList(path) {
  folderPathEl.textContent = "正在读取...";
  try {
    const res = await fetch(`/api/fs/list?path=${encodeURIComponent(path || "")}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    folderCurrentPath = data.current;
    folderPathEl.textContent = data.current;
    folderListEl.innerHTML = "";
    if (data.error) {
      const div = document.createElement("div");
      div.style.cssText = "padding:0.75rem;color:#e57373;font-size:0.85rem;";
      div.textContent = `无法读取该目录：${data.error}`;
      folderListEl.appendChild(div);
      return;
    }
    if (!data.entries || data.entries.length === 0) {
      const div = document.createElement("div");
      div.style.cssText = "padding:0.75rem;color:var(--text-sub);font-size:0.85rem;";
      div.textContent = "（此文件夹下没有子文件夹，可直接选当前文件夹）";
      folderListEl.appendChild(div);
      return;
    }
    data.entries.forEach((entry) => {
      const row = document.createElement("div");
      row.style.cssText = "padding:0.4rem 0.6rem;cursor:pointer;border-radius:6px;font-size:0.85rem;display:flex;align-items:center;gap:0.5rem;";
      row.textContent = `📁 ${entry.name}`;
      row.title = entry.path;
      row.onmouseenter = () => (row.style.background = "rgba(255,255,255,0.06)");
      row.onmouseleave = () => (row.style.background = "transparent");
      row.onclick = () => loadFolderList(entry.path);
      row.ondblclick = () => {
        folderModal.classList.add("hidden");
        applyDownloadDir(entry.path);
      };
      folderListEl.appendChild(row);
    });
  } catch (err) {
    folderPathEl.textContent = `读取失败：${err.message}`;
  }
}

// Persist a chosen folder to the backend immediately so the very next download
// uses it — no separate "save settings" click required.
async function applyDownloadDir(path) {
  const input = document.getElementById("setting-download-dir");
  const status = document.getElementById("download-dir-status");
  input.value = path;
  if (status) status.textContent = `正在保存下载目录：${path} ...`;
  try {
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ downloadDir: path })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (status) {
      status.textContent = `✓ 已保存，课件将下载到：${path}`;
      status.style.color = "var(--primary)";
    }
  } catch (err) {
    if (status) {
      status.textContent = `✗ 保存失败（${err.message || err}），请点下方「保存自定义设置」重试`;
      status.style.color = "var(--error)";
    }
  }
}

async function openFolderPicker() {
  folderModal.classList.remove("hidden");
  folderShortcutsEl.innerHTML = "";
  try {
    const res = await fetch("/api/fs/roots");
    const data = await res.json();
    (data.roots || []).forEach((root) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-outline";
      btn.style.cssText = "font-size:0.75rem;padding:0.3rem 0.6rem;";
      btn.textContent = root.name;
      btn.onclick = () => loadFolderList(root.path);
      folderShortcutsEl.appendChild(btn);
    });
  } catch (err) {
    console.warn("[App] Failed to load folder picker shortcuts:", err);
  }
  const current = document.getElementById("setting-download-dir").value.trim();
  await loadFolderList(current || "");
}

document.getElementById("btn-pick-folder").addEventListener("click", openFolderPicker);
document.getElementById("btn-folder-up").addEventListener("click", async () => {
  const res = await fetch(`/api/fs/list?path=${encodeURIComponent(folderCurrentPath)}`);
  const data = await res.json();
  if (data.parent) await loadFolderList(data.parent);
});
document.getElementById("btn-folder-here").addEventListener("click", () => {
  folderModal.classList.add("hidden");
  applyDownloadDir(folderCurrentPath);
});
document.getElementById("btn-folder-cancel").addEventListener("click", () => {
  folderModal.classList.add("hidden");
});

// ---------- Course search ----------
const courseSearchInput = document.getElementById("course-search");
courseSearchInput.addEventListener("input", applyCourseSearch);
document.getElementById("course-search-clear").addEventListener("click", () => {
  courseSearchInput.value = "";
  applyCourseSearch();
  courseSearchInput.focus();
});

// ---------- OS-native folder dialog ----------
document.getElementById("btn-native-pick").addEventListener("click", async () => {
  const btn = document.getElementById("btn-native-pick");
  const original = btn.textContent;
  btn.textContent = "请选择...";
  btn.disabled = true;
  try {
    const res = await fetch("/api/fs/native-pick");
    const data = await res.json();
    if (data.ok && data.path) {
      await applyDownloadDir(data.path);
      btn.textContent = "✓ 已选择";
    } else if (data.cancelled) {
      btn.textContent = "已取消";
    } else {
      btn.textContent = "选择失败";
      alert(`无法打开系统文件夹窗口：${data.error || "未知原因"}\n可改用「浏览」逐级选择。`);
    }
  } catch (err) {
    btn.textContent = "选择失败";
    alert(`调用系统文件夹窗口失败：${err.message || err}\n可改用「浏览」逐级选择。`);
  } finally {
    btn.disabled = false;
    setTimeout(() => (btn.textContent = original), 1800);
  }
});

// Start application
initTheme();
checkSession();
connectDownloadWebSocket();
