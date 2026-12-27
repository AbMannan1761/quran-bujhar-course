// ============================================================
// কুরআন বুঝার কোর্স — এডটেক প্ল্যাটফর্ম অ্যাপ লজিক (LMS)
// ============================================================

(function () {
  const THEME_KEY = "azan_qiraat_theme_v1";
  const SURER_PROGRESS_KEY = "azan_qiraat_practiced_v1";
  const NOTES_KEY = "quran_course_notes_v1";
  const STREAK_KEY = "quran_course_streak_v1";
  const TOTAL_ACTIVE_VIDEOS = 17;

  let currentView = "dashboard";
  let moduleFilter = "all";
  let searchQuery = "";
  let expandedModules = new Set(["surer-course"]);

  function toBnNum(n) {
    const bn = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
    return String(n).replace(/\d/g, (d) => bn[d]);
  }

  // ---- Theme ----
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.getElementById("themeIcon").textContent = theme === "dark" ? "☀️" : "🌙";
    document.getElementById("themeLabel").textContent = theme === "dark" ? "লাইট মোড" : "ডার্ক মোড";
  }

  applyTheme(localStorage.getItem(THEME_KEY) || "light");
  document.getElementById("themeToggle").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = cur === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  });

  // ---- Mobile Sidebar ----
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("sidebarBackdrop");

  function openSidebar() {
    sidebar.classList.add("open");
    backdrop.classList.remove("hidden");
  }
  function closeSidebar() {
    sidebar.classList.remove("open");
    backdrop.classList.add("hidden");
  }

  document.getElementById("openSidebarBtn").addEventListener("click", openSidebar);
  document.getElementById("closeSidebarBtn").addEventListener("click", closeSidebar);
  backdrop.addEventListener("click", closeSidebar);

  // ---- Streak Tracker ----
  function updateStreak() {
    const today = new Date().toISOString().slice(0, 10);
    let data = { count: 1, lastDate: today };
    try {
      const saved = JSON.parse(localStorage.getItem(STREAK_KEY) || "null");
      if (saved && saved.lastDate) {
        if (saved.lastDate === today) {
          data = saved;
        } else {
          const prev = new Date(saved.lastDate);
          const diffDays = Math.round((new Date(today) - prev) / (1000 * 60 * 60 * 24));
          data = { count: diffDays === 1 ? saved.count + 1 : 1, lastDate: today };
        }
      }
    } catch (_) {}
    localStorage.setItem(STREAK_KEY, JSON.stringify(data));
    document.getElementById("streakText").textContent = `${toBnNum(data.count)} দিন`;
  }

  // ---- Progress Sync (from surer-course) ----
  function syncProgress() {
    let doneCount = 0;
    try {
      const arr = JSON.parse(localStorage.getItem(SURER_PROGRESS_KEY) || "[]");
      doneCount = Array.isArray(arr) ? arr.length : 0;
    } catch (_) {}

    const pct = Math.min(100, Math.round((doneCount / TOTAL_ACTIVE_VIDEOS) * 100));
    document.getElementById("sidebarPercent").textContent = `${toBnNum(pct)}%`;
    document.getElementById("sidebarProgressFill").style.width = `${pct}%`;
    document.getElementById("dashProgressFill").style.width = `${pct}%`;
    document.getElementById("kpiCompleted").textContent = `${toBnNum(doneCount)}/${toBnNum(TOTAL_ACTIVE_VIDEOS)}`;
    document.getElementById("dashProgressLabel").textContent = `${toBnNum(doneCount)}/${toBnNum(TOTAL_ACTIVE_VIDEOS)} লেসন সম্পন্ন (${toBnNum(pct)}%)`;
  }

  // ---- View Switching ----
  function switchView(viewName) {
    currentView = viewName;
    document.querySelectorAll(".lms-view").forEach((v) => {
      v.classList.toggle("active", v.id === `view-${viewName}`);
    });
    document.querySelectorAll(".side-nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    closeSidebar();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  document.querySelectorAll(".side-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.goto));
  });

  // ---- Global Search ----
  document.getElementById("globalSearch").addEventListener("input", (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    if (searchQuery && currentView !== "modules") {
      switchView("modules");
    }
    renderModulesAccordion();
  });

  // ---- Render Daily Routine ----
  function renderDailyRoutine() {
    const list = document.getElementById("dailyRoutineList");
    list.innerHTML = LMS_DATA.dailyRoutine
      .map(
        (r) => `
        <li>
          <span class="routine-time">${r.time}</span>
          <span>${r.task}</span>
        </li>
      `
      )
      .join("");
  }

  // ---- Render Dashboard Compact Modules ----
  function renderDashboardModules() {
    const grid = document.getElementById("dashboardModulesGrid");
    grid.innerHTML = LMS_DATA.modules
      .map((m) => {
        const isActive = m.status === "active";
        return `
          <article class="compact-module-card" style="--card-accent: ${m.accent}">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span style="font-size:1.35rem;">${m.icon}</span>
                <span class="badge ${isActive ? "badge-emerald" : "badge-muted"}">${isActive ? "চালু আছে" : "শীঘ্রই আসছে"}</span>
              </div>
              <h3>${m.title}</h3>
              <p>${m.subtitle}</p>
            </div>
            ${
              isActive
                ? `<a href="${m.href}" class="btn btn-emerald btn-sm full-width">প্রবেশ করুন →</a>`
                : `<button class="btn btn-soft btn-sm full-width" data-open-module="${m.id}">সিলেবাস দেখুন</button>`
            }
          </article>
        `;
      })
      .join("");
  }

  // ---- Render Full Modules Accordion ----
  function renderModulesAccordion() {
    const container = document.getElementById("modulesAccordionList");
    const filtered = LMS_DATA.modules.filter((m) => {
      if (moduleFilter !== "all" && m.status !== moduleFilter) return false;
      if (!searchQuery) return true;
      const haystack = `${m.title} ${m.subtitle} ${m.description} ${m.lessons.map((l) => l.title).join(" ")}`.toLowerCase();
      return haystack.includes(searchQuery);
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="panel-card empty-state">কোনো মডিউল বা পাঠ খুঁজে পাওয়া যায়নি। অন্য শব্দ দিয়ে চেষ্টা করুন।</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((m) => {
        const isActive = m.status === "active";
        const isOpen = expandedModules.has(m.id) || Boolean(searchQuery);
        const lessonsHtml = m.lessons
          .map(
            (l) => `
            <li class="syllabus-item">
              <div>
                <strong>${l.status === "active" ? "▶ " : "🔒 "}${l.title}</strong>
                <div style="font-size:0.78rem;color:var(--text-muted);">${l.meta}</div>
              </div>
              ${
                l.href
                  ? `<a href="${l.href}">খুলুন →</a>`
                  : `<span class="badge badge-muted">প্রস্তুতি চলছে</span>`
              }
            </li>
          `
          )
          .join("");

        return `
          <article class="module-panel" style="--card-accent: ${m.accent}">
            <div class="module-panel-head" data-toggle-module="${m.id}">
              <div class="mp-left">
                <div class="mp-icon">${m.icon}</div>
                <div>
                  <span class="badge ${isActive ? "badge-emerald" : "badge-muted"}">${m.code} • ${isActive ? "চালু আছে" : "শীঘ্রই আসছে"}</span>
                  <h3>${m.title}</h3>
                  <p>${m.subtitle} • ${m.durationText}</p>
                </div>
              </div>
              <div class="mp-right">
                ${isActive ? `<a href="${m.href}" class="btn btn-emerald btn-sm" onclick="event.stopPropagation()">স্টুডিও খুলুন →</a>` : ""}
                <span style="font-size:0.9rem;color:var(--text-muted);">${isOpen ? "▲" : "▼"}</span>
              </div>
            </div>
            <div class="module-panel-body ${isOpen ? "" : "hidden"}">
              <p class="module-desc-text">${m.description}</p>
              <ul class="syllabus-list">${lessonsHtml}</ul>
            </div>
          </article>
        `;
      })
      .join("");
  }

  document.getElementById("moduleFilters").addEventListener("click", (e) => {
    const pill = e.target.closest(".filter-pill");
    if (!pill) return;
    moduleFilter = pill.dataset.filter;
    document.querySelectorAll("#moduleFilters .filter-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    renderModulesAccordion();
  });

  // ---- Render Roadmap ----
  function renderRoadmap() {
    const container = document.getElementById("roadmapTimeline");
    container.innerHTML = LMS_DATA.roadmap
      .map(
        (r) => `
        <article class="roadmap-card ${r.status === "upcoming" ? "upcoming" : ""}">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span class="badge ${r.status === "active" ? "badge-emerald" : "badge-gold"}">${r.step}</span>
              <span style="font-size:0.78rem;color:var(--text-muted);font-weight:600;">${r.duration}</span>
            </div>
            <h3>${r.title}</h3>
            <p>${r.desc}</p>
          </div>
          ${
            r.href
              ? `<a href="${r.href}" class="btn btn-emerald btn-sm full-width">${r.actionText}</a>`
              : `<span class="badge badge-muted" style="text-align:center;padding:8px;">${r.actionText}</span>`
          }
        </article>
      `
      )
      .join("");
  }

  // ---- Personal Study Notebook ----
  function loadNotes() {
    try {
      return JSON.parse(localStorage.getItem(NOTES_KEY) || "[]");
    } catch (_) {
      return [];
    }
  }

  function saveNotes(notes) {
    localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
  }

  function renderNotes() {
    const notes = loadNotes();
    const list = document.getElementById("notesList");
    document.getElementById("noteCountPill").textContent = toBnNum(notes.length);
    document.getElementById("kpiNotes").textContent = `${toBnNum(notes.length)}টি`;
    document.getElementById("savedNotesBadge").textContent = `${toBnNum(notes.length)}টি নোট`;

    if (notes.length === 0) {
      list.innerHTML = `<div class="empty-state">এখনো কোনো নোট লেখা হয়নি। বাম পাশ থেকে আপনার প্রথম ক্লাস নোট সংরক্ষণ করুন!</div>`;
      return;
    }

    list.innerHTML = notes
      .map(
        (n) => `
        <article class="note-item">
          <div class="note-item-head">
            <span class="badge badge-emerald">${n.module}</span>
            <button class="delete-note-btn" data-delete-note="${n.id}" type="button">মুছুন ✕</button>
          </div>
          <h4>${n.title}</h4>
          <p>${n.body}</p>
        </article>
      `
      )
      .join("");
  }

  document.getElementById("noteForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const module = document.getElementById("noteModule").value;
    const title = document.getElementById("noteTitle").value.trim();
    const body = document.getElementById("noteBody").value.trim();
    if (!title || !body) return;

    const notes = loadNotes();
    notes.unshift({ id: Date.now().toString(), module, title, body });
    saveNotes(notes);
    document.getElementById("noteTitle").value = "";
    document.getElementById("noteBody").value = "";
    renderNotes();
  });

  // ---- Render Resources ----
  function renderResources() {
    document.getElementById("maqamatChartBody").innerHTML = LMS_DATA.resources.maqamatChart
      .map(
        (m) => `
        <tr>
          <td><strong>${m.bn}</strong></td>
          <td class="ar-cell" lang="ar" dir="rtl">${m.ar}</td>
          <td>${m.mood}</td>
          <td>${m.usage}</td>
        </tr>
      `
      )
      .join("");

    document.getElementById("tajweedGrid").innerHTML = LMS_DATA.resources.tajweedBasics
      .map(
        (t) => `
        <div class="tajweed-item">
          <h4>${t.title}</h4>
          <p>${t.desc}</p>
        </div>
      `
      )
      .join("");
  }

  // ---- Delegated Click Handlers ----
  document.addEventListener("click", (e) => {
    const toggleMod = e.target.closest("[data-toggle-module]");
    if (toggleMod) {
      const id = toggleMod.dataset.toggleModule;
      if (expandedModules.has(id)) expandedModules.delete(id);
      else expandedModules.add(id);
      renderModulesAccordion();
      return;
    }

    const openMod = e.target.closest("[data-open-module]");
    if (openMod) {
      expandedModules.add(openMod.dataset.openModule);
      switchView("modules");
      renderModulesAccordion();
      return;
    }

    const delNote = e.target.closest("[data-delete-note]");
    if (delNote) {
      const id = delNote.dataset.deleteNote;
      const notes = loadNotes().filter((n) => n.id !== id);
      saveNotes(notes);
      renderNotes();
    }
  });

  // ---- Init ----
  updateStreak();
  syncProgress();
  renderDailyRoutine();
  renderDashboardModules();
  renderModulesAccordion();
  renderRoadmap();
  renderNotes();
  renderResources();
})();
