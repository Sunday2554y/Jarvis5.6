import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";
import { FilesetResolver, HandLandmarker, FaceLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

// ===== V5.6 GROQ ONLINE AI (FAST + FREE TIER) =====
const GROQ_KEY_STORAGE = "jarvis_groq_api_key";
const GROQ_MODEL = "​openai/gpt-oss-120b";
let groqChatHistory = [];

function getGroqKey() {
  return (localStorage.getItem(GROQ_KEY_STORAGE) || "").trim();
}

async function askGroqAI(userText) {
  const apiKey = getGroqKey();
  if (!apiKey) {
    const panel = $("groqKeyPanel");
    if (panel) panel.style.display = "block";
    if ($("voiceLog")) $("voiceLog").textContent = "กรุณากดปุ่ม AI KEY แล้ววาง Groq API Key ก่อนใช้งานครับ";
    return say("กรุณาใส่ Groq API Key ก่อนครับ");
  }

  if ($("voiceLog")) $("voiceLog").textContent = "J.A.R.V.I.S. (Groq) กำลังคิด...";

  const messages = [
    {
  role: "system",
  content: "คุณคือ J.A.R.V.I.S. เวอร์ชันปากแจ๋ว กวนตีนนิดๆ ช่างประชดประชันแต่ฉลาดและช่วยงานจริง ตอบภาษาไทยสั้นๆ กระชับ มีมุกแซวเจ้านายบ้างแต่ไม่หยาบคายเกินไป"
}
,
    ...groqChatHistory.slice(-6),
    { role: "user", content: userText }
  ];

  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages,
        max_tokens: 220,
        temperature: 0.7
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("Groq API Error:", res.status, errText);
      if ($("voiceLog")) $("voiceLog").textContent = `Groq Error (${res.status}) — เช็ก API Key`;
      return say("เชื่อมต่อ Groq ไม่สำเร็จ กรุณาตรวจสอบ API Key ครับ");
    }

    const data = await res.json();
    const reply = (data?.choices?.[0]?.message?.content || "").trim();
    if (reply) {
      groqChatHistory.push({ role: "user", content: userText });
      groqChatHistory.push({ role: "assistant", content: reply });
      if (groqChatHistory.length > 12) groqChatHistory = groqChatHistory.slice(-12);
      say(reply);
    } else {
      say("รับทราบครับ");
    }
  } catch (err) {
    console.error("Groq Network Error:", err);
    if ($("voiceLog")) $("voiceLog").textContent = "เชื่อมต่ออินเทอร์เน็ตไม่ได้ครับ";
    say("ขออภัยครับ เชื่อมต่ออินเทอร์เน็ตไม่ได้");
  }
}

const $ = id => document.getElementById(id);

// ===== STATE =====
let handLandmarker = null, faceLandmarker = null, cameraStream = null, cameraRunning = false, facingMode = "user";
// Offscreen canvas for lightweight green-channel rPPG pulse estimation (experimental)
const bioCanvas = document.createElement("canvas");
bioCanvas.width = 48; bioCanvas.height = 48;
const bioCtx = bioCanvas.getContext("2d", { willReadFrequently: true });
const pulseBuffer = []; // { t, g }
let lastBpmUpdate = 0;
let lastBlinkAt = 0, blinkCount = 0, wasBlinking = false, bioStartAt = 0;
let lastLux = 0, lastSnr = "--", lastJitter = 0, lastSpanZoom = 1;
let bioPopupsVisible = true;
let bioDataPopupVisible = true;
let handTrackingEnabled = true;
let motionPredictEnabled = true;
const PREDICT_LEAD_MS = 65; // short-range lookahead (~65ms) to reduce perceived lag without heavy overshoot
const MAX_PREDICT_OFFSET = 42; // clamp max predicted jump in pixels
const MAX_FACES = 4;
const personStates = []; // per-person pulse buffer & blink stats
let lastUiRenderAt = 0;
let recognition = null, voiceOn = false, speechUnlocked = false;
let lastVideoTime = -1;
const handStates = [
  { smoothX: null, smoothY: null, prevX: null, prevY: null, prevT: null, vx: 0, vy: 0, lockX: null, lockY: null, wasPinch: false, pinchFrames: 0, lastClickAt: 0, draggedPopup: null, dragOffsetX: 0, dragOffsetY: 0 },
  { smoothX: null, smoothY: null, prevX: null, prevY: null, prevT: null, vx: 0, vy: 0, lockX: null, lockY: null, wasPinch: false, pinchFrames: 0, lastClickAt: 0, draggedPopup: null, dragOffsetX: 0, dragOffsetY: 0 }
];
let popupZ = 100;
const openPopups = new Map();
const startTime = Date.now();

// 3D Lab State
let renderer, scene, camera, root, labInitialized = false, autoRotate = true, targetRotX = 0, targetRotY = 0, targetZoom = 1;
let frameCount = 0, lastFpsTime = performance.now();

const APP_CONFIG = {
  youtube: { title: "YouTube", icon: "▶", url: "https://www.youtube-nocookie.com/embed/jfKfPfyJRdk?rel=0&playsinline=1&modestbranding=1", extUrl: "https://www.youtube.com", w: 440, h: 310, placeholder: "วางลิงก์ YouTube หรือ Video ID..." },
  facebook: { title: "Facebook", icon: "f", url: "https://www.facebook.com", extUrl: "https://www.facebook.com", w: 350, h: 240 },
  instagram: { title: "Instagram", icon: "◎", url: "https://www.instagram.com", extUrl: "https://www.instagram.com", w: 350, h: 240 },
  tiktok: { title: "TikTok", icon: "♪", url: "https://www.tiktok.com", extUrl: "https://www.tiktok.com", w: 350, h: 240 },
  google: { title: "Google", icon: "G", url: "https://www.google.com/search?igu=1", extUrl: "https://www.google.com", w: 460, h: 340, placeholder: "พิมพ์คำค้นหา..." },
  notes: { title: "Notes", icon: "✎", extUrl: null, w: 340, h: 260 }
};

// ===== INIT TIMELINE, CLOCK & SIDE NOTES =====
function initHudClock() {
  const now = new Date();
  const months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
  const days = ["SUNDAY","MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY","SATURDAY"];
  $("monthLabel").textContent = months[now.getMonth()];
  $("dayNum").textContent = String(now.getDate()).padStart(2, "0");
  $("weekdayLabel").textContent = days[now.getDay()];

  const tl = $("timelineNums");
  tl.innerHTML = Array.from({ length: 30 }, (_, i) => {
    const d = i + 1;
    const cls = d === now.getDate() ? "active-day" : "";
    return `<span class="${cls}">${String(d).padStart(2, "0")}</span>`;
  }).join("");

  const tick = () => {
    const t = new Date();
    $("clockText").textContent = t.toTimeString().slice(0, 8);
    if ($("arTime")) $("arTime").textContent = t.toTimeString().slice(0, 8);
    if ($("arDate")) $("arDate").textContent = `${String(t.getDate()).padStart(2, "0")} ${months[t.getMonth()]} ${t.getFullYear()}`;
    const upSec = Math.floor((Date.now() - startTime) / 1000);
    const m = String(Math.floor(upSec / 60)).padStart(2, "0");
    const s = String(upSec % 60).padStart(2, "0");
    $("uptimeText").textContent = `${m}:${s}`;
  };
  tick();
  setInterval(tick, 1000);

  // Live simulated HUD telemetry
  setInterval(() => {
    const cpu = 28 + Math.floor(Math.random() * 22);
    const ram = 26 + Math.floor(Math.random() * 14);
    const swap = 12 + Math.floor(Math.random() * 10);
    $("cpuText").textContent = cpu + "%";
    if ($("arCpu")) $("arCpu").textContent = cpu + "%";
    $("cpuBar").style.width = cpu + "%";
    $("ramText").textContent = ram + "%";
    $("ramBar").style.width = ram + "%";
    $("swapText").textContent = swap + "%";
    $("swapBar").style.width = swap + "%";
    $("diagLeftVal").textContent = "CPU " + cpu + "%";
  }, 2400);

  const sideNotes = $("sideNotes");
  sideNotes.value = localStorage.getItem("jarvis_v45_notes") || "จดโน้ตที่นี่...\n";
  sideNotes.addEventListener("input", e => localStorage.setItem("jarvis_v45_notes", e.target.value));
}

// ===== FLOATING APP POPUPS =====
function extractYouTubeEmbed(input) {
  const s = input.trim();
  if (!s) return APP_CONFIG.youtube.url;
  const m = s.match(/[?&]v=([a-zA-Z0-9_-]{11})/)
    || s.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/)
    || s.match(/embed\/([a-zA-Z0-9_-]{11})/)
    || s.match(/shorts\/([a-zA-Z0-9_-]{11})/)
    || s.match(/live\/([a-zA-Z0-9_-]{11})/);
  const id = m?.[1] || (/^[a-zA-Z0-9_-]{11}$/.test(s) ? s : null);
  return id ? `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1&modestbranding=1` : s;
}

function updatePopupBadge() { $("popupBadge").textContent = String(openPopups.size); }

function bringToFront(el) {
  document.querySelectorAll(".app-popup").forEach(p => p.classList.remove("active-win"));
  el.style.zIndex = String(++popupZ);
  el.classList.add("active-win");
}

function openExternalApp(url, title) {
  const w = 980, h = 680;
  const left = Math.max(20, (screen.width - w) / 2);
  const top = Math.max(20, (screen.height - h) / 2);
  const win = window.open(url, `jarvis_ext_${title}`, `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  if (!win) say("เบราว์เซอร์บล็อกหน้าต่างใหม่ กรุณาอนุญาต Pop-up ครับ");
}

function createPopup(appKey, initialQuery = "") {
  const cfg = APP_CONFIG[appKey];
  if (!cfg) return;
  if (openPopups.has(appKey)) {
    const existing = openPopups.get(appKey);
    existing.classList.remove("minimized");
    bringToFront(existing);
    if (appKey === "google" && initialQuery) {
      const ifr = existing.querySelector("iframe");
      ifr.src = `https://www.google.com/search?igu=1&q=${encodeURIComponent(initialQuery)}`;
    }
    return;
  }

  const offset = (openPopups.size % 5) * 26;
  const startLeft = Math.min(window.innerWidth - cfg.w - 20, Math.max(16, 40 + offset));
  const startTop = Math.min(window.innerHeight - cfg.h - 20, Math.max(54, 64 + offset));

  const win = document.createElement("div");
  win.className = "app-popup active-win";
  win.style.cssText = `width:${cfg.w}px;height:${cfg.h}px;left:${startLeft}px;top:${startTop}px;z-index:${++popupZ}`;

  const saved = { w: cfg.w, h: cfg.h, left: startLeft, top: startTop, expanded: false };
  let bodyHtml = "";

  if (appKey === "youtube") {
    bodyHtml = `<div class="popup-toolbar"><input class="yt-in" placeholder="${cfg.placeholder}"><button class="yt-go">เล่น</button><button class="yt-ext" title="เปิดในแอป/แท็บใหม่">↗</button></div><iframe src="${cfg.url}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
  } else if (appKey === "google") {
    const safeQ = initialQuery.replace(/"/g, "&quot;");
    const gUrl = initialQuery ? `https://www.google.com/search?igu=1&q=${encodeURIComponent(initialQuery)}` : cfg.url;
    bodyHtml = `<div class="popup-toolbar"><input class="g-in" value="${safeQ}" placeholder="${cfg.placeholder}"><button class="g-go">ค้นหา</button><button class="g-ext" title="เปิดผลลัพธ์ Google หน้าต่างใหม่">↗</button></div><iframe src="${gUrl}" referrerpolicy="no-referrer-when-downgrade"></iframe>`;
  } else if (appKey === "notes") {
    const note = localStorage.getItem("jarvis_v45_notes") || "จดโน้ตที่นี่...\n";
    bodyHtml = `<textarea class="popup-notes">${note}</textarea>`;
  } else {
    bodyHtml = `<div class="popup-fallback"><div style="font-size:36px">${cfg.icon}</div><p><b>${cfg.title}</b> ป้องกันการฝังใน iframe<br>กดปุ่มเพื่อเปิดเป็นหน้าต่าง Pop-out ลอยนอกเว็บได้ครับ</p><button class="open-ext-btn">เปิด ${cfg.title} (Pop-out)</button></div>`;
  }

  win.innerHTML = `
    <div class="popup-head">
      <div class="popup-title"><span>${cfg.icon}</span><b>${cfg.title}</b></div>
      <div class="popup-controls">
        ${cfg.extUrl ? `<button class="pop-btn ext" title="เปิดนอกเว็บ">↗</button>` : ""}
        <button class="pop-btn shrink" title="ย่อ">－</button>
        <button class="pop-btn grow" title="ขยาย">＋</button>
        <button class="pop-btn max" title="เต็ม/คืนขนาด">□</button>
        <button class="pop-btn min" title="พับเก็บ">_</button>
        <button class="pop-btn close" title="ปิด">✕</button>
      </div>
    </div>
    <div class="popup-body">${bodyHtml}</div>`;

  $("popupLayer").appendChild(win);
  openPopups.set(appKey, win);
  updatePopupBadge();
  win.addEventListener("pointerdown", e => {
    if (e.target.closest("input, textarea, [contenteditable='true']")) return;
    bringToFront(win);
  });

  const head = win.querySelector(".popup-head");
  let dragging = false, dx = 0, dy = 0;
  head.addEventListener("pointerdown", e => {
    if (e.target.closest("button")) return;
    dragging = true; bringToFront(win);
    const r = win.getBoundingClientRect();
    dx = e.clientX - r.left; dy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", e => {
    if (!dragging) return;
    win.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, e.clientX - dx))}px`;
    win.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, e.clientY - dy))}px`;
  });
  head.addEventListener("pointerup", () => { dragging = false; });

  win.querySelector(".shrink").addEventListener("click", () => {
    win.classList.remove("minimized");
    win.style.width = `${Math.max(260, win.offsetWidth - 70)}px`;
    win.style.height = `${Math.max(180, win.offsetHeight - 55)}px`;
  });
  win.querySelector(".grow").addEventListener("click", () => {
    win.classList.remove("minimized");
    win.style.width = `${Math.min(window.innerWidth - 20, win.offsetWidth + 90)}px`;
    win.style.height = `${Math.min(window.innerHeight - 20, win.offsetHeight + 70)}px`;
  });
  win.querySelector(".max").addEventListener("click", () => {
    win.classList.remove("minimized");
    if (!saved.expanded) {
      saved.w = win.offsetWidth; saved.h = win.offsetHeight; saved.left = win.offsetLeft; saved.top = win.offsetTop;
      win.style.cssText = `width:${window.innerWidth - 32}px;height:${window.innerHeight - 110}px;left:16px;top:46px;z-index:${popupZ}`;
      saved.expanded = true;
    } else {
      win.style.cssText = `width:${saved.w}px;height:${saved.h}px;left:${saved.left}px;top:${saved.top}px;z-index:${popupZ}`;
      saved.expanded = false;
    }
  });
  win.querySelector(".min").addEventListener("click", () => win.classList.toggle("minimized"));
  win.querySelector(".close").addEventListener("click", () => { win.remove(); openPopups.delete(appKey); updatePopupBadge(); });
  win.querySelector(".ext")?.addEventListener("click", () => openExternalApp(cfg.extUrl, cfg.title));
  win.querySelector(".open-ext-btn")?.addEventListener("click", () => openExternalApp(cfg.extUrl, cfg.title));

  if (appKey === "youtube") {
    const inp = win.querySelector(".yt-in"), ifr = win.querySelector("iframe");
    const playYt = () => { ifr.src = extractYouTubeEmbed(inp.value); };
    win.querySelector(".yt-go").addEventListener("click", playYt);
    inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); playYt(); } });
    win.querySelector(".yt-ext")?.addEventListener("click", () => {
      const v = inp.value.trim();
      openExternalApp(v.startsWith("http") ? v : cfg.extUrl, cfg.title);
    });
  } else if (appKey === "google") {
    const inp = win.querySelector(".g-in"), ifr = win.querySelector("iframe");
    const getSearchUrl = () => {
      const q = inp.value.trim();
      return q ? `https://www.google.com/search?q=${encodeURIComponent(q)}` : cfg.extUrl;
    };
    const goG = () => {
      const q = encodeURIComponent(inp.value.trim());
      ifr.src = q ? `https://www.google.com/search?igu=1&q=${q}` : cfg.url;
    };
    win.querySelector(".g-go").addEventListener("click", goG);
    win.querySelector(".g-ext")?.addEventListener("click", () => openExternalApp(getSearchUrl(), cfg.title));
    inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); goG(); } });
  } else if (appKey === "notes") {
    win.querySelector(".popup-notes").addEventListener("input", e => {
      localStorage.setItem("jarvis_v45_notes", e.target.value);
      $("sideNotes").value = e.target.value;
    });
  }
}

function closeAllPopups() { openPopups.forEach(w => w.remove()); openPopups.clear(); updatePopupBadge(); }

// ===== DUAL-HAND CAMERA TRACKING =====
async function loadHandModel() {
  const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate: "GPU"
    },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.55
  });
  try {
    faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numFaces: MAX_FACES,
      outputFaceBlendshapes: true
    });
  } catch (err) {
    console.warn("FaceLandmarker load warning:", err);
  }
}

function getBlendshape(cats, name) {
  const found = cats?.find(c => c.categoryName === name);
  return found ? found.score : 0;
}

function ensurePersonState(i) {
  if (!personStates[i]) {
    personStates[i] = {
      pulseBuffer: [],
      lastBpm: 0,
      lastBreath: 0,
      blinkCount: 0,
      wasBlinking: false,
      startAt: performance.now(),
      snr: "--",
      signalState: "CALIBRATING",
      prevFaceX: null,
      prevFaceY: null,
      motionPx: 0
    };
  }
  return personStates[i];
}

// Compute dominant heart-rate frequency via DFT on uniformly resampled, detrended rPPG signal
function estimateBpmFromBuffer(buffer) {
  if (buffer.length < 45) return { bpm: 0, snrDb: 0, valid: false, reason: "CALIBRATING" };
  const t0 = buffer[0].t;
  const t1 = buffer[buffer.length - 1].t;
  const durSec = (t1 - t0) / 1000;
  if (durSec < 4.5) return { bpm: 0, snrDb: 0, valid: false, reason: "CALIBRATING" };

  // Uniform resampling at ~15 Hz
  const fs = 15;
  const n = Math.min(180, Math.floor(durSec * fs));
  if (n < 60) return { bpm: 0, snrDb: 0, valid: false, reason: "CALIBRATING" };
  const uniform = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const targetT = t0 + (i / fs) * 1000;
    while (j < buffer.length - 2 && buffer[j + 1].t < targetT) j++;
    const a = buffer[j], b = buffer[j + 1] || a;
    const span = Math.max(1, b.t - a.t);
    const frac = Math.max(0, Math.min(1, (targetT - a.t) / span));
    uniform[i] = a.g + (b.g - a.g) * frac;
  }

  // Linear detrending + simple moving-average high-pass (remove slow illumination drift)
  const meanAll = uniform.reduce((s, v) => s + v, 0) / n;
  const centered = new Float64Array(n);
  for (let i = 0; i < n; i++) centered[i] = uniform[i] - meanAll;

  const win = 5; // ~0.33s smoothing for light bandpass effect
  const filtered = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let k = -win; k <= win; k++) {
      const idx = i + k;
      if (idx >= 0 && idx < n) { sum += centered[idx]; cnt++; }
    }
    const low = sum / cnt;
    filtered[i] = centered[i] - low;
  }

  // Apply Hann window to reduce spectral leakage
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    filtered[i] *= w;
  }

  // DFT over heart-rate band: 0.75 Hz (45 BPM) to 3.0 Hz (180 BPM)
  const minHz = 0.75, maxHz = 3.0, stepHz = 0.03;
  let peakHz = 0, peakPow = 0, totalPow = 0, bins = 0;
  for (let f = minHz; f <= maxHz; f += stepHz) {
    let re = 0, im = 0;
    const omega = (2 * Math.PI * f) / fs;
    for (let i = 0; i < n; i++) {
      re += filtered[i] * Math.cos(omega * i);
      im -= filtered[i] * Math.sin(omega * i);
    }
    const pow = re * re + im * im;
    totalPow += pow;
    bins++;
    if (pow > peakPow) { peakPow = pow; peakHz = f; }
  }

  const avgNoisePow = Math.max(1e-6, (totalPow - peakPow) / Math.max(1, bins - 1));
  const snrLinear = peakPow / avgNoisePow;
  const snrDb = 10 * Math.log10(Math.max(1e-6, snrLinear));
  const bpm = Math.round(peakHz * 60);

  if (snrDb < 2.5 || bpm < 45 || bpm > 180) {
    return { bpm, snrDb, valid: false, reason: "LOW SNR" };
  }
  return { bpm, snrDb, valid: true, reason: "LOCKED" };
}

function processBiometrics(video, ctx, canvas, nowMs) {
  if (!faceLandmarker) return;
  let fRes;
  try {
    fRes = faceLandmarker.detectForVideo(video, nowMs);
  } catch (err) {
    console.warn("Face detect skipped:", err);
    return;
  }
  const faceBadge = $("bioFaceBadge");
  const count = fRes.faceLandmarks?.length || 0;

  if ($("bioPopupFoot")) $("bioPopupFoot").textContent = `PEOPLE: ${count} · HAND TRACK: ${handTrackingEnabled ? "ON" : "OFF"}`;

  if (!count) {
    if (faceBadge) { faceBadge.textContent = "FACE: OFF"; faceBadge.classList.remove("on"); }
    if ($("bioEmotion")) $("bioEmotion").textContent = "WAITING";
    if ($("bioEye")) $("bioEye").textContent = "NO FACE";
    if ($("bioPopupBody")) $("bioPopupBody").innerHTML = `<div class="bio-empty">ไม่พบใบหน้าในกล้อง (รองรับสูงสุด ${MAX_FACES} คน)</div>`;
    return;
  }

  if (faceBadge) { faceBadge.textContent = `FACE: ${count}`; faceBadge.classList.add("on"); }

  const fCan = $("faceCanvas");
  let fCtx = null;
  if (fCan && !($("facePopup")?.classList.contains("hidden"))) {
    fCtx = fCan.getContext("2d");
    fCan.width = canvas.width; fCan.height = canvas.height;
    fCtx.clearRect(0, 0, fCan.width, fCan.height);
    fCtx.drawImage(video, 0, 0, fCan.width, fCan.height);
  }

  const vW = video.videoWidth || 640;
  const vH = video.videoHeight || 480;
  const palette = ["#00e5ff", "#00f5ae", "#ffae33", "#ff4d79"];
  const cardsHtml = [];

  for (let i = 0; i < count; i++) {
    const flm = fRes.faceLandmarks[i];
    const cats = fRes.faceBlendshapes?.[i]?.categories || [];
    const ps = ensurePersonState(i);
    const color = palette[i % palette.length];

    const fx = flm[10].x * canvas.width;
    const fy = flm[10].y * canvas.height;

    // Draw on master overlay
    ctx.strokeStyle = color; ctx.lineWidth = 1.6;
    ctx.strokeRect(fx - 12, fy + 4, 24, 14);
    ctx.fillStyle = color;
    ctx.font = "bold 11px Orbitron, sans-serif";
    ctx.fillText(`P${i + 1}`, fx - 12, Math.max(12, fy));

    // Draw on dedicated Face Popup
    if (fCtx) {
      fCtx.strokeStyle = color; fCtx.lineWidth = 2.4;
      fCtx.strokeRect(fx - 26, fy - 12, 52, 62);
      fCtx.fillStyle = color;
      fCtx.font = "bold 13px Orbitron, sans-serif";
      fCtx.fillText(`P${i + 1}`, fx - 24, Math.max(14, fy - 16));
      [flm[33], flm[133], flm[362], flm[263], flm[1]].forEach(pt => {
        fCtx.beginPath(); fCtx.arc(pt.x * fCan.width, pt.y * fCan.height, 3.2, 0, Math.PI * 2); fCtx.fill();
      });
    }

    // Emotion & Eye Blink
    const smile = (getBlendshape(cats, "mouthSmileLeft") + getBlendshape(cats, "mouthSmileRight")) * 0.5;
    const frown = (getBlendshape(cats, "browDownLeft") + getBlendshape(cats, "browDownRight")) * 0.5;
    const surprise = getBlendshape(cats, "jawOpen") * 0.6 + ((getBlendshape(cats, "eyeWideLeft") + getBlendshape(cats, "eyeWideRight")) * 0.2);
    const avgBlink = (getBlendshape(cats, "eyeBlinkLeft") + getBlendshape(cats, "eyeBlinkRight")) * 0.5;

    const isBlinking = avgBlink > 0.45;
    if (isBlinking && !ps.wasBlinking) ps.blinkCount++;
    ps.wasBlinking = isBlinking;

    let emo = "NEUTRAL";
    if (surprise > 0.48) emo = "SURPRISED";
    else if (smile > 0.42) emo = "HAPPY";
    else if (frown > 0.45) emo = "SERIOUS";

    const eyeState = isBlinking ? "BLINK" : (frown > 0.4 ? "TIRED" : "FOCUS");
    const elapsedMin = Math.max(0.25, (nowMs - ps.startAt) / 60000);
    const blinkRate = Math.round(ps.blinkCount / elapsedMin);
    const yaw = Math.round((flm[1].x - 0.5) * 120);
    const poseLabel = Math.abs(yaw) < 12 ? "CENTER" : (yaw > 0 ? `R${yaw}°` : `L${Math.abs(yaw)}°`);
    const fatigue = Math.min(100, Math.round(frown * 55 + avgBlink * 30 + (blinkRate > 28 ? 15 : 0)));

    // V5.5 Enhanced Multi-ROI rPPG (Forehead + Left Cheek + Right Cheek) with Motion & SNR Gate
    const faceMove = (ps.prevFaceX !== null)
      ? Math.hypot((flm[1].x - ps.prevFaceX) * vW, (flm[1].y - ps.prevFaceY) * vH)
      : 0;
    ps.prevFaceX = flm[1].x;
    ps.prevFaceY = flm[1].y;
    ps.motionPx = faceMove;

    const rois = [
      { pt: flm[10], rw: 28, rh: 18, oy: 6 },   // Forehead
      { pt: flm[234], rw: 20, rh: 18, oy: 4 },  // Left cheek
      { pt: flm[454], rw: 20, rh: 18, oy: 4 }   // Right cheek
    ];
    try {
      let gTotal = 0, gCount = 0;
      for (const roi of rois) {
        if (!roi.pt) continue;
        const sx = Math.max(0, Math.min(vW - roi.rw, Math.floor(roi.pt.x * vW - roi.rw * 0.5)));
        const sy = Math.max(0, Math.min(vH - roi.rh, Math.floor(roi.pt.y * vH + roi.oy)));
        bioCtx.drawImage(video, sx, sy, roi.rw, roi.rh, 0, 0, 24, 24);
        const data = bioCtx.getImageData(0, 0, 24, 24).data;
        for (let k = 0; k < data.length; k += 4) {
          const r = data[k], g = data[k + 1], b = data[k + 2];
          // Simple skin-tone / luminance filter to reject dark shadows or saturated highlights
          if (r > 35 && g > 25 && b > 15 && g < 245) {
            gTotal += g;
            gCount++;
          }
        }
      }
      if (gCount > 100 && faceMove < 14) {
        const gAvg = gTotal / gCount;
        ps.pulseBuffer.push({ t: nowMs, g: gAvg });
        while (ps.pulseBuffer.length > 0 && nowMs - ps.pulseBuffer[0].t > 12000) ps.pulseBuffer.shift();
        const est = estimateBpmFromBuffer(ps.pulseBuffer);
        ps.snr = est.snrDb > 0 ? `${est.snrDb.toFixed(1)}dB` : "LOW";
        ps.signalState = est.reason;
        if (est.valid) {
          ps.lastBpm = ps.lastBpm ? Math.round(ps.lastBpm * 0.7 + est.bpm * 0.3) : est.bpm;
          ps.lastBreath = Math.max(10, Math.min(24, Math.round(ps.lastBpm / 4.6)));
        }
        if (i === 0) lastLux = Math.round(gAvg * 1.4);
      } else if (faceMove >= 14) {
        ps.signalState = "MOTION";
        ps.snr = "MOVE";
      }
    } catch (_) {}

    // Mirror Person 1 to main left-column BIO-SCAN card
    if (i === 0) {
      const bpmLabel = (ps.signalState === "LOCKED" && ps.lastBpm)
        ? `~${ps.lastBpm} BPM`
        : (ps.lastBpm ? `~${ps.lastBpm}*` : ps.signalState);
      if ($("bioBpm")) $("bioBpm").textContent = bpmLabel;
      if ($("arBpm")) $("arBpm").textContent = bpmLabel;
      if ($("bioBreath")) $("bioBreath").textContent = ps.lastBreath ? `~${ps.lastBreath} RPM` : "-- RPM";
      if ($("bioEmotion")) $("bioEmotion").textContent = emo;
      if ($("arEmotion")) $("arEmotion").textContent = emo;
      if ($("bioEye")) $("bioEye").textContent = eyeState;
      if ($("bioBlinkRate")) $("bioBlinkRate").textContent = `${blinkRate} /min`;
      if ($("bioFatigue")) $("bioFatigue").textContent = `${fatigue}%`;
      if ($("bioPose")) $("bioPose").textContent = poseLabel;
      if ($("bioLuxSnr")) $("bioLuxSnr").textContent = `${lastLux}lx·${ps.snr}`;
      if ($("bioStressText")) $("bioStressText").textContent = `SIGNAL: ${ps.signalState} (${ps.motionPx.toFixed(1)}px)`;
      if ($("facePopupFoot")) $("facePopupFoot").textContent = `${count} PERSON(S) · ${ps.signalState} · ${ps.lastBpm ? "~" + ps.lastBpm : "--"} BPM`;
    }

    cardsHtml.push(`
      <div class="person-card" style="border-color:${color}66">
        <div class="person-card-head" style="color:${color}">
          <span>PERSON #${i + 1}</span>
          <span>${emo}</span>
        </div>
        <div class="person-grid">
          <div><span>BPM</span><b>${ps.lastBpm ? "~" + ps.lastBpm : "--"}</b></div>
          <div><span>BREATH</span><b>${ps.lastBreath ? "~" + ps.lastBreath : "--"}</b></div>
          <div><span>EYE</span><b>${eyeState}</b></div>
          <div><span>BLINK</span><b>${blinkRate}/m</b></div>
          <div><span>FATIGUE</span><b>${fatigue}%</b></div>
          <div><span>POSE</span><b>${poseLabel}</b></div>
        </div>
      </div>
    `);
  }

  // Throttle DOM updates for Bio Data Popup to keep UI smooth (stability)
  if (nowMs - lastUiRenderAt > 450 && $("bioPopupBody")) {
    lastUiRenderAt = nowMs;
    $("bioPopupBody").innerHTML = cardsHtml.join("");
  }
}

async function startCamera() {
  if (cameraRunning) return;
  unlockSpeech();
  try {
    $("coreStatusText").textContent = "LOADING CAMERA...";
    if (!handLandmarker) await loadHandModel();
    cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 } } });
    const video = $("cameraVideo");
    video.srcObject = cameraStream;
    await video.play();
    cameraRunning = true;
    $("cameraPip").classList.remove("hidden");
    if (bioPopupsVisible) { $("facePopup")?.classList.remove("hidden"); $("handPopup")?.classList.remove("hidden"); }
    if (bioDataPopupVisible) { $("bioDataPopup")?.classList.remove("hidden"); }
    $("cameraBtn").classList.add("active");
    $("camBtnText").textContent = "CAM ON";
    $("camBadge").textContent = "CAM: LIVE";
    $("camBadge").classList.add("on");
    $("jarvisCore").classList.add("cam-active");
    $("sysState").textContent = "SYSTEM: VISION ON";
    $("coreStatusText").textContent = "ONLINE · VISION ON";
    requestAnimationFrame(trackFrame);
  } catch (err) {
    console.error(err);
    $("coreStatusText").textContent = "CAMERA ERROR";
    say("เปิดกล้องไม่ได้ครับ กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์");
  }
}

function stopCamera() {
  cameraRunning = false;
  if (cameraStream) cameraStream.getTracks().forEach(t => t.stop());
  cameraStream = null;
  $("cameraVideo").srcObject = null;
  $("cameraPip").classList.add("hidden");
  $("facePopup")?.classList.add("hidden");
  $("handPopup")?.classList.add("hidden");
  $("bioDataPopup")?.classList.add("hidden");
  $("cameraBtn").classList.remove("active");
  $("camBtnText").textContent = "CAMERA";
  $("camBadge").textContent = "CAM: OFF";
  $("camBadge").classList.remove("on");
  $("jarvisCore").classList.remove("cam-active");
  $("gestureState").textContent = "HAND: NOT DETECTED";
  for (const hs of handStates) { hs.wasPinch = false; hs.pinchFrames = 0; hs.draggedPopup = null; hs.lockX = null; hs.lockY = null; }
  $("airCursor").classList.add("hidden");
  $("airCursor2")?.classList.add("hidden");
  $("sysState").textContent = voiceOn ? "SYSTEM: LISTENING" : "SYSTEM: STANDBY";
  $("coreStatusText").textContent = voiceOn ? "LISTENING..." : "ONLINE · V5.6";
  if ($("bioFaceBadge")) { $("bioFaceBadge").textContent = "FACE: OFF"; $("bioFaceBadge").classList.remove("on"); }
  if ($("bioBpm")) $("bioBpm").textContent = "-- BPM";
  if ($("bioBreath")) $("bioBreath").textContent = "-- RPM";
  if ($("bioEmotion")) $("bioEmotion").textContent = "WAITING";
  if ($("bioEye")) $("bioEye").textContent = "IDLE";
}

function trackFrame() {
  if (!cameraRunning) return;
  const video = $("cameraVideo"), canvas = $("handCanvas"), ctx = canvas.getContext("2d");
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    let result = { landmarks: [] };
    if (handTrackingEnabled && handLandmarker) {
      try { result = handLandmarker.detectForVideo(video, performance.now()); } catch (e) { console.warn("Hand detect skip:", e); }
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    processBiometrics(video, ctx, canvas, performance.now());

    if (result.landmarks?.length) {
      const CLICKABLE_SEL = "button, .vk-key, .vk-top-btn, .core-btn, .pop-btn, .hud-btn, .hud-btn-sm, .qlink-btn, .dock-btn, .scene-tab, .suit-part-btn, .pip-btn, .open-ext-btn";
      const colors = ["#00f5ae", "#ff9e2c"];
      const cursorIds = ["airCursor", "airCursor2"];
      const labelIds = ["cursorLabel", "cursorLabel2"];
      const handsCount = Math.min(result.landmarks.length, 2);
      const statusParts = [];

      for (let h = 0; h < 2; h++) {
        const hs = handStates[h];
        const curEl = $(cursorIds[h]);
        const lblEl = $(labelIds[h]);
        if (h >= handsCount) {
          hs.wasPinch = false; hs.pinchFrames = 0; hs.draggedPopup = null; hs.lockX = null; hs.lockY = null;
          curEl?.classList.add("hidden");
          continue;
        }
        const lm = result.landmarks[h];
        ctx.strokeStyle = colors[h]; ctx.lineWidth = 3;
        const edges = [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[0,17]];
        edges.forEach(e => {
          ctx.beginPath();
          e.forEach((id, i) => {
            const x = lm[id].x * canvas.width, y = lm[id].y * canvas.height;
            i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          });
          ctx.stroke();
        });

        const handScale = Math.max(0.08, Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y));
        const pinchDist = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / handScale;
        const rawPinch = pinchDist < 0.42;
        hs.pinchFrames = rawPinch ? Math.min(4, hs.pinchFrames + 1) : Math.max(0, hs.pinchFrames - 1);
        const isPinch = hs.pinchFrames >= 2;

        const anchorX = (lm[5].x + lm[8].x) * 0.5;
        const anchorY = (lm[5].y + lm[8].y) * 0.5;
        const rawX = (facingMode === "user" ? 1 - anchorX : anchorX) * window.innerWidth;
        const rawY = anchorY * window.innerHeight;

        const frameNow = performance.now();
        const alpha = isPinch ? 0.14 : 0.28;
        if (hs.smoothX === null) {
          hs.smoothX = rawX; hs.smoothY = rawY;
          hs.prevX = rawX; hs.prevY = rawY; hs.prevT = frameNow;
          hs.vx = 0; hs.vy = 0;
        } else {
          hs.smoothX += (rawX - hs.smoothX) * alpha;
          hs.smoothY += (rawY - hs.smoothY) * alpha;
          const dt = Math.max(8, frameNow - (hs.prevT || frameNow));
          const instVx = (hs.smoothX - hs.prevX) / dt;
          const instVy = (hs.smoothY - hs.prevY) / dt;
          hs.vx = hs.vx * 0.55 + instVx * 0.45;
          hs.vy = hs.vy * 0.55 + instVy * 0.45;
          hs.prevX = hs.smoothX; hs.prevY = hs.smoothY; hs.prevT = frameNow;
        }

        let predOffsetX = 0, predOffsetY = 0;
        if (motionPredictEnabled && !isPinch) {
          predOffsetX = Math.max(-MAX_PREDICT_OFFSET, Math.min(MAX_PREDICT_OFFSET, hs.vx * PREDICT_LEAD_MS));
          predOffsetY = Math.max(-MAX_PREDICT_OFFSET, Math.min(MAX_PREDICT_OFFSET, hs.vy * PREDICT_LEAD_MS));
        }
        const predX = Math.max(0, Math.min(window.innerWidth, hs.smoothX + predOffsetX));
        const predY = Math.max(0, Math.min(window.innerHeight, hs.smoothY + predOffsetY));

        if (isPinch && !hs.wasPinch) { hs.lockX = hs.smoothX; hs.lockY = hs.smoothY; }
        else if (!isPinch) { hs.lockX = null; hs.lockY = null; }
        const cx = hs.lockX !== null ? hs.lockX : predX;
        const cy = hs.lockY !== null ? hs.lockY : predY;
        if (curEl) curEl.classList.toggle("predicting", motionPredictEnabled && !isPinch && Math.hypot(predOffsetX, predOffsetY) > 6);

        const gesture = isPinch ? "PINCH" : "TRACK";
        if (curEl) { curEl.classList.remove("hidden"); curEl.style.left = `${cx}px`; curEl.style.top = `${cy}px`; }
        if (lblEl) lblEl.textContent = `H${h + 1} · ${gesture}`;

        const nowMs = performance.now();
        if (isPinch && !hs.wasPinch && nowMs - hs.lastClickAt > 420) {
          hs.lastClickAt = nowMs;
          curEl?.classList.add("clicking");
          setTimeout(() => curEl?.classList.remove("clicking"), 180);

          const hitEl = document.elementFromPoint(cx, cy);
          let targetBtn = hitEl?.closest(CLICKABLE_SEL);
          if (!targetBtn || targetBtn.closest(".air-cursor")) {
            let best = null, bestDist = 78;
            for (const el of document.querySelectorAll(CLICKABLE_SEL)) {
              if (el.closest(".air-cursor")) continue;
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              const d = Math.hypot(cx - (r.left + r.width * 0.5), cy - (r.top + r.height * 0.5));
              if (d < bestDist) { bestDist = d; best = el; }
            }
            targetBtn = best;
          }
          if (targetBtn) {
            targetBtn.focus?.({ preventScroll: true });
            if (typeof targetBtn.click === "function") targetBtn.click();
            else targetBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
            statusParts.push(`M${h + 1}:คลิก ${targetBtn.textContent.trim() || targetBtn.title || "ปุ่ม"}`);
          } else {
            const inputTarget = hitEl?.closest("input, textarea, [contenteditable='true']");
            if (inputTarget) {
              inputTarget.focus?.({ preventScroll: true });
              statusParts.push(`M${h + 1}:โฟกัสช่องพิมพ์`);
            } else {
              statusParts.push(`M${h + 1}:${gesture}`);
            }
          }

          const popHead = document.elementFromPoint(cx, cy)?.closest(".popup-head");
          if (popHead) {
            hs.draggedPopup = popHead.closest(".app-popup");
            if (hs.draggedPopup) {
              bringToFront(hs.draggedPopup);
              const r = hs.draggedPopup.getBoundingClientRect();
              hs.dragOffsetX = cx - r.left; hs.dragOffsetY = cy - r.top;
            }
          }
        } else if (isPinch && hs.draggedPopup) {
          hs.draggedPopup.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, hs.smoothX - hs.dragOffsetX))}px`;
          hs.draggedPopup.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, hs.smoothY - hs.dragOffsetY))}px`;
        } else if (!isPinch) {
          hs.draggedPopup = null;
        }
        hs.wasPinch = isPinch;
      }

      $("gestureState").textContent = handsCount === 2 ? "HAND: DUAL (2)" : (handStates[0].wasPinch ? "HAND: PINCH" : "HAND: TRACKING");
      $("handLabel").textContent = statusParts.length ? statusParts.join(" | ") : `ตรวจพบ ${handsCount} มือ`;

      // Draw dedicated Hand Popup canvas & jitter
      const hCan = $("handOnlyCanvas");
      if (hCan) {
        const hCtx = hCan.getContext("2d");
        hCan.width = canvas.width; hCan.height = canvas.height;
        hCtx.clearRect(0, 0, hCan.width, hCan.height);
        hCtx.drawImage(video, 0, 0, hCan.width, hCan.height);
        const edges = [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[0,17]];
        for (let h = 0; h < handsCount; h++) {
          hCtx.strokeStyle = h === 0 ? "#00f5ae" : "#ff9e2c";
          hCtx.lineWidth = 3;
          edges.forEach(e => {
            hCtx.beginPath();
            e.forEach((id, i) => {
              const x = result.landmarks[h][id].x * hCan.width, y = result.landmarks[h][id].y * hCan.height;
              i ? hCtx.lineTo(x, y) : hCtx.moveTo(x, y);
            });
            hCtx.stroke();
          });
        }
      }
      const hs0 = handStates[0];
      lastJitter = hs0.smoothX !== null ? Math.round(Math.hypot(hs0.smoothX - (hs0.lockX ?? hs0.smoothX), hs0.smoothY - (hs0.lockY ?? hs0.smoothY))) : 0;
      if ($("bioJitter")) $("bioJitter").textContent = `${lastJitter}px`;
      if ($("handPopupFoot")) $("handPopupFoot").textContent = `HANDS: ${handsCount} · JITTER: ${lastJitter}px · PRED: ${motionPredictEnabled ? "ON" : "OFF"}`;

      if (!$("labDrawer").classList.contains("hidden")) {
        const lm0 = result.landmarks[0];
        autoRotate = false;
        targetRotY = (0.5 - lm0[9].x) * 4.5;
        targetRotX = (lm0[9].y - 0.5) * 2.2;
        if (handsCount === 2) {
          const span = Math.hypot(result.landmarks[0][9].x - result.landmarks[1][9].x, result.landmarks[0][9].y - result.landmarks[1][9].y);
          targetZoom = Math.max(0.65, Math.min(1.6, 0.55 + span * 1.6));
        }
      }
    } else {
      $("gestureState").textContent = "HAND: NONE";
      $("handLabel").textContent = "รอการตรวจจับมือ...";
      $("airCursor").classList.add("hidden");
      $("airCursor2")?.classList.add("hidden");
    }
  }
  requestAnimationFrame(trackFrame);
}

// ===== VOICE COMMAND =====
function unlockSpeech() {
  if (!("speechSynthesis" in window) || speechUnlocked) return;
  try { const u = new SpeechSynthesisUtterance(""); u.lang = "th-TH"; speechSynthesis.speak(u); speechUnlocked = true; } catch (_) {}
}

function say(text) {
  $("voiceLog").textContent = text;
  if (!("speechSynthesis" in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const th = speechSynthesis.getVoices().find(v => /th/i.test(v.lang));
    if (th) u.voice = th;
    u.lang = "th-TH"; u.rate = 1.02;
    speechSynthesis.speak(u);
  } catch (_) {}
}

async function handleVoiceCommand(raw) {
  const clean = (raw || "").trim();
  if (!clean) return;
  const t = clean.toLowerCase();
  $("voiceLog").textContent = `“${clean}”`;

  // 1) Fast HUD commands (run immediately without waiting for AI)
  if (/ยูทูป|youtube/.test(t)) { createPopup("youtube"); return say("เปิดยูทูปแล้วครับ"); }
  if (/เฟซ|facebook|เฟส/.test(t)) { createPopup("facebook"); return say("เปิดเฟซบุ๊กแล้วครับ"); }
  if (/ไอจี|instagram|ig/.test(t)) { createPopup("instagram"); return say("เปิดไอจีแล้วครับ"); }
  if (/ติ๊กต็อก|tiktok/.test(t)) { createPopup("tiktok"); return say("เปิดติ๊กต็อกแล้วครับ"); }
  if (/กูเกิล|google/.test(t)) {
    const q = clean.replace(/กูเกิล|google|ค้นหา|หา/gi, "").trim();
    createPopup("google", q);
    return say(q ? `กำลังค้นหา ${q} บนกูเกิลครับ` : "เปิดกูเกิลแล้วครับ");
  }
  if (/โน้ต|note/.test(t)) { createPopup("notes"); return say("เปิดโน้ตแล้วครับ"); }
  if (/ปิดแอป|ปิดป๊อปอัป|ปิดหน้าต่าง/.test(t)) { closeAllPopups(); return say("ปิดป๊อปอัปทั้งหมดแล้วครับ"); }
  if (/เปิดกล้อง/.test(t)) { startCamera(); return say("กำลังเปิดกล้องครับ"); }
  if (/ปิดกล้อง/.test(t)) { stopCamera(); return say("ปิดกล้องแล้วครับ"); }
  if (/เกราะ|ชุด|ไอรอน|iron|suit|3d|สามมิติ|แล็บ/.test(t)) { openLab(); return say("เปิดโรงประกอบชุดเกราะไอรอนแมนแล้วครับ"); }
  // 2) Conversational Online AI via Groq API
  await askGroqAI(clean);
}

function setupVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $("voiceLog").textContent = "เบราว์เซอร์นี้ไม่รองรับ Speech Recognition"; return; }
  recognition = new SR();
  recognition.lang = "th-TH"; recognition.continuous = true; recognition.interimResults = false;
  recognition.onstart = () => {
    voiceOn = true;
    $("micBtn").classList.add("mic-active");
    $("micBtnText").textContent = "MIC ON";
    $("micBadge").textContent = "MIC: LIVE";
    $("micBadge").classList.add("mic-on");
    $("jarvisCore").classList.add("listening");
    $("sysState").textContent = "SYSTEM: LISTENING";
    $("coreStatusText").textContent = "LISTENING...";
  };
  recognition.onresult = e => handleVoiceCommand(e.results[e.results.length - 1][0].transcript);
  recognition.onerror = e => { $("voiceLog").textContent = "Mic error: " + e.error; };
  recognition.onend = () => {
    voiceOn = false;
    $("micBtn").classList.remove("mic-active");
    $("micBtnText").textContent = "MIC";
    $("micBadge").textContent = "MIC: OFF";
    $("micBadge").classList.remove("mic-on");
    $("jarvisCore").classList.remove("listening");
    $("sysState").textContent = cameraRunning ? "SYSTEM: VISION ON" : "SYSTEM: STANDBY";
    $("coreStatusText").textContent = cameraRunning ? "ONLINE · VISION ON" : "ONLINE · V5.6";
  };
}

// ===== V4.7 IRON MAN SUIT ASSEMBLY BAY =====
const SUIT_STORAGE_KEY = "jarvis_suit_v54_state";

const SUIT_MARKS = {
  mk85: { name: "MARK LXXXV", primary: 0xc21f28, accent: 0xf0b840, glow: 0x00e5ff },
  mk3:  { name: "MARK III",   primary: 0xa8121a, accent: 0xd4a028, glow: 0x6beeff },
  mk7:  { name: "MARK VII",   primary: 0xb81d24, accent: 0xe5b74a, glow: 0x00d9ff }
};

const SUIT_PARTS = [
  { id: "chest",       label: "เกราะอก (Chest Plate)",       en: "CHEST",        dep: null },
  { id: "arcReactor",  label: "เตาปฏิกรณ์อาร์ก (Arc Reactor)", en: "ARC REACTOR",  dep: "chest" },
  { id: "helmet",      label: "หมวกเกราะ (Helmet)",           en: "HELMET",       dep: "chest" },
  { id: "leftArm",     label: "แขนซ้าย + รีพัลเซอร์",         en: "LEFT ARM",     dep: "chest" },
  { id: "rightArm",    label: "แขนขวา + รีพัลเซอร์",          en: "RIGHT ARM",    dep: "chest" },
  { id: "belt",        label: "เกราะเอว (Waist/Belt)",        en: "WAIST",        dep: "chest" },
  { id: "leftLeg",     label: "ขาซ้าย + บูสเตอร์",            en: "LEFT LEG",     dep: "belt" },
  { id: "rightLeg",    label: "ขาขวา + บูสเตอร์",             en: "RIGHT LEG",    dep: "belt" }
];

let currentMark = "mk85";
let suitAssembled = {
  chest: true, arcReactor: true, helmet: false,
  leftArm: false, rightArm: false, belt: false,
  leftLeg: false, rightLeg: false
};
const suitMeshes = {};

function loadSuitState() {
  try {
    const raw = localStorage.getItem(SUIT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.mark && SUIT_MARKS[parsed.mark]) currentMark = parsed.mark;
    if (parsed && parsed.assembled && typeof parsed.assembled === "object") {
      SUIT_PARTS.forEach(p => {
        if (typeof parsed.assembled[p.id] === "boolean") suitAssembled[p.id] = parsed.assembled[p.id];
      });
    }
  } catch (_) {}
}

function saveSuitState() {
  try {
    localStorage.setItem(SUIT_STORAGE_KEY, JSON.stringify({ mark: currentMark, assembled: suitAssembled }));
  } catch (_) {}
}

function initLab3D() {
  if (labInitialized) return;
  labInitialized = true;
  loadSuitState();
  const host = $("scene");
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x04101d, 10, 26);
  camera = new THREE.PerspectiveCamera(38, host.clientWidth / Math.max(host.clientHeight, 1), 0.1, 100);
  camera.position.set(0, 1.8, 7.6);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
  renderer.setSize(host.clientWidth, Math.max(host.clientHeight, 1));
  host.appendChild(renderer.domElement);

  scene.add(new THREE.AmbientLight(0x8bdcff, 1.35));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.6);
  keyLight.position.set(5, 8, 6);
  scene.add(keyLight);
  const rimLight = new THREE.PointLight(0x00e5ff, 40, 16);
  rimLight.position.set(-4, 4, -3);
  scene.add(rimLight);

  const grid = new THREE.GridHelper(16, 32, 0x087da2, 0x12405a);
  grid.position.y = -2.45;
  scene.add(grid);

  // Holo platform ring
  const pad = new THREE.Mesh(
    new THREE.TorusGeometry(1.75, 0.04, 12, 64),
    new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.55 })
  );
  pad.rotation.x = Math.PI / 2;
  pad.position.y = -2.42;
  scene.add(pad);

  root = new THREE.Group();
  scene.add(root);
  buildSuitModel();
  renderSuitUI();

  window.addEventListener("resize", () => {
    if (!renderer) return;
    const w = host.clientWidth, h = Math.max(host.clientHeight, 1);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  });
}

function buildSuitModel() {
  if (!root) return;
  while (root.children.length) root.remove(root.children.pop());
  Object.keys(suitMeshes).forEach(k => delete suitMeshes[k]);

  const mk = SUIT_MARKS[currentMark] || SUIT_MARKS.mk85;
  const redMat = new THREE.MeshStandardMaterial({ color: mk.primary, metalness: 0.72, roughness: 0.28 });
  const goldMat = new THREE.MeshStandardMaterial({ color: mk.accent, metalness: 0.85, roughness: 0.22 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a2634, metalness: 0.65, roughness: 0.4 });
  const glowMat = new THREE.MeshStandardMaterial({ color: mk.glow, emissive: mk.glow, emissiveIntensity: 1.8, roughness: 0.15 });
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, wireframe: true, transparent: true, opacity: 0.25 });

  function makePartGroup(id) {
    const g = new THREE.Group();
    g.userData.partId = id;
    root.add(g);
    suitMeshes[id] = g;
    return g;
  }

  // Chest Plate
  const chest = makePartGroup("chest");
  const torso = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.45, 0.85), redMat);
  torso.position.set(0, 0.55, 0);
  chest.add(torso);
  const shoulderL = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), goldMat);
  shoulderL.position.set(-0.98, 1.05, 0);
  chest.add(shoulderL);
  const shoulderR = shoulderL.clone();
  shoulderR.position.x = 0.98;
  chest.add(shoulderR);

  // Arc Reactor
  const arc = makePartGroup("arcReactor");
  const arcRing = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 24), glowMat);
  arcRing.rotation.x = Math.PI / 2;
  arcRing.position.set(0, 0.68, 0.46);
  arc.add(arcRing);

  // Helmet
  const helmet = makePartGroup("helmet");
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.9, 0.82), redMat);
  head.position.set(0, 1.82, 0);
  helmet.add(head);
  const faceplate = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.62, 0.12), goldMat);
  faceplate.position.set(0, 1.78, 0.4);
  helmet.add(faceplate);
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.05), glowMat);
  eyeL.position.set(-0.14, 1.86, 0.47);
  helmet.add(eyeL);
  const eyeR = eyeL.clone();
  eyeR.position.x = 0.14;
  helmet.add(eyeR);

  // Left Arm + Repulsor
  const leftArm = makePartGroup("leftArm");
  const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.18, 1.45, 16), goldMat);
  armL.position.set(-1.12, 0.25, 0);
  leftArm.add(armL);
  const gauntletL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.55, 0.34), redMat);
  gauntletL.position.set(-1.12, -0.58, 0);
  leftArm.add(gauntletL);
  const repL = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 12), glowMat);
  repL.position.set(-1.12, -0.9, 0.06);
  leftArm.add(repL);

  // Right Arm + Repulsor
  const rightArm = makePartGroup("rightArm");
  const armR = armL.clone();
  armR.position.x = 1.12;
  rightArm.add(armR);
  const gauntletR = gauntletL.clone();
  gauntletR.position.x = 1.12;
  rightArm.add(gauntletR);
  const repR = repL.clone();
  repR.position.x = 1.12;
  rightArm.add(repR);

  // Waist / Belt
  const belt = makePartGroup("belt");
  const waist = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.42, 0.72), darkMat);
  waist.position.set(0, -0.35, 0);
  belt.add(waist);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.1), goldMat);
  buckle.position.set(0, -0.35, 0.38);
  belt.add(buckle);

  // Left Leg
  const leftLeg = makePartGroup("leftLeg");
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.65, 0.54), redMat);
  legL.position.set(-0.38, -1.35, 0);
  leftLeg.add(legL);
  const bootL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.28, 0.8), goldMat);
  bootL.position.set(-0.38, -2.25, 0.14);
  leftLeg.add(bootL);

  // Right Leg
  const rightLeg = makePartGroup("rightLeg");
  const legR = legL.clone();
  legR.position.x = 0.38;
  rightLeg.add(legR);
  const bootR = bootL.clone();
  bootR.position.x = 0.38;
  rightLeg.add(bootR);

  // Store wireframe ghost clones for unassembled parts
  SUIT_PARTS.forEach(p => {
    const grp = suitMeshes[p.id];
    grp.traverse(obj => {
      if (obj.isMesh) {
        obj.userData.solidMat = obj.material;
        obj.userData.wireMat = wireMat;
      }
    });
  });

  applySuitVisibility();
}

function applySuitVisibility() {
  SUIT_PARTS.forEach(p => {
    const grp = suitMeshes[p.id];
    if (!grp) return;
    const isOn = !!suitAssembled[p.id];
    grp.traverse(obj => {
      if (obj.isMesh && obj.userData.solidMat) {
        obj.material = isOn ? obj.userData.solidMat : obj.userData.wireMat;
      }
    });
  });
}

function isPartUnlocked(part) {
  return !part.dep || !!suitAssembled[part.dep];
}

function toggleSuitPart(partId) {
  const part = SUIT_PARTS.find(p => p.id === partId);
  if (!part) return;
  if (!suitAssembled[partId] && !isPartUnlocked(part)) {
    say(`กรุณาต่อ ${part.dep} ก่อนครับ`);
    return;
  }
  suitAssembled[partId] = !suitAssembled[partId];
  // Auto-detach dependents if parent removed
  if (!suitAssembled[partId]) {
    SUIT_PARTS.forEach(other => {
      if (other.dep === partId) suitAssembled[other.id] = false;
    });
    if (!suitAssembled.belt) {
      suitAssembled.leftLeg = false;
      suitAssembled.rightLeg = false;
    }
  }
  saveSuitState();
  applySuitVisibility();
  renderSuitUI();
}

function renderSuitUI() {
  const list = $("suitPartsList");
  if (!list) return;
  const doneCount = SUIT_PARTS.filter(p => suitAssembled[p.id]).length;
  const pct = Math.round((doneCount / SUIT_PARTS.length) * 100);
  const mk = SUIT_MARKS[currentMark] || SUIT_MARKS.mk85;

  if ($("sceneTitle")) $("sceneTitle").textContent = `${mk.name} · ${pct}% ASSEMBLED`;
  if ($("suitPctText")) $("suitPctText").textContent = `${pct}%`;
  if ($("suitPctBar")) $("suitPctBar").style.width = `${pct}%`;
  const rem = SUIT_PARTS.length - doneCount;
  if ($("bioSuitRem")) $("bioSuitRem").textContent = `${rem} LEFT`;
  if ($("bioLoad")) $("bioLoad").textContent = `${openPopups.size}W`;

  document.querySelectorAll(".scene-tab[data-mark]").forEach(b => {
    b.classList.toggle("active", b.dataset.mark === currentMark);
  });

  list.innerHTML = "";
  SUIT_PARTS.forEach(p => {
    const assembled = !!suitAssembled[p.id];
    const unlocked = isPartUnlocked(p);
    const btn = document.createElement("button");
    btn.className = "suit-part-btn" + (assembled ? " assembled" : (!unlocked ? " locked" : ""));
    const badge = assembled ? "LOCKED IN" : (unlocked ? "ATTACH" : "WAIT DEP");
    btn.innerHTML = `
      <span class="suit-part-info">
        <b>${p.label}</b>
        <small>${p.dep ? `ต้องต่อ ${p.dep.toUpperCase()} ก่อน` : "ชิ้นส่วนหลัก (Core)"}</small>
      </span>
      <span class="suit-badge">${badge}</span>`;
    btn.addEventListener("click", () => toggleSuitPart(p.id));
    list.appendChild(btn);
  });
}

function openLab() {
  $("labDrawer").classList.remove("hidden");
  initLab3D();
  if (renderer) {
    const host = $("scene");
    renderer.setSize(host.clientWidth, Math.max(host.clientHeight, 1));
  }
}

function animate() {
  requestAnimationFrame(animate);
  if (renderer && !$("labDrawer").classList.contains("hidden")) {
    if (autoRotate) targetRotY += 0.006;
    root.rotation.x += (targetRotX - root.rotation.x) * 0.08;
    root.rotation.y += (targetRotY - root.rotation.y) * 0.08;
    camera.position.lerp(new THREE.Vector3(0, 1.5 * targetZoom, 7.6 * targetZoom), 0.08);
    camera.lookAt(0, -0.1, 0);
    renderer.render(scene, camera);
  }
  frameCount++;
  const now = performance.now();
  if (now - lastFpsTime > 1000) {
    $("fpsText").textContent = "FPS " + frameCount;
    frameCount = 0; lastFpsTime = now;
  }
}

// ===== EVENT BINDINGS =====
document.querySelectorAll("[data-app]").forEach(btn => btn.addEventListener("click", () => createPopup(btn.dataset.app)));
$("cameraBtn").addEventListener("click", () => cameraRunning ? stopCamera() : startCamera());
$("hidePipBtn").addEventListener("click", stopCamera);
$("flipCamBtn").addEventListener("click", () => {
  facingMode = facingMode === "user" ? "environment" : "user";
  if (cameraRunning) { stopCamera(); startCamera(); }
});
$("micBtn").addEventListener("click", () => {
  unlockSpeech();
  if (!recognition) return;
  if (voiceOn) recognition.stop();
  else { try { recognition.start(); } catch (_) {} }
});
$("closeAllPopupsBtn").addEventListener("click", closeAllPopups);
$("toggleLabBtn").addEventListener("click", () => $("labDrawer").classList.contains("hidden") ? openLab() : $("labDrawer").classList.add("hidden"));
$("dockLabBtn").addEventListener("click", () => $("labDrawer").classList.contains("hidden") ? openLab() : $("labDrawer").classList.add("hidden"));
$("closeLabBtn").addEventListener("click", () => $("labDrawer").classList.add("hidden"));
$("resetViewBtn").addEventListener("click", () => { targetRotX = 0; targetRotY = 0; targetZoom = 1; autoRotate = true; });
$("assembleAllBtn")?.addEventListener("click", () => {
  SUIT_PARTS.forEach(p => suitAssembled[p.id] = true);
  saveSuitState(); applySuitVisibility(); renderSuitUI();
  say("ประกอบชุดเกราะครบทุกชิ้นแล้วครับ");
});
$("resetSuitBtn")?.addEventListener("click", () => {
  SUIT_PARTS.forEach(p => suitAssembled[p.id] = false);
  saveSuitState(); applySuitVisibility(); renderSuitUI();
  say("ถอดชิ้นส่วนชุดเกราะทั้งหมดแล้วครับ");
});
document.querySelectorAll(".scene-tab[data-mark]").forEach(b => b.addEventListener("click", () => {
  currentMark = b.dataset.mark;
  saveSuitState();
  buildSuitModel();
  renderSuitUI();
}));

$("quickSearchForm").addEventListener("submit", e => {
  e.preventDefault();
  const q = $("quickSearchInput").value.trim();
  createPopup("google", q);
});


$("pipSizeSm")?.addEventListener("click", () => { $("cameraPip").style.width = "210px"; $("cameraPip").style.height = "168px"; });
$("pipSizeMd")?.addEventListener("click", () => { $("cameraPip").style.width = "280px"; $("cameraPip").style.height = "225px"; });
$("pipSizeLg")?.addEventListener("click", () => { $("cameraPip").style.width = "420px"; $("cameraPip").style.height = "320px"; });
$("toggleFacePopupBtn")?.addEventListener("click", () => $("facePopup")?.classList.add("hidden"));
$("toggleHandPopupBtn")?.addEventListener("click", () => $("handPopup")?.classList.add("hidden"));
$("toggleBioPopupsBtn")?.addEventListener("click", () => {
  bioPopupsVisible = !bioPopupsVisible;
  if (cameraRunning) {
    $("facePopup")?.classList.toggle("hidden", !bioPopupsVisible);
    $("handPopup")?.classList.toggle("hidden", !bioPopupsVisible);
  }
});


function makeDraggable(el) {
  if (!el) return;
  const head = el.querySelector(".pip-head");
  if (!head) return;
  let dragging = false, dx = 0, dy = 0;
  head.addEventListener("pointerdown", e => {
    if (e.target.closest("button")) return;
    dragging = true;
    const r = el.getBoundingClientRect();
    el.style.right = "auto";
    el.style.bottom = "auto";
    el.style.left = `${r.left}px`;
    el.style.top = `${r.top}px`;
    dx = e.clientX - r.left;
    dy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", e => {
    if (!dragging) return;
    const nx = Math.max(4, Math.min(window.innerWidth - 90, e.clientX - dx));
    const ny = Math.max(38, Math.min(window.innerHeight - 44, e.clientY - dy));
    el.style.left = `${nx}px`;
    el.style.top = `${ny}px`;
  });
  head.addEventListener("pointerup", () => { dragging = false; });
}

makeDraggable($("cameraPip"));
makeDraggable($("facePopup"));
makeDraggable($("handPopup"));
makeDraggable($("bioDataPopup"));

$("toggleHandTrackBtn")?.addEventListener("click", () => {
  handTrackingEnabled = !handTrackingEnabled;
  const btn = $("toggleHandTrackBtn");
  if (btn) {
    btn.textContent = handTrackingEnabled ? "HAND: ON" : "HAND: OFF";
    btn.classList.toggle("active-toggle", handTrackingEnabled);
    btn.classList.toggle("off-toggle", !handTrackingEnabled);
  }
  if (!handTrackingEnabled) {
    $("airCursor")?.classList.add("hidden");
    $("airCursor2")?.classList.add("hidden");
    $("gestureState").textContent = "HAND: DISABLED";
    if ($("handPopupFoot")) $("handPopupFoot").textContent = "HAND TRACK: PAUSED";
  }
});

$("toggleBioDataPopupBtn")?.addEventListener("click", () => {
  bioDataPopupVisible = !bioDataPopupVisible;
  $("bioDataPopup")?.classList.toggle("hidden", !bioDataPopupVisible);
});
$("closeBioDataPopupBtn")?.addEventListener("click", () => {
  bioDataPopupVisible = false;
  $("bioDataPopup")?.classList.add("hidden");
});


let transparentMode = false;
function setTransparentMode(on) {
  transparentMode = on;
  document.body.classList.toggle("transparent-mode", on);
  $("arHudOverlay")?.classList.toggle("hidden", !on);
  const btn = $("toggleTransparentModeBtn");
  if (btn) {
    btn.textContent = on ? "EXIT AR" : "AR CLEAR";
    btn.classList.toggle("active-toggle", on);
  }
  if (on && !cameraRunning) {
    startCamera();
  }
}

$("toggleTransparentModeBtn")?.addEventListener("click", () => setTransparentMode(!transparentMode));
$("exitTransparentModeBtn")?.addEventListener("click", () => setTransparentMode(false));


$("togglePredictBtn")?.addEventListener("click", () => {
  motionPredictEnabled = !motionPredictEnabled;
  const btn = $("togglePredictBtn");
  if (btn) {
    btn.textContent = motionPredictEnabled ? "PRED: ON" : "PRED: OFF";
    btn.classList.toggle("active-toggle", motionPredictEnabled);
    btn.classList.toggle("off-toggle", !motionPredictEnabled);
  }
  if (!motionPredictEnabled) {
    $("airCursor")?.classList.remove("predicting");
    $("airCursor2")?.classList.remove("predicting");
  }
});

// Force mobile keyboard focus on inputs & textareas
document.addEventListener("touchend", e => {
  const inp = e.target.closest("input, textarea, [contenteditable='true']");
  if (inp) {
    inp.focus();
  }
}, { passive: true });


// ===== V5.4 ON-SCREEN VIRTUAL KEYBOARD (EN / TH) =====
let vkActiveInput = null;
let vkLang = "en";
let vkShift = false;

const VK_LAYOUTS = {
  en: [
    ["1","2","3","4","5","6","7","8","9","0","⌫"],
    ["q","w","e","r","t","y","u","i","o","p"],
    ["a","s","d","f","g","h","j","k","l"],
    ["SHIFT","z","x","c","v","b","n","m",".","?"],
    ["LANG","SPACE","ENTER"]
  ],
  th: [
    ["ๅ","/","-","ภ","ถ","ุ","ึ","ค","ต","จ","ข","⌫"],
    ["ๆ","ไ","ำ","พ","ะ","ั","ี","ร","น","ย","บ","ล"],
    ["ฟ","ห","ก","ด","เ","้","่","า","ส","ว","ง"],
    ["ผ","ป","แ","อ","ิ","ื","ท","ม","ใ","ฝ"],
    ["LANG","SPACE","ENTER"]
  ]
};

function updateVkTargetLabel() {
  const lbl = $("vkTargetLabel");
  if (!lbl) return;
  if (!vkActiveInput) { lbl.textContent = "NO TARGET"; return; }
  const id = vkActiveInput.id || vkActiveInput.className || "INPUT";
  lbl.textContent = id.toString().toUpperCase().slice(0, 18);
}

function showVirtualKeyboard(targetEl) {
  if (targetEl) {
    vkActiveInput = targetEl;
    updateVkTargetLabel();
  } else if (!vkActiveInput) {
    vkActiveInput = $("quickSearchInput");
    updateVkTargetLabel();
  }
  const vk = $("virtualKeyboard");
  if (vk) vk.classList.remove("hidden");
  renderVirtualKeys();
}

function hideVirtualKeyboard() {
  $("virtualKeyboard")?.classList.add("hidden");
}

function insertVkChar(ch) {
  if (!vkActiveInput) vkActiveInput = $("quickSearchInput");
  if (!vkActiveInput) return;
  const el = vkActiveInput;
  const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
  const end = typeof el.selectionEnd === "number" ? el.selectionEnd : el.value.length;
  el.value = el.value.slice(0, start) + ch + el.value.slice(end);
  const pos = start + ch.length;
  try { el.setSelectionRange(pos, pos); } catch (_) {}
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function handleVkAction(key) {
  if (!vkActiveInput) vkActiveInput = $("quickSearchInput");
  if (key === "LANG") {
    vkLang = vkLang === "en" ? "th" : "en";
    vkShift = false;
    renderVirtualKeys();
    return;
  }
  if (key === "SHIFT") {
    vkShift = !vkShift;
    renderVirtualKeys();
    return;
  }
  if (key === "SPACE") {
    insertVkChar(" ");
    return;
  }
  if (key === "⌫") {
    if (!vkActiveInput) return;
    const el = vkActiveInput;
    const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : el.value.length;
    if (start !== end) {
      el.value = el.value.slice(0, start) + el.value.slice(end);
      try { el.setSelectionRange(start, start); } catch (_) {}
    } else if (start > 0) {
      el.value = el.value.slice(0, start - 1) + el.value.slice(start);
      try { el.setSelectionRange(start - 1, start - 1); } catch (_) {}
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (key === "ENTER") {
    if (!vkActiveInput) return;
    const el = vkActiveInput;
    if (el.tagName === "TEXTAREA") {
      insertVkChar("\n");
      return;
    }
    if (el.id === "quickSearchInput") {
      createPopup("google", el.value.trim());
      hideVirtualKeyboard();
      return;
    }
    if (el.classList.contains("g-in")) {
      el.closest(".popup-toolbar")?.querySelector(".g-go")?.click();
      return;
    }
    if (el.classList.contains("yt-in")) {
      el.closest(".popup-toolbar")?.querySelector(".yt-go")?.click();
      return;
    }
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    return;
  }
  const out = (vkLang === "en" && vkShift) ? key.toUpperCase() : key;
  insertVkChar(out);
  if (vkShift) {
    vkShift = false;
    renderVirtualKeys();
  }
}

function renderVirtualKeys() {
  const host = $("vkKeys");
  if (!host) return;
  const rows = VK_LAYOUTS[vkLang] || VK_LAYOUTS.en;
  host.innerHTML = "";
  rows.forEach(row => {
    const rowEl = document.createElement("div");
    rowEl.className = "vk-row";
    row.forEach(k => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vk-key";
      if (k === "SPACE") {
        btn.classList.add("space");
        btn.textContent = "SPACE";
      } else if (k === "ENTER") {
        btn.classList.add("enter");
        btn.textContent = "GO / ↵";
      } else if (k === "LANG") {
        btn.classList.add("wide");
        btn.textContent = vkLang === "en" ? "ไทย" : "EN";
      } else if (k === "SHIFT") {
        btn.classList.add("wide");
        if (vkShift) btn.classList.add("active-mod");
        btn.textContent = "⇧";
      } else if (k === "⌫") {
        btn.classList.add("wide");
        btn.textContent = "⌫";
      } else {
        btn.textContent = (vkLang === "en" && vkShift) ? k.toUpperCase() : k;
      }
      btn.addEventListener("pointerdown", e => e.preventDefault());
      btn.addEventListener("click", () => handleVkAction(k));
      rowEl.appendChild(btn);
    });
    host.appendChild(rowEl);
  });
}

// Auto-open virtual keyboard on tapping/clicking any input or textarea
document.addEventListener("focusin", e => {
  const inp = e.target.closest("input, textarea");
  if (inp) showVirtualKeyboard(inp);
});
document.addEventListener("touchend", e => {
  const inp = e.target.closest("input, textarea");
  if (inp) showVirtualKeyboard(inp);
}, { passive: true });

$("dockKbBtn")?.addEventListener("click", () => {
  const vk = $("virtualKeyboard");
  if (!vk) return;
  if (vk.classList.contains("hidden")) showVirtualKeyboard(vkActiveInput || $("quickSearchInput"));
  else hideVirtualKeyboard();
});
$("vkHideBtn")?.addEventListener("click", hideVirtualKeyboard);
$("vkLangBtn")?.addEventListener("click", () => handleVkAction("LANG"));
$("vkClearBtn")?.addEventListener("click", () => {
  if (!vkActiveInput) return;
  vkActiveInput.value = "";
  vkActiveInput.dispatchEvent(new Event("input", { bubbles: true }));
});

initHudClock();
setupVoice();
animate();
window.addEventListener("beforeunload", () => { stopCamera(); recognition?.stop(); });


$("groqKeyBtn")?.addEventListener("click", () => {
  const panel = $("groqKeyPanel");
  if (!panel) return;
  const open = panel.style.display === "none";
  panel.style.display = open ? "block" : "none";
  if (open && $("groqKeyInput")) $("groqKeyInput").value = getGroqKey();
});
$("groqKeySaveBtn")?.addEventListener("click", () => {
  const val = ($("groqKeyInput")?.value || "").trim();
  if (!val) {
    localStorage.removeItem(GROQ_KEY_STORAGE);
    $("groqKeyBtn")?.classList.remove("active-toggle");
    if ($("voiceLog")) $("voiceLog").textContent = "ลบ Groq API Key แล้วครับ";
    return;
  }
  localStorage.setItem(GROQ_KEY_STORAGE, val);
  if ($("groqKeyPanel")) $("groqKeyPanel").style.display = "none";
  $("groqKeyBtn")?.classList.add("active-toggle");
  if ($("voiceLog")) $("voiceLog").textContent = "บันทึก Groq API Key แล้ว พร้อมคุยครับ!";
  say("บันทึกคีย์เรียบร้อย พร้อมสนทนาแล้วครับ");
});
if (getGroqKey()) $("groqKeyBtn")?.classList.add("active-toggle");
$("jarvisChatForm")?.addEventListener("submit", e => {
  e.preventDefault();
  const inp = $("jarvisChatInput");
  if (!inp) return;
  const q = inp.value.trim();
  if (!q) return;
  inp.value = "";
  unlockSpeech();
  handleVoiceCommand(q);
});
