// ============================================================
// লাইভ সুরের স্কেল ও ভাঁজ (ভাঙ্গা) ট্র্যাকার — Web Audio API
// দুটি মোড সমর্থন করে:
// ১. বাক্য মোড (ডিফল্ট): বাম থেকে ডানে আঁকবে, কথা থামলে স্থির থাকবে,
//    নতুন বাক্য শুরু হলে আগেরটা হালকা ছায়া হয়ে নতুন বাক্য আঁকবে।
// ২. ধীর স্ক্রল (Auto-Hold): ৮-৯ সেকেন্ডের ধীর স্ক্রল, কথা থামলে স্থির।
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
  const modeBtns = document.querySelectorAll(".pitch-mode-btn");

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

  // Timing & Sampling (20 samples/sec = 50ms per point -> 180 points = 9 seconds)
  const SAMPLE_INTERVAL_MS = 50;
  const MAX_POINTS = 180;
  const PHRASE_SILENCE_MS = 750; // >0.75s silence ends current phrase & holds it fixed
  const SCROLL_HOLD_MS = 300;    // >0.30s silence pauses scrolling in slow-scroll mode

  let mode = "phrase"; // "phrase" (default) | "scroll"
  let isFrozen = false;
  let lastSampleTime = 0;
  let rafId = null;

  // Phrase Mode State (Left -> Right, Hold on Silence)
  let phrasePoints = [];      // current Ustad phrase
  let ghostPhrase = [];       // previous Ustad phrase (translucent reference)
  let phraseState = "idle";   // "idle" | "active" | "held"
  let videoSilenceMs = 0;

  let micPhrasePoints = [];   // student mic phrase overlay (Left -> Right)
  let micPhraseState = "idle";
  let micSilenceMs = 0;

  // Slow Scroll Mode State (Auto-Hold on Silence)
  let scrollVideo = new Array(MAX_POINTS).fill(null);
  let scrollMic = new Array(MAX_POINTS).fill(null);

  // Vibrato / Bhanga detection window
  const recentMidi = [];

  // Vocal range for Azan & Qira'at (G2 ~ 98 Hz to C5 ~ 523 Hz)
  const MIN_MIDI = 43;
  const MAX_MIDI = 72;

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
      console.warn("Audio source setup notice:", err);
    }
  }

  // Autocorrelation pitch detector tuned for human voice (85 Hz - 580 Hz)
  function detectPitch(analyser, sampleRate) {
    if (!analyser) return null;
    const bufferLength = analyser.fftSize;
    const buf = new Float32Array(bufferLength);
    analyser.getFloatTimeDomainData(buf);

    let rms = 0;
    for (let i = 0; i < bufferLength; i++) {
      rms += buf[i] * buf[i];
    }
    rms = Math.sqrt(rms / bufferLength);
    if (rms < 0.015) return null;

    const minLag = Math.floor(sampleRate / 580);
    const maxLag = Math.min(Math.floor(sampleRate / 85), Math.floor(bufferLength / 2));

    let bestLag = -1;
    let bestCorr = 0;
    const corrs = new Float32Array(maxLag + 1);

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
        corrs[lag] = corr;
        if (corr > bestCorr) {
          bestCorr = corr;
          bestLag = lag;
        }
      }
    }

    if (bestCorr < 0.65 || bestLag <= 0) return null;

    // Pick the FIRST strong local peak (>= 90% of global max) to prevent octave-halving spikes
    const peakThreshold = Math.max(0.65, bestCorr * 0.9);
    let chosenLag = bestLag;
    for (let lag = minLag + 1; lag < maxLag; lag++) {
      if (corrs[lag] >= peakThreshold && corrs[lag] >= corrs[lag - 1] && corrs[lag] >= corrs[lag + 1]) {
        chosenLag = lag;
        break;
      }
    }

    const freq = sampleRate / chosenLag;
    if (freq < 85 || freq > 580) return null;
    return { freq, clarity: corrs[chosenLag], rms };
  }

  function freqToMidi(freq) {
    return 69 + 12 * Math.log2(freq / 440);
  }

  function midiToNorm(midi) {
    return Math.max(0.04, Math.min(0.96, (midi - MIN_MIDI) / (MAX_MIDI - MIN_MIDI)));
  }

  function midiToLabel(midi) {
    const rounded = Math.round(midi);
    const idx = ((rounded % 12) + 12) % 12;
    const octave = Math.floor(rounded / 12) - 1;
    return `${NOTE_NAMES[idx]}${octave} (${SARGAM_BN[idx]})`;
  }

  function getZoneLabel(norm) {
    if (norm >= 0.66) return { text: "উঁচু (জওয়াব)", cls: "zone-high" };
    if (norm >= 0.34) return { text: "মাঝারি সুর", cls: "zone-mid" };
    return { text: "নিচু (কারার)", cls: "zone-low" };
  }

  function lastValidVal(arr) {
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] !== null && arr[i] !== undefined) return arr[i];
    }
    return null;
  }

  function smoothValue(arr, next) {
    const prev = lastValidVal(arr);
    if (prev === null) return next;
    const diff = next - prev;
    // Reject sudden single-frame octave-halving/doubling spikes (> ~8 semitones)
    if (Math.abs(diff) > 0.28) {
      return prev + Math.sign(diff) * 0.08;
    }
    return prev * 0.42 + next * 0.58;
  }

  function detectBhanga(midi) {
    if (midi === null) {
      if (recentMidi.length > 0) recentMidi.shift();
      return false;
    }
    recentMidi.push(midi);
    if (recentMidi.length > 14) recentMidi.shift();
    if (recentMidi.length < 6) return false;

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

  function resetAllData() {
    phrasePoints = [];
    ghostPhrase = [];
    phraseState = "idle";
    videoSilenceMs = 0;
    micPhrasePoints = [];
    micPhraseState = "idle";
    micSilenceMs = 0;
    scrollVideo = new Array(MAX_POINTS).fill(null);
    scrollMic = new Array(MAX_POINTS).fill(null);
    recentMidi.length = 0;
    meterFill.style.height = "0%";
    meterDot.classList.remove("active");
    noteBadge.textContent = "অপেক্ষমান";
    zoneBadge.textContent = "সুরের স্তর";
    zoneBadge.className = "pitch-zone-badge";
    bhangaBadge.classList.remove("active");
    bhangaBadge.textContent = "〰️ স্থির সুর";
    drawGraph();
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(260, Math.floor(rect.width));
    const h = Math.max(155, Math.floor(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w, h };
  }

  function drawCurve(arr, w, h, totalSlots, strokeColor, glowColor, width, showHead) {
    if (!arr || arr.length === 0) return;
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = glowColor === "transparent" ? 0 : 6;

    const slots = Math.max(totalSlots, arr.length);
    const stepX = (w - 16) / Math.max(1, slots - 1);
    const MAX_BRIDGE_GAP = 8; // bridge consonant gaps up to ~400ms for smooth continuation

    // Build continuous segments, bridging short gaps seamlessly
    const segments = [];
    let currentSeg = [];
    let gapCount = 0;

    for (let i = 0; i < arr.length; i++) {
      const val = arr[i];
      if (val === null || val === undefined) {
        gapCount++;
        if (gapCount > MAX_BRIDGE_GAP && currentSeg.length > 0) {
          segments.push(currentSeg);
          currentSeg = [];
        }
        continue;
      }
      gapCount = 0;
      const x = 8 + i * stepX;
      const y = h - val * (h - 18) - 9;
      currentSeg.push({ x, y });
    }
    if (currentSeg.length > 0) segments.push(currentSeg);

    let lastPt = null;

    segments.forEach((pts) => {
      if (pts.length === 0) return;
      lastPt = pts[pts.length - 1];
      ctx.beginPath();
      if (pts.length === 1) {
        ctx.arc(pts[0].x, pts[0].y, width * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
        return;
      }
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = (pts[i].x + pts[i + 1].x) * 0.5;
        const midY = (pts[i].y + pts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      const tail = pts[pts.length - 1];
      ctx.lineTo(tail.x, tail.y);
      ctx.stroke();
    });

    if (showHead && lastPt) {
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawGraph() {
    const { w, h } = resizeCanvas();
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDark ? "#0d1a16" : "#f7f3eb";
    ctx.fillRect(0, 0, w, h);

    const yHigh = h * 0.33;
    const yMid = h * 0.66;

    ctx.fillStyle = isDark ? "rgba(224, 176, 75, 0.05)" : "rgba(198, 147, 43, 0.06)";
    ctx.fillRect(0, 0, w, yHigh);

    ctx.fillStyle = isDark ? "rgba(31, 138, 109, 0.06)" : "rgba(13, 74, 58, 0.05)";
    ctx.fillRect(0, yHigh, w, yMid - yHigh);

    // Dashed zone guide lines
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

    // Zone labels
    ctx.font = '600 11px "Hind Siliguri", sans-serif';
    ctx.fillStyle = isDark ? "rgba(238,243,240,0.48)" : "rgba(28,36,32,0.48)";
    ctx.fillText("উঁচু সুর (জওয়াব)", 8, 15);
    ctx.fillText("মাঝারি সুর", 8, yHigh + 15);
    ctx.fillText("নিচু সুর (কারার)", 8, yMid + 15);

    const ustadColor = isDark ? "#34d399" : "#0d6e54";
    const ustadGlow = isDark ? "rgba(52,211,153,0.42)" : "rgba(13,110,84,0.28)";
    const ghostColor = isDark ? "rgba(52,211,153,0.2)" : "rgba(13,110,84,0.18)";
    const micColor = isDark ? "#fbbf24" : "#d97706";
    const micGlow = "rgba(217,119,6,0.35)";

    if (mode === "phrase") {
      // Previous phrase ghost reference
      if (ghostPhrase.length > 0) {
        drawCurve(ghostPhrase, w, h, MAX_POINTS, ghostColor, "transparent", 2, false);
      }
      // Current/Held Ustad phrase (Left -> Right)
      if (phrasePoints.length > 0) {
        drawCurve(phrasePoints, w, h, MAX_POINTS, ustadColor, ustadGlow, 3, phraseState === "active");
      }
      // Student mic phrase overlay (Left -> Right)
      if (micActive && micPhrasePoints.length > 0) {
        drawCurve(micPhrasePoints, w, h, MAX_POINTS, micColor, micGlow, 2.5, micPhraseState === "active");
      }

      // Held badge inside canvas top-right
      if (phraseState === "held" && phrasePoints.length > 0) {
        ctx.font = '700 11px "Hind Siliguri", sans-serif';
        const label = "📌 স্থির আছে";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = isDark ? "rgba(19, 32, 28, 0.85)" : "rgba(255, 255, 255, 0.88)";
        ctx.fillRect(w - tw - 18, 6, tw + 12, 20);
        ctx.fillStyle = isDark ? "#fbbf24" : "#b45309";
        ctx.fillText(label, w - tw - 12, 20);
      }
    } else {
      // Slow Scroll Mode (Auto-Hold on Silence)
      drawCurve(scrollVideo, w, h, MAX_POINTS, ustadColor, ustadGlow, 2.8, videoSilenceMs < SCROLL_HOLD_MS);
      if (micActive) {
        drawCurve(scrollMic, w, h, MAX_POINTS, micColor, micGlow, 2.4, micSilenceMs < SCROLL_HOLD_MS);
      }
    }
  }

  function processSample(now) {
    const isVideoPlaying = !video.paused && !video.ended && audioCtx && videoAnalyser;
    let activeNorm = null;
    let activeMidi = null;

    // 1. Ustad video pitch
    if (isVideoPlaying) {
      const pitch = detectPitch(videoAnalyser, audioCtx.sampleRate);
      if (pitch) {
        const midi = freqToMidi(pitch.freq);
        const rawNorm = midiToNorm(midi);

        if (mode === "phrase") {
          // If previous phrase was held (after silence), archive as ghost and start new phrase from left!
          if (phraseState === "held") {
            ghostPhrase = phrasePoints.slice();
            phrasePoints = [];
          }
          phraseState = "active";
          videoSilenceMs = 0;

          const val = smoothValue(phrasePoints, rawNorm);
          phrasePoints.push(val);
          // Cap very long continuous phrases cleanly
          if (phrasePoints.length > MAX_POINTS) {
            phrasePoints.shift();
          }
          activeNorm = val;
          activeMidi = midi;
        } else {
          // Slow Scroll mode: advance smoothly while voice is active
          videoSilenceMs = 0;
          const val = smoothValue(scrollVideo, rawNorm);
          scrollVideo.push(val);
          if (scrollVideo.length > MAX_POINTS) scrollVideo.shift();
          activeNorm = val;
          activeMidi = midi;
        }
      } else {
        // Silence from video
        videoSilenceMs += SAMPLE_INTERVAL_MS;
        if (mode === "phrase") {
          if (phraseState === "active") {
            if (videoSilenceMs >= PHRASE_SILENCE_MS) {
              // Trim trailing nulls and HOLD phrase fixed on screen!
              while (phrasePoints.length > 0 && phrasePoints[phrasePoints.length - 1] === null) {
                phrasePoints.pop();
              }
              phraseState = phrasePoints.length > 0 ? "held" : "idle";
            } else {
              // Short micro-pause inside same phrase
              phrasePoints.push(null);
            }
          }
        } else {
          // Slow Scroll Auto-Hold: only push tiny gap (<300ms), then STOP scrolling so curve stays fixed!
          if (videoSilenceMs < SCROLL_HOLD_MS) {
            scrollVideo.push(null);
            if (scrollVideo.length > MAX_POINTS) scrollVideo.shift();
          }
        }
      }
    } else if (phraseState === "active" && phrasePoints.length > 0) {
      // Video paused by user -> hold current phrase nicely
      phraseState = "held";
    }

    // 2. Optional Student Mic pitch
    if (micActive && audioCtx && micAnalyser) {
      const mp = detectPitch(micAnalyser, audioCtx.sampleRate);
      if (mp) {
        const mMidi = freqToMidi(mp.freq);
        const mRaw = midiToNorm(mMidi);

        if (mode === "phrase") {
          if (micPhraseState === "held") {
            micPhrasePoints = [];
          }
          micPhraseState = "active";
          micSilenceMs = 0;
          const mVal = smoothValue(micPhrasePoints, mRaw);
          micPhrasePoints.push(mVal);
          if (micPhrasePoints.length > MAX_POINTS) micPhrasePoints.shift();

          if (activeNorm === null) {
            activeNorm = mVal;
            activeMidi = mMidi;
          }
        } else {
          micSilenceMs = 0;
          const mVal = smoothValue(scrollMic, mRaw);
          scrollMic.push(mVal);
          if (scrollMic.length > MAX_POINTS) scrollMic.shift();
          if (activeNorm === null) {
            activeNorm = mVal;
            activeMidi = mMidi;
          }
        }
      } else {
        micSilenceMs += SAMPLE_INTERVAL_MS;
        if (mode === "phrase") {
          if (micPhraseState === "active") {
            if (micSilenceMs >= PHRASE_SILENCE_MS) {
              while (micPhrasePoints.length > 0 && micPhrasePoints[micPhrasePoints.length - 1] === null) {
                micPhrasePoints.pop();
              }
              micPhraseState = micPhrasePoints.length > 0 ? "held" : "idle";
            } else {
              micPhrasePoints.push(null);
            }
          }
        } else if (micSilenceMs < SCROLL_HOLD_MS) {
          scrollMic.push(null);
          if (scrollMic.length > MAX_POINTS) scrollMic.shift();
        }
      }
    }

    // 3. Update live badges & vertical meter
    if (activeNorm !== null && activeMidi !== null) {
      const pct = Math.round(activeNorm * 100);
      meterFill.style.height = `${pct}%`;
      meterDot.style.bottom = `clamp(0px, calc(${pct}% - 6px), calc(100% - 12px))`;
      meterDot.classList.add("active");

      noteBadge.textContent = midiToLabel(activeMidi);
      const z = getZoneLabel(activeNorm);
      zoneBadge.textContent = z.text;
      zoneBadge.className = `pitch-zone-badge ${z.cls}`;

      const isBhanga = detectBhanga(activeMidi);
      bhangaBadge.classList.toggle("active", isBhanga);
      bhangaBadge.textContent = isBhanga ? "〰️ ভাঙ্গা চলছে" : "〰️ স্থির সুর";

      if (micActive) {
        statusText.textContent = "সবুজ: ওস্তাদের সুর • সোনালী: আপনার কণ্ঠ";
      } else if (mode === "phrase") {
        statusText.textContent = "বাক্যের সুর বাম থেকে ডানে আঁকা হচ্ছে — থামলে স্থির থাকবে";
      } else {
        statusText.textContent = "ধীর স্ক্রল চলছে — কথা থামলে গ্রাফ স্থির থাকবে";
      }
    } else {
      detectBhanga(null);
      meterDot.classList.remove("active");
      bhangaBadge.classList.remove("active");
      if (mode === "phrase" && phraseState === "held") {
        statusText.textContent = "📌 বাক্যটি স্থির আছে — সুর ও ভাঙ্গা দেখে অনুশীলন করুন";
      } else if (mode === "scroll" && isVideoPlaying && videoSilenceMs >= SCROLL_HOLD_MS) {
        statusText.textContent = "📌 কথা থেমেছে — গ্রাফ স্থির আছে (আবার আওয়াজ হলে এগোবে)";
      } else if (!isVideoPlaying && !micActive) {
        statusText.textContent = "ভিডিও চালু করলে ওস্তাদের সুরের ওঠানামা ও ভাঙ্গা লাইভ দেখাবে";
      }
    }
  }

  function updateLoop(now) {
    rafId = requestAnimationFrame(updateLoop);
    if (isFrozen) return;

    if (now - lastSampleTime >= SAMPLE_INTERVAL_MS) {
      lastSampleTime = now;
      processSample(now);
      drawGraph();
    }
  }

  // Mode switcher (Phrase Mode vs Slow Scroll Mode)
  modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextMode = btn.dataset.mode;
      if (nextMode === mode) return;
      mode = nextMode;
      modeBtns.forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
      drawGraph();
      statusText.textContent =
        mode === "phrase"
          ? "📌 বাক্য মোড চালু — প্রতিটি বাক্য থামলে স্থির থাকবে"
          : "〰️ ধীর স্ক্রল মোড চালু — কথা থামলে গ্রাফ স্থির থাকবে";
    });
  });

  // Video play event
  video.addEventListener("play", () => {
    initVideoAudio();
    if (!rafId) rafId = requestAnimationFrame(updateLoop);
  });

  // Reset on video change
  const origSrcObserver = new MutationObserver(() => {
    resetAllData();
  });
  origSrcObserver.observe(video, { attributes: true, attributeFilter: ["src"] });

  // Manual Freeze toggle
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
      micPhrasePoints = [];
      scrollMic.fill(null);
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
      if (!rafId) rafId = requestAnimationFrame(updateLoop);
    } catch (err) {
      statusText.textContent = "মাইক্রোফোন অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে অনুমতি দিন।";
    }
  });

  window.addEventListener("resize", drawGraph);
  drawGraph();
  rafId = requestAnimationFrame(updateLoop);
})();
