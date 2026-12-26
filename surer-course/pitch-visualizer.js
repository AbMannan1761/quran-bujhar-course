// ============================================================
// লাইভ সুরের স্কেল ও ভাঁজ (ভাঙ্গা) ট্র্যাকার — Web Audio API
// ওস্তাদের তিলাওয়াত (বা শিক্ষার্থীর মাইক) থেকে রিয়েল-টাইম পিচ ও
// সুরের ওঠানামা / ভাঙ্গা (vibrato/ornament) ক্যানভাসে আঁকে।
// ============================================================

(function () {
  const video = document.getElementById("mainVideo");
  const canvas = document.getElementById("pitchCanvas");
  const noteBadge = document.getElementById("pitchNote");
  const zoneBadge = document.getElementById("pitchZone");
  const bhangaBadge = document.getElementById("bhangaBadge");
  const meterFill = document.getElementById("scaleMeterFill");
  const meterDot = document.getElementById("scaleMeterDot");
  const micBtn = document.getElementById("micCompareBtn");
  const freezeBtn = document.getElementById("freezeGraphBtn");
  const statusText = document.getElementById("pitchStatusText");

  if (!video || !canvas) return;

  const ctx = canvas.getContext("2d");

  // Audio nodes
  let audioCtx = null;
  let videoSource = null;
  let videoAnalyser = null;
  let micStream = null;
  let micSource = null;
  let micAnalyser = null;
  let micActive = false;

  // Visualization state
  const MAX_POINTS = 150;
  const videoHistory = new Array(MAX_POINTS).fill(null); // normalized 0..1
  const micHistory = new Array(MAX_POINTS).fill(null);
  const recentMidi = []; // for vibrato / bhanga detection
  let isFrozen = false;
  let rafId = null;

  // Vocal range for Azan & Qira'at (approx G2 ~ 98 Hz to G4 ~ 392 Hz, expandable to C5 ~ 523 Hz)
  const MIN_MIDI = 43; // G2 (98 Hz)
  const MAX_MIDI = 72; // C5 (523 Hz)

  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const SARGAM_BN = ["সা", "কোমল রে", "রে", "কোমল গা", "গা", "মা", "তীব্র মা", "পা", "কোমল ধা", "ধা", "কোমল নি", "নি"];

  function initVideoAudio() {
    if (audioCtx) {
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      return;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    audioCtx = new AudioContextClass();
    videoAnalyser = audioCtx.createAnalyser();
    videoAnalyser.fftSize = 2048;
    videoAnalyser.smoothingTimeConstant = 0.25;

    try {
      videoSource = audioCtx.createMediaElementSource(video);
      videoSource.connect(videoAnalyser);
      videoAnalyser.connect(audioCtx.destination);
    } catch (err) {
      // Fallback if already connected
      console.warn("Audio source setup notice:", err);
    }
  }

  // Autocorrelation pitch detector tuned for human voice (85 Hz - 580 Hz)
  function detectPitch(analyser, sampleRate) {
    if (!analyser) return null;
    const bufferLength = analyser.fftSize;
    const buf = new Float32Array(bufferLength);
    analyser.getFloatTimeDomainData(buf);

    // RMS silence gate
    let rms = 0;
    for (let i = 0; i < bufferLength; i++) {
      rms += buf[i] * buf[i];
    }
    rms = Math.sqrt(rms / bufferLength);
    if (rms < 0.015) return null; // silence / background noise

    const minLag = Math.floor(sampleRate / 580);
    const maxLag = Math.min(Math.floor(sampleRate / 85), Math.floor(bufferLength / 2));

    let bestLag = -1;
    let bestCorr = 0;

    // Normalized autocorrelation
    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0;
      let denA = 0;
      let denB = 0;
      for (let i = 0; i < bufferLength - lag; i += 2) {
        const a = buf[i];
        const b = buf[i + lag];
        num += a * b;
        denA += a * a;
        denB += b * b;
      }
      const denom = Math.sqrt(denA * denB);
      if (denom > 0) {
        const corr = num / denom;
        if (corr > bestCorr) {
          bestCorr = corr;
          bestLag = lag;
        }
      }
    }

    if (bestCorr < 0.72 || bestLag <= 0) return null;

    const freq = sampleRate / bestLag;
    if (freq < 85 || freq > 580) return null;
    return { freq, clarity: bestCorr, rms };
  }

  function freqToMidi(freq) {
    return 69 + 12 * Math.log2(freq / 440);
  }

  function midiToNorm(midi) {
    return Math.max(0.03, Math.min(0.97, (midi - MIN_MIDI) / (MAX_MIDI - MIN_MIDI)));
  }

  function midiToLabel(midi) {
    const rounded = Math.round(midi);
    const idx = ((rounded % 12) + 12) % 12;
    const octave = Math.floor(rounded / 12) - 1;
    return `${NOTE_NAMES[idx]}${octave} (${SARGAM_BN[idx]})`;
  }

  function getZoneLabel(norm) {
    if (norm >= 0.66) return { text: "উঁচু সুর (জওয়াব)", cls: "zone-high" };
    if (norm >= 0.34) return { text: "মাঝারি সুর (মুতাওয়াসসিত)", cls: "zone-mid" };
    return { text: "নিচু সুর (কারার)", cls: "zone-low" };
  }

  // Detect vibrato / "ভাঙ্গা" (rapid pitch modulation or directional changes)
  function detectBhanga(midi) {
    if (midi === null) {
      if (recentMidi.length > 0) recentMidi.shift();
      return false;
    }
    recentMidi.push(midi);
    if (recentMidi.length > 18) recentMidi.shift();
    if (recentMidi.length < 8) return false;

    let directionChanges = 0;
    let prevDiff = 0;
    let minVal = Infinity;
    let maxVal = -Infinity;

    for (let i = 1; i < recentMidi.length; i++) {
      const val = recentMidi[i];
      if (val < minVal) minVal = val;
      if (val > maxVal) maxVal = val;
      const diff = val - recentMidi[i - 1];
      if (Math.abs(diff) > 0.12) {
        if (prevDiff !== 0 && Math.sign(diff) !== Math.sign(prevDiff)) {
          directionChanges++;
        }
        prevDiff = diff;
      }
    }

    const span = maxVal - minVal;
    return directionChanges >= 2 && span >= 0.45 && span <= 6.5;
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(260, Math.floor(rect.width));
    const h = Math.max(150, Math.floor(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w, h };
  }

  function drawGraph() {
    const { w, h } = resizeCanvas();
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";

    // Background
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDark ? "#0d1a16" : "#f7f3eb";
    ctx.fillRect(0, 0, w, h);

    // 3 horizontal scale zones (High / Mid / Low)
    const yHigh = h * 0.33;
    const yMid = h * 0.66;

    ctx.fillStyle = isDark ? "rgba(224, 176, 75, 0.05)" : "rgba(198, 147, 43, 0.06)";
    ctx.fillRect(0, 0, w, yHigh);

    ctx.fillStyle = isDark ? "rgba(31, 138, 109, 0.06)" : "rgba(13, 74, 58, 0.05)";
    ctx.fillRect(0, yHigh, w, yMid - yHigh);

    // Guide lines
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.1)" : "rgba(13,74,58,0.14)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    [yHigh, yMid].forEach((y) => {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Zone text labels inside canvas
    ctx.font = '600 11px "Hind Siliguri", sans-serif';
    ctx.fillStyle = isDark ? "rgba(238,243,240,0.48)" : "rgba(28,36,32,0.48)";
    ctx.fillText("উঁচু সুর (জওয়াব)", 8, 15);
    ctx.fillText("মাঝারি সুর", 8, yHigh + 15);
    ctx.fillText("নিচু সুর (কারার)", 8, yMid + 15);

    // Draw curve helper
    function drawCurve(arr, strokeColor, glowColor, width) {
      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = width;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 6;

      let drawing = false;
      const stepX = w / (MAX_POINTS - 1);

      for (let i = 0; i < arr.length; i++) {
        const val = arr[i];
        if (val === null) {
          if (drawing) {
            ctx.stroke();
            drawing = false;
          }
          continue;
        }
        const x = i * stepX;
        const y = h - val * (h - 14) - 7;
        if (!drawing) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          drawing = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (drawing) ctx.stroke();

      // Draw live glowing head dot on latest valid value
      const lastVal = arr[arr.length - 1];
      if (lastVal !== null) {
        const lx = (arr.length - 1) * stepX;
        const ly = h - lastVal * (h - 14) - 7;
        ctx.beginPath();
        ctx.arc(lx - 2, ly, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
      }
      ctx.restore();
    }

    // Ustad's pitch curve (Emerald)
    drawCurve(
      videoHistory,
      isDark ? "#34d399" : "#0d6e54",
      isDark ? "rgba(52,211,153,0.45)" : "rgba(13,110,84,0.3)",
      2.8
    );

    // Student mic pitch curve (Gold) when active
    if (micActive) {
      drawCurve(
        micHistory,
        isDark ? "#fbbf24" : "#d97706",
        "rgba(217,119,6,0.35)",
        2.4
      );
    }
  }

  function updateLoop() {
    rafId = requestAnimationFrame(updateLoop);

    if (isFrozen) return;

    const isVideoPlaying = !video.paused && !video.ended && audioCtx && videoAnalyser;
    let activeNorm = null;
    let activeMidi = null;

    if (isVideoPlaying) {
      const pitch = detectPitch(videoAnalyser, audioCtx.sampleRate);
      if (pitch) {
        const midi = freqToMidi(pitch.freq);
        const norm = midiToNorm(midi);
        // Smooth jump slightly to remove octave glitches
        const prev = videoHistory[videoHistory.length - 1];
        const smoothed = prev !== null && Math.abs(norm - prev) < 0.28 ? prev * 0.35 + norm * 0.65 : norm;
        videoHistory.push(smoothed);
        activeNorm = smoothed;
        activeMidi = midi;
      } else {
        videoHistory.push(null);
      }
      if (videoHistory.length > MAX_POINTS) videoHistory.shift();
    }

    if (micActive && audioCtx && micAnalyser) {
      const mp = detectPitch(micAnalyser, audioCtx.sampleRate);
      if (mp) {
        const mMidi = freqToMidi(mp.freq);
        const mNorm = midiToNorm(mMidi);
        const prevM = micHistory[micHistory.length - 1];
        const smoothM = prevM !== null && Math.abs(mNorm - prevM) < 0.28 ? prevM * 0.35 + mNorm * 0.65 : mNorm;
        micHistory.push(smoothM);
        if (activeNorm === null) {
          activeNorm = smoothM;
          activeMidi = mMidi;
        }
      } else {
        micHistory.push(null);
      }
      if (micHistory.length > MAX_POINTS) micHistory.shift();
    }

    // Update UI meters & badges
    if (activeNorm !== null && activeMidi !== null) {
      const pct = Math.round(activeNorm * 100);
      meterFill.style.height = `${pct}%`;
      meterDot.style.bottom = `calc(${pct}% - 7px)`;
      meterDot.classList.add("active");

      noteBadge.textContent = midiToLabel(activeMidi);
      const z = getZoneLabel(activeNorm);
      zoneBadge.textContent = z.text;
      zoneBadge.className = `pitch-zone-badge ${z.cls}`;

      const isBhanga = detectBhanga(activeMidi);
      bhangaBadge.classList.toggle("active", isBhanga);
      bhangaBadge.textContent = isBhanga ? "〰️ সুরের ভাঙ্গা / ঢেউ চলছে" : "〰️ স্থির সুর";
      statusText.textContent = micActive
        ? "সবুজ রেখা: ওস্তাদ • সোনালী রেখা: আপনার কণ্ঠ"
        : "ওস্তাদের তিলাওয়াত থেকে লাইভ সুরের স্কেল দেখানো হচ্ছে";
    } else {
      detectBhanga(null);
      meterDot.classList.remove("active");
      bhangaBadge.classList.remove("active");
      if (!isVideoPlaying && !micActive) {
        statusText.textContent = "ভিডিও চালু করলে ওস্তাদের সুরের ওঠানামা ও ভাঙ্গা লাইভ দেখাবে";
      }
    }

    drawGraph();
  }

  // Video events
  video.addEventListener("play", () => {
    initVideoAudio();
    if (!rafId) updateLoop();
  });

  // Reset graph when switching video
  const origSrcObserver = new MutationObserver(() => {
    videoHistory.fill(null);
    recentMidi.length = 0;
    meterFill.style.height = "0%";
    noteBadge.textContent = "অপেক্ষমান";
    zoneBadge.textContent = "সুরের স্তর";
    zoneBadge.className = "pitch-zone-badge";
    drawGraph();
  });
  origSrcObserver.observe(video, { attributes: true, attributeFilter: ["src"] });

  // Freeze toggle
  freezeBtn.addEventListener("click", () => {
    isFrozen = !isFrozen;
    freezeBtn.classList.toggle("active", isFrozen);
    freezeBtn.textContent = isFrozen ? "▶ চালু করুন" : "⏸ স্থির করুন";
  });

  // Optional Student Mic Comparison toggle
  micBtn.addEventListener("click", async () => {
    if (micActive) {
      micActive = false;
      if (micStream) {
        micStream.getTracks().forEach((t) => t.stop());
        micStream = null;
      }
      micHistory.fill(null);
      micBtn.classList.remove("active");
      micBtn.textContent = "🎤 নিজের গলা মিলান";
      drawGraph();
      return;
    }

    try {
      initVideoAudio();
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micAnalyser = audioCtx.createAnalyser();
      micAnalyser.fftSize = 2048;
      micSource = audioCtx.createMediaStreamSource(micStream);
      micSource.connect(micAnalyser);
      micActive = true;
      micBtn.classList.add("active");
      micBtn.textContent = "🎤 মাইক চালু আছে";
      if (!rafId) updateLoop();
    } catch (err) {
      statusText.textContent = "মাইক্রোফোন অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে অনুমতি দিন।";
    }
  });

  // Initial static draw
  window.addEventListener("resize", drawGraph);
  drawGraph();
  updateLoop();
})();
