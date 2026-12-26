// ============================================================
// আজান ও কেরাতের সুর প্র্যাকটিস প্ল্যাটফর্ম — অ্যাপ লজিক
// ============================================================

(function () {
  const STORAGE_KEY = "azan_qiraat_practiced_v1";
  const THEME_KEY = "azan_qiraat_theme_v1";

  // Build flat playlist of all playable videos
  const playlist = [];

  COURSE_DATA.azan.forEach((item) => {
    playlist.push({
      ...item,
      category: "আজান কোর্স",
      section: "azan"
    });
  });

  COURSE_DATA.maqamat.forEach((maqam) => {
    maqam.videos.forEach((vid) => {
      playlist.push({
        ...vid,
        category: maqam.nameBn,
        section: "maqamat",
        maqamId: maqam.id,
        practiceTip: `${maqam.nameBn} (${maqam.nameEn}) — মেজাজ: ${maqam.mood}। ${maqam.description}`
      });
    });
  });

  COURSE_DATA.extraRecitations.forEach((vid) => {
    playlist.push({
      ...vid,
      category: "অতিরিক্ত তিলাওয়াত",
      section: "extra",
      practiceTip: "মনোযোগ দিয়ে সুরের ওঠানামা ও তাজবীদ লক্ষ্য করুন এবং সাথে সাথে অনুশীলন করুন।"
    });
  });

  // State
  let currentId = playlist[0]?.id || null;
  let practicedSet = new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"));
  let currentFilter = "all";
  let loopVideo = false;
  let abPointA = null;
  let abPointB = null;

  // DOM Elements
  const mainVideo = document.getElementById("mainVideo");
  const nowCategory = document.getElementById("nowCategory");
  const nowDuration = document.getElementById("nowDuration");
  const nowTitle = document.getElementById("nowTitle");
  const nowSubtitle = document.getElementById("nowSubtitle");
  const phraseBox = document.getElementById("phraseBox");
  const phraseArabic = document.getElementById("phraseArabic");
  const phraseBangla = document.getElementById("phraseBangla");
  const tipBox = document.getElementById("tipBox");
  const tipText = document.getElementById("tipText");
  const markPracticedBtn = document.getElementById("markPracticedBtn");
  const progressText = document.getElementById("progressText");

  const loopToggle = document.getElementById("loopToggle");
  const abBtn = document.getElementById("abBtn");
  const abClearBtn = document.getElementById("abClearBtn");
  const abStatus = document.getElementById("abStatus");
  const prevBtn = document.getElementById("prevBtn");
  const nextBtn = document.getElementById("nextBtn");

  // Helper: Bengali digits
  function toBnNum(n) {
    const bn = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
    return String(n).replace(/\d/g, (d) => bn[d]);
  }

  function formatSec(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  // Theme
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "light";
    document.documentElement.setAttribute("data-theme", saved);
    document.getElementById("themeIcon").textContent = saved === "dark" ? "☀️" : "🌙";
  }

  document.getElementById("themeToggle").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
    document.getElementById("themeIcon").textContent = next === "dark" ? "☀️" : "🌙";
  });

  // Progress
  function updateProgressUI() {
    progressText.textContent = `${toBnNum(practicedSet.size)}/${toBnNum(playlist.length)} সম্পন্ন`;
    const isDone = practicedSet.has(currentId);
    markPracticedBtn.textContent = isDone
      ? "✓ অনুশীলন সম্পন্ন হয়েছে (বাতিল করতে ক্লিক করুন)"
      : "✓ অনুশীলন সম্পন্ন হিসেবে চিহ্নিত করুন";
    markPracticedBtn.classList.toggle("practiced", isDone);
  }

  function savePracticed() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...practicedSet]));
  }

  markPracticedBtn.addEventListener("click", () => {
    if (!currentId) return;
    if (practicedSet.has(currentId)) {
      practicedSet.delete(currentId);
    } else {
      practicedSet.add(currentId);
    }
    savePracticed();
    updateProgressUI();
    renderAll();
  });

  // Load Video into Practice Studio
  function loadVideo(id, autoPlay = true) {
    const item = playlist.find((p) => p.id === id);
    if (!item) return;

    currentId = item.id;
    clearAB();

    mainVideo.src = item.videoUrl;
    nowCategory.textContent = item.category;
    nowDuration.textContent = item.duration;
    nowTitle.textContent = item.title;
    nowSubtitle.textContent = item.subtitle || "";

    if (item.arabicPhrase) {
      phraseArabic.textContent = item.arabicPhrase;
      phraseBangla.textContent = item.banglaPhrase || "";
      phraseBox.classList.remove("hidden");
    } else {
      phraseBox.classList.add("hidden");
    }

    if (item.practiceTip) {
      tipText.textContent = item.practiceTip;
      tipBox.classList.remove("hidden");
    } else {
      tipBox.classList.add("hidden");
    }

    updateProgressUI();
    renderAll();

    if (autoPlay) {
      mainVideo.play().catch(() => {});
      document.getElementById("practiceStudio").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  // Speed Controls
  document.querySelectorAll(".speed-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const speed = parseFloat(btn.dataset.speed);
      mainVideo.playbackRate = speed;
      document.querySelectorAll(".speed-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
    });
  });

  // Loop Control
  loopToggle.addEventListener("click", () => {
    loopVideo = !loopVideo;
    mainVideo.loop = loopVideo;
    loopToggle.classList.toggle("active", loopVideo);
    loopToggle.textContent = loopVideo ? "🔁 লুপ: চালু" : "🔁 লুপ: বন্ধ";
  });

  // A-B Repeat Control
  function clearAB() {
    abPointA = null;
    abPointB = null;
    abBtn.textContent = "🎯 A-B রিপিট";
    abBtn.classList.remove("active");
    abClearBtn.classList.add("hidden");
    abStatus.classList.add("hidden");
  }

  abBtn.addEventListener("click", () => {
    if (abPointA === null) {
      abPointA = mainVideo.currentTime;
      abBtn.textContent = "🎯 B পয়েন্ট সেট করুন";
      abBtn.classList.add("active");
      abClearBtn.classList.remove("hidden");
      abStatus.textContent = `A পয়েন্ট সেট হয়েছে (${formatSec(abPointA)}) — এখন শেষের পয়েন্ট B সেট করুন।`;
      abStatus.classList.remove("hidden");
    } else if (abPointB === null) {
      if (mainVideo.currentTime <= abPointA + 0.5) {
        abStatus.textContent = "B পয়েন্ট অবশ্যই A পয়েন্টের পরে হতে হবে।";
        return;
      }
      abPointB = mainVideo.currentTime;
      abBtn.textContent = "🎯 A-B চালু আছে";
      abStatus.textContent = `A-B রিপিট চালু: ${formatSec(abPointA)} থেকে ${formatSec(abPointB)} পর্যন্ত বারবার চলবে।`;
      mainVideo.currentTime = abPointA;
    } else {
      clearAB();
    }
  });

  abClearBtn.addEventListener("click", clearAB);

  mainVideo.addEventListener("timeupdate", () => {
    if (abPointA !== null && abPointB !== null && mainVideo.currentTime >= abPointB) {
      mainVideo.currentTime = abPointA;
    }
  });

  // Prev / Next
  prevBtn.addEventListener("click", () => {
    const idx = playlist.findIndex((p) => p.id === currentId);
    if (idx > 0) loadVideo(playlist[idx - 1].id, true);
  });

  nextBtn.addEventListener("click", () => {
    const idx = playlist.findIndex((p) => p.id === currentId);
    if (idx >= 0 && idx < playlist.length - 1) loadVideo(playlist[idx + 1].id, true);
  });

  // Section Switching
  function switchSection(sectionName) {
    document.querySelectorAll(".course-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `section-${sectionName}`);
    });
    document.querySelectorAll(".switch-tab, .nav-tab").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.section === sectionName);
    });
  }

  document.querySelectorAll(".switch-tab, .nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.section));
  });

  document.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.jump;
      switchSection(target);
      document.getElementById(`section-${target}`).scrollIntoView({ behavior: "smooth" });
    });
  });

  // Maqam Filters
  document.querySelectorAll(".filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      currentFilter = pill.dataset.filter;
      document.querySelectorAll(".filter-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      renderMaqamat();
    });
  });

  // Render Azan List
  function renderAzan() {
    const container = document.getElementById("azanList");
    container.innerHTML = COURSE_DATA.azan
      .map((item) => {
        const isPlaying = item.id === currentId;
        const isDone = practicedSet.has(item.id);
        return `
          <div class="lesson-card ${isPlaying ? "playing" : ""}" data-play="${item.id}">
            <div class="lesson-left">
              <div class="play-circle">${isPlaying ? "▶" : "♪"}</div>
              <div>
                <div class="lesson-meta">${item.step} • ${item.instructor}</div>
                <div class="lesson-title">${item.title}</div>
                <div class="lesson-sub">${item.subtitle}</div>
              </div>
            </div>
            <div class="lesson-right">
              <span class="duration-tag">${item.duration}</span>
              ${isDone ? `<span class="done-badge">✓ সম্পন্ন</span>` : ""}
            </div>
          </div>
        `;
      })
      .join("");
  }

  // Render Azan Reference
  function renderAzanRef() {
    const list = document.getElementById("azanRefList");
    list.innerHTML = COURSE_DATA.azanReference
      .map(
        (r) => `
        <li>
          <span class="ref-ar" lang="ar" dir="rtl">${r.ar}</span>
          <span class="ref-bn">${r.bn}</span>
        </li>
      `
      )
      .join("");
  }

  // Render 8 Maqamat
  function renderMaqamat() {
    const grid = document.getElementById("maqamatGrid");
    const filtered = COURSE_DATA.maqamat.filter((m) => {
      if (currentFilter === "available") return m.videos.length > 0;
      if (currentFilter === "upcoming") return m.videos.length === 0;
      return true;
    });

    grid.innerHTML = filtered
      .map((m) => {
        const videosHtml =
          m.videos.length > 0
            ? m.videos
                .map((v) => {
                  const isPlaying = v.id === currentId;
                  const isDone = practicedSet.has(v.id);
                  return `
                    <button class="maqam-video-btn ${isPlaying ? "playing" : ""}" data-play="${v.id}">
                      <div>
                        <span class="mv-title">${isPlaying ? "▶ " : "♪ "}${v.title}</span>
                        <span class="mv-sub">${v.tag} • ${v.duration}${isDone ? " • ✓ সম্পন্ন" : ""}</span>
                      </div>
                      <span>চালান</span>
                    </button>
                  `;
                })
                .join("")
            : `<div class="upcoming-box">🎥 এই মাকামের প্র্যাকটিস ভিডিও শীঘ্রই যুক্ত হবে</div>`;

        return `
          <article class="maqam-card" style="--maqam-color: ${m.color}">
            <div>
              <div class="maqam-head">
                <div>
                  <div class="maqam-num">মাকাম ${m.number}</div>
                  <h3 class="maqam-name">${m.nameBn}</h3>
                  <div class="maqam-en">${m.nameEn}</div>
                </div>
                <div class="maqam-ar" lang="ar" dir="rtl">${m.nameAr}</div>
              </div>
              <span class="maqam-mood">মেজাজ: ${m.mood}</span>
              <p class="maqam-desc">${m.description}</p>
            </div>
            <div class="maqam-videos">${videosHtml}</div>
          </article>
        `;
      })
      .join("");
  }

  // Render Extra Recitations
  function renderExtra() {
    const grid = document.getElementById("extraGrid");
    grid.innerHTML = COURSE_DATA.extraRecitations
      .map((v) => {
        const isPlaying = v.id === currentId;
        const isDone = practicedSet.has(v.id);
        return `
          <article class="extra-card ${isPlaying ? "playing" : ""}" data-play="${v.id}">
            <div class="studio-badges">
              <span class="badge badge-emerald">${v.tag}</span>
              <span class="badge badge-gold">${v.duration}</span>
              ${isDone ? `<span class="badge badge-emerald">✓ সম্পন্ন</span>` : ""}
            </div>
            <h3 class="lesson-title">${v.title}</h3>
            <p class="lesson-sub" style="margin-top:6px;">${v.subtitle}</p>
          </article>
        `;
      })
      .join("");
  }

  function renderAll() {
    renderAzan();
    renderMaqamat();
    renderExtra();
  }

  // Delegate clicks for playable cards/buttons
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-play]");
    if (target) {
      loadVideo(target.dataset.play, true);
    }
  });

  // Initialize
  initTheme();
  renderAzanRef();
  renderAll();
  if (currentId) {
    loadVideo(currentId, false);
  }
})();
