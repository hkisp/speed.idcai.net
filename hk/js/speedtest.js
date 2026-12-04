(function (global) {
  "use strict";

  const CONFIG = {
    pingSamples: 13,
    pingTimeoutMs: 2000,
    downloadDurationMs: 10000,
    uploadDurationMs: 10000,
    warmupMs: 1500,
    slidingWindowMs: 800,
    downloadChunkBytes: 64 * 1024 * 1024,
    uploadInitialBytes: 4 * 1024 * 1024,
    uploadMaxBytes: 16 * 1024 * 1024,
    loadedPingGapMs: 250,
    historyStorageKey: "idcai_speed_history_v1",
    unitStorageKey: "idcai_speed_unit_v1",
    streamStorageKey: "idcai_speed_streams_v1",
    durationStorageKey: "idcai_speed_duration_v1",
    maxHistoryItems: 10,
    standalonePingCount: 20,
  };

  const CONNECTIVITY_TARGETS = [
    { id: "cloudflare", url: "https://1.1.1.1/cdn-cgi/trace", sameOrigin: false },
    { id: "google", url: "https://www.gstatic.com/generate_204", sameOrigin: false },
    { id: "github", url: "https://github.com/favicon.ico", sameOrigin: false },
    { id: "quad9", url: "https://quad9.net/favicon.ico", sameOrigin: false },
    { id: "wikipedia", url: "https://www.wikipedia.org/static/favicon/wikipedia.ico", sameOrigin: false },
    { id: "letsencrypt", url: "https://letsencrypt.org/images/letsencrypt-logo-horizontal.svg", sameOrigin: false },
    { id: "ietf", url: "https://www.ietf.org/favicon.ico", sameOrigin: false },
    { id: "kernel", url: "https://www.kernel.org/theme/images/logos/tux.png", sameOrigin: false },
    { id: "tokyo", url: "/api/ping", sameOrigin: true },
  ];

  const SpeedUnits = {
    unit: "Mbps",
    load() {
      try {
        const saved = localStorage.getItem(CONFIG.unitStorageKey);
        if (saved === "MB/s" || saved === "Mbps") this.unit = saved;
      } catch (_err) { /* ignore */ }
    },
    toggle() {
      this.unit = this.unit === "Mbps" ? "MB/s" : "Mbps";
      try { localStorage.setItem(CONFIG.unitStorageKey, this.unit); } catch (_err) { /* ignore */ }
    },
    format(mbps, withUnit) {
      const val = this.unit === "MB/s" ? mbps / 8 : mbps;
      const num = global.formatSpeedNumber(val);
      return withUnit === false ? num : `${num} ${this.unit}`;
    },
  };
  SpeedUnits.load();
  global.SpeedUnits = SpeedUnits;

  const StreamMode = {
    multi: true,
    load() {
      try {
        const saved = localStorage.getItem(CONFIG.streamStorageKey);
        if (saved === "1") this.multi = false;
        if (saved === "4") this.multi = true;
      } catch (_err) { /* ignore */ }
    },
    toggle() {
      this.multi = !this.multi;
      try { localStorage.setItem(CONFIG.streamStorageKey, this.multi ? "4" : "1"); } catch (_err) { /* ignore */ }
    },
    count() { return this.multi ? 4 : 1; },
    label() { return this.multi ? "多線程" : "單線程"; },
  };
  StreamMode.load();

  const DurationMode = {
    options: [5, 10, 15, 20],
    seconds: 10,
    load() {
      try {
        const saved = parseInt(localStorage.getItem(CONFIG.durationStorageKey) || "", 10);
        if (this.options.includes(saved)) this.seconds = saved;
      } catch (_err) { /* ignore */ }
      this.apply();
    },
    cycle() {
      const idx = this.options.indexOf(this.seconds);
      this.seconds = this.options[(idx + 1) % this.options.length];
      try { localStorage.setItem(CONFIG.durationStorageKey, String(this.seconds)); } catch (_err) { /* ignore */ }
      this.apply();
    },
    apply() {
      CONFIG.downloadDurationMs = this.seconds * 1000;
      CONFIG.uploadDurationMs = this.seconds * 1000;
      CONFIG.warmupMs = Math.max(800, Math.min(2000, this.seconds * 150));
    },
    label() { return `${this.seconds} 秒`; },
  };
  DurationMode.load();

  const el = {
    startBtn: document.getElementById("start-btn"),
    goLabel: document.getElementById("go-label"),
    abortBtn: document.getElementById("abort-btn"),
    phaseDetail: document.getElementById("phase-detail"),
    errorBanner: document.getElementById("error-banner"),
    errorText: document.getElementById("error-text"),
    errorPrimaryBtn: document.getElementById("error-primary-btn"),
    errorSecondaryBtn: document.getElementById("error-secondary-btn"),
    errorDismissBtn: document.getElementById("error-dismiss-btn"),
    metricsRow: document.getElementById("metrics-row"),
    resDownload: document.getElementById("res-download"),
    resUpload: document.getElementById("res-upload"),
    resPing: document.getElementById("res-ping"),
    resLoaded: document.getElementById("res-loaded"),
    resLoss: document.getElementById("res-loss"),
    resultCard: document.getElementById("result-card"),
    resultMeta: document.getElementById("result-meta"),
    scoreNumber: document.getElementById("score-number"),
    scoreLabel: document.getElementById("score-label"),
    scoreBadge: document.getElementById("score-badge"),
    streamHint: document.getElementById("stream-hint"),
    cardDownload: document.getElementById("card-download"),
    cardUpload: document.getElementById("card-upload"),
    cardPing: document.getElementById("card-ping"),
    cardJitter: document.getElementById("card-jitter"),
    cardLoadedDown: document.getElementById("card-loaded-down"),
    cardLoadedUp: document.getElementById("card-loaded-up"),
    cardLoadedJitter: document.getElementById("card-loaded-jitter"),
    cardLoss: document.getElementById("card-loss"),
    latencySummaryBadge: document.getElementById("latency-summary-badge"),
    barIdleVal: document.getElementById("bar-idle-val"),
    barIdleNote: document.getElementById("bar-idle-note"),
    barIdleFill: document.getElementById("bar-idle-fill"),
    barDownVal: document.getElementById("bar-down-val"),
    barDownNote: document.getElementById("bar-down-note"),
    barDownFill: document.getElementById("bar-down-fill"),
    barUpVal: document.getElementById("bar-up-val"),
    barUpNote: document.getElementById("bar-up-note"),
    barUpFill: document.getElementById("bar-up-fill"),
    comparisonScope: document.getElementById("comparison-scope"),
    comparisonEmpty: document.getElementById("comparison-empty"),
    comparisonGrid: document.getElementById("comparison-grid"),
    copyBtn: document.getElementById("copy-btn"),
    saveImageBtn: document.getElementById("save-image-btn"),
    retestBtn: document.getElementById("retest-btn"),
    copyFeedback: document.getElementById("copy-feedback"),
    historyToggle: document.getElementById("history-toggle"),
    historyCount: document.getElementById("history-count"),
    historyPanel: document.getElementById("history-panel"),
    historyFeedback: document.getElementById("history-feedback"),
    historyTbody: document.getElementById("history-tbody"),
    historyEmpty: document.getElementById("history-empty"),
    historyTableWrap: document.getElementById("history-table-wrap"),
    exportCsvBtn: document.getElementById("export-csv-btn"),
    clearHistoryBtn: document.getElementById("clear-history-btn"),
    unitToggle: document.getElementById("unit-toggle"),
    unitToggleLabel: document.getElementById("unit-toggle-label"),
    streamToggle: document.getElementById("stream-toggle"),
    streamToggleLabel: document.getElementById("stream-toggle-label"),
    durationToggle: document.getElementById("duration-toggle"),
    durationToggleLabel: document.getElementById("duration-toggle-label"),
    resultCardTitle: document.getElementById("result-card-title"),
    resultFlag: document.getElementById("result-flag"),
    throttleBanner: document.getElementById("throttle-banner"),
    throttleText: document.getElementById("throttle-text"),
    throttleDismissBtn: document.getElementById("throttle-dismiss-btn"),
    visitorIp: document.getElementById("visitor-ip"),
    ipVersion: document.getElementById("ip-version"),
    ipRetryBtn: document.getElementById("ip-retry-btn"),
    ispWrap: document.getElementById("isp-wrap"),
    visitorIsp: document.getElementById("visitor-isp"),
    ispRetryBtn: document.getElementById("isp-retry-btn"),
    nodeDot: document.getElementById("node-dot"),
    nodeStatusText: document.getElementById("node-status-text"),
    reconnectBtn: document.getElementById("reconnect-btn"),
    pingToolBtn: document.getElementById("ping-tool-btn"),
    pingToolStatus: document.getElementById("ping-tool-status"),
    ptMin: document.getElementById("pt-min"),
    ptAvg: document.getElementById("pt-avg"),
    ptMax: document.getElementById("pt-max"),
    ptJitter: document.getElementById("pt-jitter"),
    ptLoss: document.getElementById("pt-loss"),
    ptCount: document.getElementById("pt-count"),
    traceBtn: document.getElementById("trace-btn"),
    traceStatus: document.getElementById("trace-status"),
    traceRecoveryBtn: document.getElementById("trace-recovery-btn"),
    traceWrap: document.getElementById("trace-wrap"),
    traceTbody: document.getElementById("trace-tbody"),
  };

  const gauge = new global.TelemetryGauge();
  const mainPingCurve = new global.LatencyCurve({
    wrap: "ping-graph-wrap",
    canvas: "ping-graph",
  });
  const toolPingCurve = new global.LatencyCurve({
    wrap: "ping-tool-graph-wrap",
    canvas: "ping-tool-graph",
  });

  let running = false;
  let activeAborter = null;
  let activeXhrs = new Set();
  let cachedUploadBuffer = null;
  let lastResult = null;
  let lastPriorHistory = [];   // history list BEFORE current run was prepended
  let visitorInfo = { ip: "", version: "", isp: "", asn: "" };
  let historyOpen = false;
  let pingToolRunning = false;
  let pingToolAborter = null;
  let errorCallbacks = { onPrimary: null, onSecondary: null };
  let traceCooldownTimer = null;
  let traceRecoveryAction = null;
  let testBackgrounded = false;
  let pingToolBackgrounded = false;
  let selectedHistoryTime = null;
  let viewingReplay = false;

  function cacheBust() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function getUploadPayload(byteLength) {
    if (!cachedUploadBuffer || cachedUploadBuffer.byteLength < CONFIG.uploadMaxBytes) {
      const buf = new Uint8Array(CONFIG.uploadMaxBytes);
      let x = 0x9e3779b9;
      const view = new DataView(buf.buffer);
      for (let i = 0; i < buf.byteLength; i += 4) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        view.setUint32(i, x >>> 0, true);
      }
      cachedUploadBuffer = buf;
    }
    return cachedUploadBuffer.subarray(0, byteLength);
  }

  function showError(message, options) {
    const opts = options || {};
    el.errorBanner.dataset.kind = opts.kind || "error";
    el.errorText.textContent = message;
    errorCallbacks.onPrimary = typeof opts.onPrimary === "function" ? opts.onPrimary : null;
    errorCallbacks.onSecondary = typeof opts.onSecondary === "function" ? opts.onSecondary : null;

    if (opts.primaryLabel && errorCallbacks.onPrimary) {
      el.errorPrimaryBtn.textContent = opts.primaryLabel;
      el.errorPrimaryBtn.hidden = false;
    } else {
      el.errorPrimaryBtn.hidden = true;
    }

    if (opts.secondaryLabel && errorCallbacks.onSecondary) {
      el.errorSecondaryBtn.textContent = opts.secondaryLabel;
      el.errorSecondaryBtn.hidden = false;
    } else {
      el.errorSecondaryBtn.hidden = true;
    }

    el.errorBanner.hidden = false;
  }

  function clearError() {
    el.errorBanner.hidden = true;
    el.errorText.textContent = "";
    el.errorPrimaryBtn.hidden = true;
    el.errorSecondaryBtn.hidden = true;
    errorCallbacks.onPrimary = null;
    errorCallbacks.onSecondary = null;
  }

  function pageIsBackgrounded() {
    return document.visibilityState === "hidden" || document.hidden === true;
  }

  function showThrottleBanner(message) {
    if (!el.throttleBanner || !el.throttleText) return;
    el.throttleText.textContent = message;
    el.throttleBanner.hidden = false;
  }

  function hideThrottleBanner() {
    if (!el.throttleBanner) return;
    el.throttleBanner.hidden = true;
    if (el.throttleText) el.throttleText.textContent = "";
  }

  function handleVisibilityChange() {
    const hidden = pageIsBackgrounded();
    if (running) {
      if (hidden) {
        testBackgrounded = true;
        showThrottleBanner("頁面已進入後台。瀏覽器可能限制計時器與網絡調度，測速結果可能偏低或不準確。請回到此標籤頁繼續。");
      } else if (testBackgrounded) {
        showThrottleBanner("已回到前台。本次測速期間頁面曾進入後台，結果可能受影響，建議結束後再測一次。");
      }
    }
    if (pingToolRunning) {
      if (hidden) {
        pingToolBackgrounded = true;
        showThrottleBanner("延遲探測時頁面已進入後台，探測間隔可能被瀏覽器推遲，結果僅供參考。請回到此標籤頁繼續。");
      } else if (pingToolBackgrounded) {
        showThrottleBanner("已回到前台。本次延遲探測期間頁面曾進入後台，結果可能受影響。");
      }
    }
  }

  function formatMs(val) {
    if (!Number.isFinite(val)) return "--";
    return val < 10 ? val.toFixed(2) : val.toFixed(1);
  }
  function formatLoss(pct) {
    if (!Number.isFinite(pct)) return "--";
    if (pct === 0) return "0";
    if (pct < 1) return pct.toFixed(1);
    return String(Math.round(pct));
  }
  function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  function average(values) {
    if (!values.length) return 0;
    return values.reduce((a, b) => a + b, 0) / values.length;
  }
  function calcJitter(samples) {
    if (samples.length < 2) return 0;
    let diffSum = 0;
    for (let i = 1; i < samples.length; i++) diffSum += Math.abs(samples[i] - samples[i - 1]);
    return diffSum / (samples.length - 1);
  }
  function computeSlidingMbps(events, now, testStart) {
    const cutoff = now - CONFIG.slidingWindowMs;
    while (events.length > 0 && events[0].t < cutoff) events.shift();
    let bytes = 0;
    for (let i = 0; i < events.length; i++) bytes += events[i].b;
    const windowSec = Math.max(0.15, Math.min(CONFIG.slidingWindowMs, now - testStart) / 1000);
    return (bytes * 8) / windowSec / 1e6;
  }
  function setDetail(text) { el.phaseDetail.textContent = text; }

  function qualityScore(r) {
    const downPts = Math.max(0, Math.min(30, (Math.log10(Math.max(r.down, 0.1)) / Math.log10(200)) * 30));
    const upPts = Math.max(0, Math.min(20, (Math.log10(Math.max(r.up, 0.1)) / Math.log10(100)) * 20));
    const pingPts = Math.max(0, 20 - (r.ping / 10));
    const jitterPts = Math.max(0, 10 - (r.jitter / 5));
    const lossPts = Math.max(0, 10 - (r.loss / 1));
    const loaded = Number.isFinite(r.loaded) ? r.loaded : r.ping;
    const infl = r.ping > 0 ? loaded / r.ping : 1;
    const loadedPts = Math.max(0, 10 - Math.max(0, infl - 1) * 5);
    return Math.round(Math.max(0, Math.min(100, downPts + upPts + pingPts + jitterPts + lossPts + loadedPts)));
  }
  function scoreGrade(score) {
    if (score >= 90) return { grade: "excellent", label: "優秀" };
    if (score >= 75) return { grade: "good", label: "良好" };
    if (score >= 60) return { grade: "fair", label: "一般" };
    return { grade: "poor", label: "較差" };
  }
  function streamingHint(mbps) {
    if (mbps >= 25) return "按目前下載速率，可滿足 4K 級別媒體播放（單路估算）。";
    if (mbps >= 8) return "按目前下載速率，可滿足 1080p 級別媒體播放（單路估算）。";
    if (mbps >= 3) return "按目前下載速率，可滿足 720p 級別媒體播放（單路估算）。";
    if (mbps >= 1) return "按目前下載速率，可滿足 480p 級別媒體播放（單路估算）。";
    return "目前下載頻寬偏低，高清媒體播放可能卡頓。";
  }

  // ─── Latency Bars ────────────────────────────────────────────────────────────
  function updateLatencyBars(result) {
    const idleMs = result.ping;
    const downMs = result.loadedDown;
    const upMs = result.loadedUp;

    // Use idle as the scale reference; cap at 150% of max for visual clarity
    const vals = [idleMs, downMs, upMs].filter((v) => Number.isFinite(v) && v > 0);
    const maxMs = vals.length ? Math.max(...vals) : 1;
    // Scale: bar 100% = maxMs * 1.1 (breathing room)
    const scale = maxMs * 1.1 || 1;

    function setPct(fillEl, ms) {
      if (Number.isFinite(ms) && ms > 0) {
        fillEl.style.width = Math.min(100, (ms / scale) * 100).toFixed(1) + "%";
      } else {
        fillEl.style.width = "0%";
      }
    }

    // Idle bar
    el.barIdleVal.textContent = Number.isFinite(idleMs) ? `${formatMs(idleMs)} ms` : "--";
    el.barIdleNote.textContent = "基準";
    setPct(el.barIdleFill, idleMs);

    // Download-loaded bar
    if (Number.isFinite(downMs)) {
      el.barDownVal.textContent = `${formatMs(downMs)} ms`;
      const ratio = Number.isFinite(idleMs) && idleMs > 0 ? downMs / idleMs : null;
      el.barDownNote.textContent = ratio !== null
        ? (ratio > 1 ? `↑ ${(ratio - 1).toFixed(1)}× 空閒` : "與空閒相當")
        : "--";
      setPct(el.barDownFill, downMs);
    } else {
      el.barDownVal.textContent = "--";
      el.barDownNote.textContent = "無數據";
      el.barDownFill.style.width = "0%";
    }

    // Upload-loaded bar
    if (Number.isFinite(upMs)) {
      el.barUpVal.textContent = `${formatMs(upMs)} ms`;
      const ratio = Number.isFinite(idleMs) && idleMs > 0 ? upMs / idleMs : null;
      el.barUpNote.textContent = ratio !== null
        ? (ratio > 1 ? `↑ ${(ratio - 1).toFixed(1)}× 空閒` : "與空閒相當")
        : "--";
      setPct(el.barUpFill, upMs);
    } else {
      el.barUpVal.textContent = "--";
      el.barUpNote.textContent = "無數據";
      el.barUpFill.style.width = "0%";
    }

    // Summary badge
    if (Number.isFinite(downMs) && Number.isFinite(idleMs) && idleMs > 0) {
      const worst = Math.max(
        Number.isFinite(downMs) ? downMs : 0,
        Number.isFinite(upMs) ? upMs : 0
      );
      const infl = worst / idleMs;
      if (infl <= 1.2) {
        el.latencySummaryBadge.textContent = "負載影響極小";
        el.latencySummaryBadge.style.color = "var(--good)";
      } else if (infl <= 2.5) {
        el.latencySummaryBadge.textContent = `負載最高升至 ${infl.toFixed(1)}× 空閒`;
        el.latencySummaryBadge.style.color = "var(--warn)";
      } else {
        el.latencySummaryBadge.textContent = `負載顯著升至 ${infl.toFixed(1)}× 空閒`;
        el.latencySummaryBadge.style.color = "var(--danger)";
      }
    } else {
      el.latencySummaryBadge.textContent = "";
    }
  }

  // ─── Comparison Block ────────────────────────────────────────────────────────
  /**
   * @param {object} current   - current test result
   * @param {Array}  priorList - history BEFORE this run was prepended (may be empty)
   */
  function renderComparison(current, priorList) {
    if (!priorList || priorList.length === 0) {
      el.comparisonEmpty.hidden = false;
      el.comparisonGrid.hidden = true;
      el.comparisonGrid.innerHTML = "";
      el.comparisonScope.textContent = "";
      return;
    }

    el.comparisonEmpty.hidden = true;
    el.comparisonGrid.hidden = false;

    const prev = priorList[0]; // most recent prior run
    // average over ALL prior runs
    const avgDown = average(priorList.map((h) => h.down).filter((v) => Number.isFinite(v)));
    const avgUp   = average(priorList.map((h) => h.up).filter((v) => Number.isFinite(v)));
    const avgPing = average(priorList.map((h) => h.ping).filter((v) => Number.isFinite(v)));
    const avgLoss = average(priorList.map((h) => h.loss).filter((v) => Number.isFinite(v)));
    const avgScore = average(priorList.map((h) => h.score).filter((v) => Number.isFinite(v)));

    const scope = priorList.length === 1
      ? "與上次對比"
      : `與上次及近 ${priorList.length} 次均值對比`;
    el.comparisonScope.textContent = scope;

    // Build comparison rows
    const rows = [
      {
        label: "下載",
        cur: current.down,
        last: prev.down,
        avg: avgDown,
        unit: SpeedUnits.unit,
        higherBetter: true,
        fmt: (v) => SpeedUnits.format(v),
      },
      {
        label: "上傳",
        cur: current.up,
        last: prev.up,
        avg: avgUp,
        unit: SpeedUnits.unit,
        higherBetter: true,
        fmt: (v) => SpeedUnits.format(v),
      },
      {
        label: "空閒延遲",
        cur: current.ping,
        last: prev.ping,
        avg: avgPing,
        unit: "ms",
        higherBetter: false,
        fmt: (v) => `${formatMs(v)} ms`,
      },
      {
        label: "丟包",
        cur: current.loss,
        last: prev.loss,
        avg: avgLoss,
        unit: "%",
        higherBetter: false,
        fmt: (v) => `${formatLoss(v)}%`,
      },
      {
        label: "綜合評分",
        cur: current.score,
        last: prev.score,
        avg: avgScore,
        unit: "",
        higherBetter: true,
        fmt: (v) => Number.isFinite(v) ? String(Math.round(v)) : "--",
      },
    ];

    function deltaSign(cur, ref, higherBetter) {
      if (!Number.isFinite(cur) || !Number.isFinite(ref)) return { text: "--", good: null };
      const diff = cur - ref;
      const pct = ref !== 0 ? (diff / Math.abs(ref)) * 100 : 0;
      const isGood = higherBetter ? diff > 0 : diff < 0;
      const isNeutral = Math.abs(pct) < 2;
      const sign = diff > 0 ? "+" : "";
      let text;
      if (Math.abs(diff) < 0.01 || isNeutral) {
        text = "持平";
      } else if (Math.abs(pct) >= 5) {
        text = `${sign}${pct.toFixed(0)}%`;
      } else {
        text = `${sign}${diff.toFixed(1)}`;
      }
      return { text, good: isNeutral ? null : isGood };
    }

    el.comparisonGrid.innerHTML = "";
    for (const row of rows) {
      const dLast = deltaSign(row.cur, row.last, row.higherBetter);
      const hasAvg = priorList.length > 1;
      const dAvg  = hasAvg ? deltaSign(row.cur, row.avg, row.higherBetter) : null;

      const div = document.createElement("div");
      div.className = "cmp-row";

      function chip(delta) {
        if (!delta || delta.text === "--") return `<span class="cmp-delta cmp-delta--neutral">--</span>`;
        const cls = delta.good === true
          ? "cmp-delta cmp-delta--good"
          : delta.good === false
            ? "cmp-delta cmp-delta--bad"
            : "cmp-delta cmp-delta--neutral";
        return `<span class="${cls}">${delta.text}</span>`;
      }

      div.innerHTML = `
        <span class="cmp-label">${row.label}</span>
        <span class="cmp-cur">${row.fmt(row.cur)}</span>
        <span class="cmp-vs">vs 上次 ${chip(dLast)}</span>
        ${hasAvg ? `<span class="cmp-vs">vs 均值 ${chip(dAvg)}</span>` : ""}
      `;
      el.comparisonGrid.appendChild(div);
    }
  }

  // ─── Snapshot URL (shareable, same-origin, hash-encoded) ─────────────────────
  /**
   * Encode a result into a URL hash. Fields stored (no PII required):
   *   d=down, u=up, p=ping, j=jitter, l=loss, ld=loadedDown, lu=loadedUp,
   *   lj=loadedJitter, s=score, t=timestamp, st=streams
   */
  function encodeSnapshot(result) {
    const params = new URLSearchParams();
    function add(k, v) { if (Number.isFinite(v)) params.set(k, String(v)); }
    add("d", result.down);
    add("u", result.up);
    add("p", result.ping);
    add("j", result.jitter);
    add("l", result.loss);
    add("ld", result.loadedDown);
    add("lu", result.loadedUp);
    add("lj", result.loadedJitter);
    add("s", result.score);
    if (result.time) params.set("t", String(result.time));
    if (result.streams) params.set("st", String(result.streams));
    if (Number.isFinite(result.durationSec)) params.set("dur", String(result.durationSec));
    if (result.backgrounded) params.set("bg", "1");
    return "#snap=" + encodeURIComponent(params.toString());
  }

  function decodeSnapshot(hash) {
    const m = hash.match(/[#&]snap=([^&]*)/);
    if (!m) return null;
    try {
      const params = new URLSearchParams(decodeURIComponent(m[1]));
      function num(k) { const v = params.get(k); return v !== null ? parseFloat(v) : NaN; }
      const r = {
        down: num("d"),
        up: num("u"),
        ping: num("p"),
        jitter: num("j"),
        loss: num("l"),
        loadedDown: num("ld"),
        loadedUp: num("lu"),
        loadedJitter: num("lj"),
        score: num("s"),
        time: parseInt(params.get("t") || "0", 10) || Date.now(),
        streams: parseInt(params.get("st") || "4", 10) || 4,
        durationSec: parseInt(params.get("dur") || "", 10) || null,
        backgrounded: params.get("bg") === "1",
      };
      // Basic sanity check
      if (!Number.isFinite(r.down) || !Number.isFinite(r.up) || !Number.isFinite(r.ping)) return null;
      r.loaded = Math.max(
        Number.isFinite(r.loadedDown) ? r.loadedDown : 0,
        Number.isFinite(r.loadedUp) ? r.loadedUp : 0
      ) || NaN;
      return r;
    } catch (_e) { return null; }
  }

  function generateShareUrl(result) {
    return location.origin + location.pathname + encodeSnapshot(result);
  }

  async function copyShareUrl() {
    if (!lastResult) return;
    const url = generateShareUrl(lastResult);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const area = document.createElement("textarea");
        area.value = url;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.left = "-9999px";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      el.copyFeedback.hidden = false;
      el.copyFeedback.textContent = "連結已複製";
      setTimeout(() => { el.copyFeedback.hidden = true; }, 2500);
    } catch (_err) {
      el.copyFeedback.hidden = false;
      el.copyFeedback.textContent = "無法自動複製，請手動複製地址欄";
      setTimeout(() => { el.copyFeedback.hidden = true; }, 3500);
    }
  }

  /** Try to load a snapshot from the URL hash on page load. */
  function maybeLoadSnapshot() {
    const hash = location.hash || "";
    if (!hash.includes("snap=")) return;
    const snap = decodeSnapshot(hash);
    if (!snap) return;
    // Show snapshot result without running a test
    lastPriorHistory = loadHistory();
    lastResult = snap;
    showResults(snap, true);
  }

  // ─── Diagnostic Timings (Resource Timing API) ────────────────────────────────
  function injectDiagnosticsSection() {
    // Inject section into result-card before the result-actions div
    if (document.getElementById("diag-section")) return;
    const resultCard = document.getElementById("result-card");
    const actionsDiv = resultCard.querySelector(".result-actions");
    if (!actionsDiv) return;

    const section = document.createElement("section");
    section.id = "diag-section";
    section.className = "subcard diag-block";
    section.setAttribute("aria-labelledby", "diag-title");
    section.innerHTML = `
      <div class="subcard-head">
        <h3 id="diag-title">診斷計時</h3>
        <span class="subcard-note" id="diag-note">基於瀏覽器 Resource Timing API</span>
      </div>
      <dl class="diag-grid" id="diag-grid">
        <div><dt>連接建立（TCP/TLS）</dt><dd id="diag-connect">--</dd></div>
        <div><dt>TLS 握手</dt><dd id="diag-tls">--</dd></div>
        <div><dt>首字節等待（TTFB）</dt><dd id="diag-ttfb">--</dd></div>
        <div><dt>DNS 解析</dt><dd id="diag-dns">--</dd></div>
        <div><dt>本站首次測速往返（RTT）</dt><dd id="diag-rtt">--</dd></div>
      </dl>
      <p class="diag-caveat">
        註：DNS、TLS 計時僅對本站的第一個連接可見；若連接已快取或被瀏覽器隱藏，對應項顯示"已快取或不可用"。計時為瀏覽器報告值，並非人工產生。
      </p>
    `;
    resultCard.insertBefore(section, actionsDiv);
  }

  async function collectDiagTimings(pingRttMs) {
    injectDiagnosticsSection();

    // Try to find timing for /api/ping (most recent)
    const unavail = "已快取或不可用";
    let connect = unavail, tls = unavail, ttfb = unavail, dns = unavail;

    if (performance && performance.getEntriesByType) {
      const entries = performance.getEntriesByType("resource");
      // Find the first /api/ping that has useful timing
      const pingEntries = entries.filter((e) => e.name && e.name.includes("/api/ping"));
      // Also look for /api/health or any same-origin API call
      const apiEntries = entries.filter((e) =>
        e.name && (e.name.includes("/api/"))
      );
      const all = [...pingEntries, ...apiEntries];

      for (const entry of all) {
        // DNS
        if (entry.domainLookupEnd > entry.domainLookupStart && dns === unavail) {
          const dnsMs = entry.domainLookupEnd - entry.domainLookupStart;
          if (dnsMs > 0) dns = `${dnsMs.toFixed(1)} ms`;
        }
        // TCP connect
        if (entry.connectEnd > entry.connectStart && connect === unavail) {
          const connMs = entry.connectEnd - entry.connectStart;
          if (connMs > 0) connect = `${connMs.toFixed(1)} ms`;
        }
        // TLS
        if (entry.secureConnectionStart > 0 && entry.connectEnd > entry.secureConnectionStart && tls === unavail) {
          const tlsMs = entry.connectEnd - entry.secureConnectionStart;
          if (tlsMs > 0) tls = `${tlsMs.toFixed(1)} ms`;
        }
        // TTFB (requestStart → responseStart)
        if (entry.responseStart > entry.requestStart && ttfb === unavail) {
          const ttfbMs = entry.responseStart - entry.requestStart;
          if (ttfbMs > 0) ttfb = `${ttfbMs.toFixed(1)} ms`;
        }
      }

      // If page itself has timing (navigation)
      if (dns === unavail && performance.getEntriesByType("navigation").length) {
        const nav = performance.getEntriesByType("navigation")[0];
        if (nav.domainLookupEnd > nav.domainLookupStart) {
          const dnsMs = nav.domainLookupEnd - nav.domainLookupStart;
          if (dnsMs > 0) dns = `${dnsMs.toFixed(1)} ms（頁面載入時）`;
        }
        if (nav.connectEnd > nav.connectStart) {
          const connMs = nav.connectEnd - nav.connectStart;
          if (connMs > 0 && connect === unavail) connect = `${connMs.toFixed(1)} ms（頁面載入時）`;
        }
        if (nav.secureConnectionStart > 0 && nav.connectEnd > nav.secureConnectionStart) {
          const tlsMs = nav.connectEnd - nav.secureConnectionStart;
          if (tlsMs > 0 && tls === unavail) tls = `${tlsMs.toFixed(1)} ms（頁面載入時）`;
        }
      }
    }

    // Do a fresh /api/ping and capture its Resource Timing entry
    // We fire it and then read the timing entry
    let freshRtt = pingRttMs;
    if (Number.isFinite(pingRttMs)) {
      freshRtt = pingRttMs;
    }

    const diagConnect = document.getElementById("diag-connect");
    const diagTls     = document.getElementById("diag-tls");
    const diagTtfb    = document.getElementById("diag-ttfb");
    const diagDns     = document.getElementById("diag-dns");
    const diagRtt     = document.getElementById("diag-rtt");

    if (diagConnect) diagConnect.textContent = connect;
    if (diagTls)     diagTls.textContent     = tls !== unavail ? tls : "未使用 TLS（本站通過 HTTPS 代理）";
    if (diagTtfb)    diagTtfb.textContent    = ttfb;
    if (diagDns)     diagDns.textContent     = dns;
    if (diagRtt)     diagRtt.textContent     = Number.isFinite(freshRtt)
      ? `${formatMs(freshRtt)} ms（本次測速空閒延遲中位值）`
      : unavail;
  }

  // ─── updateSpeedLabels ───────────────────────────────────────────────────────
  function updateSpeedLabels() {
    el.unitToggleLabel.textContent = SpeedUnits.unit;
    el.streamToggleLabel.textContent = StreamMode.label();
    if (el.durationToggleLabel) el.durationToggleLabel.textContent = DurationMode.label();
    el.unitToggle.setAttribute("aria-label", `切換速率單位，目前為 ${SpeedUnits.unit}`);
    el.streamToggle.setAttribute("aria-label", `切換單線程或多線程測速，目前為 ${StreamMode.label()}`);
    if (el.durationToggle) {
      el.durationToggle.setAttribute("aria-label", `切換下載與上傳測速時長，目前為 ${DurationMode.label()}`);
    }
    document.querySelectorAll(".unit-speed").forEach((node) => { node.textContent = SpeedUnits.unit; });
    if (lastResult) {
      applyResultNumbers(lastResult);
      renderComparison(lastResult, lastPriorHistory);
    }
    gauge.refreshUnit();
    renderHistory(!historyOpen);
  }

  function networkLabel() {
    if (visitorInfo.isp && visitorInfo.asn) {
      return `${visitorInfo.isp}（${visitorInfo.asn}）`;
    }
    return visitorInfo.isp || visitorInfo.asn || "";
  }

  function renderVisitorNetwork() {
    if (!el.ispWrap || !el.visitorIsp) return;
    el.ispWrap.hidden = false;
    const label = networkLabel();
    if (label) {
      el.visitorIsp.textContent = label;
      if (el.ispRetryBtn) el.ispRetryBtn.hidden = true;
    } else {
      el.visitorIsp.textContent = "未知";
      if (el.ispRetryBtn) el.ispRetryBtn.hidden = false;
    }
  }

  async function fetchVisitorIp() {
    el.ipRetryBtn.disabled = true;
    if (el.ispRetryBtn) el.ispRetryBtn.disabled = true;
    if (el.ispWrap && el.visitorIsp) {
      el.ispWrap.hidden = false;
      el.visitorIsp.textContent = "檢測中…";
      if (el.ispRetryBtn) el.ispRetryBtn.hidden = true;
    }
    try {
      const res = await fetch(`/api/ip?_=${cacheBust()}`, {
        cache: "no-store",
        signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.ip) {
        visitorInfo.ip = data.ip;
        visitorInfo.version = data.ip_version || "";
        visitorInfo.isp = data.isp || "";
        visitorInfo.asn = data.asn || "";
        el.visitorIp.textContent = data.ip;
        el.ipVersion.textContent = data.ip_version || "";
        el.ipRetryBtn.hidden = true;
        renderVisitorNetwork();
        return true;
      }
      throw new Error("no ip");
    } catch (_err) {
      el.visitorIp.textContent = "未能取得";
      el.ipVersion.textContent = "";
      el.ipRetryBtn.hidden = false;
      visitorInfo.ip = "";
      visitorInfo.version = "";
      visitorInfo.isp = "";
      visitorInfo.asn = "";
      renderVisitorNetwork();
      return false;
    } finally {
      el.ipRetryBtn.disabled = false;
      if (el.ispRetryBtn) el.ispRetryBtn.disabled = false;
    }
  }

  async function checkNodeHealth(quiet) {
    try {
      const res = await fetch(`/api/health?_=${cacheBust()}`, {
        cache: "no-store",
        signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.ok) {
        el.nodeDot.className = "node-dot";
        el.nodeStatusText.textContent = "目前測速點：東京";
        return true;
      }
      throw new Error("invalid health payload");
    } catch (_err) {
      el.nodeDot.className = "node-dot node-dot--err";
      el.nodeStatusText.textContent = "目前測速點：東京（節點異常）";
      if (!quiet && !running) {
        showError("無法連接東京測速節點（/api/health 無響應或返回異常），請檢查節點狀態後重試。", {
          kind: "error",
          primaryLabel: "重試連接",
          onPrimary: retryAllConnections,
        });
      }
      return false;
    }
  }

  async function retryAllConnections() {
    clearError();
    el.nodeDot.className = "node-dot node-dot--warn";
    el.nodeStatusText.textContent = "目前測速點：東京（檢測中…）";
    const [healthy] = await Promise.all([checkNodeHealth(true), fetchVisitorIp()]);
    if (healthy) {
      clearError();
      runConnectivityTests();
    } else {
      showError("東京測速後端仍不可達（/api/health 檢查失敗），請確認後端服務已運行後再次重試。", {
        kind: "error",
        primaryLabel: "再次重試",
        onPrimary: retryAllConnections,
      });
    }
  }

  function setChip(id, text, state) {
    const rttEl = document.getElementById(`rtt-${id}`);
    const chip = document.querySelector(`.chip[data-target="${id}"]`);
    if (rttEl) rttEl.textContent = text;
    if (chip) chip.dataset.state = state || "";
  }

  async function measureOneRtt(target, signal) {
    const url = target.sameOrigin
      ? `${target.url}?_=${cacheBust()}`
      : `${target.url}${target.url.includes("?") ? "&" : "?"}_=${cacheBust()}`;
    const t0 = performance.now();
    const timeout = AbortSignal.timeout ? AbortSignal.timeout(3000) : undefined;
    const signals = [signal, timeout].filter(Boolean);
    const ctrl = signals.length ? (AbortSignal.any ? AbortSignal.any(signals) : timeout || signal) : undefined;
    await fetch(url, {
      method: "GET",
      cache: "no-store",
      mode: target.sameOrigin ? "same-origin" : "no-cors",
      credentials: "omit",
      signal: ctrl,
    });
    return performance.now() - t0;
  }

  async function probeTarget(target, signal) {
    const samples = [];
    setChip(target.id, "探測中", "wait");
    for (let i = 0; i < 4; i++) {
      if (signal && signal.aborted) return;
      try {
        const rtt = await measureOneRtt(target, signal);
        if (i > 0) samples.push(rtt);
        if (samples.length) setChip(target.id, `${formatMs(median(samples))} ms`, "ok");
      } catch (_err) {
        if (i > 0) samples.push(null);
      }
    }
    const valid = samples.filter((v) => Number.isFinite(v));
    if (!valid.length) {
      setChip(target.id, "超時", "fail");
      return;
    }
    setChip(target.id, `${formatMs(median(valid))} ms`, "ok");
  }

  let connectivityAborter = null;
  function runConnectivityTests() {
    if (connectivityAborter) connectivityAborter.abort();
    connectivityAborter = new AbortController();
    const { signal } = connectivityAborter;
    CONNECTIVITY_TARGETS.forEach((target) => { probeTarget(target, signal); });
  }

  function combinedSignal(signal, timeoutMs) {
    const timeout = AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
    if (timeout && AbortSignal.any) return AbortSignal.any([signal, timeout]);
    return timeout || signal;
  }

  async function pingOnce(signal, timeoutMs) {
    const t0 = performance.now();
    const res = await fetch(`/api/ping?_=${cacheBust()}`, {
      method: "GET",
      cache: "no-store",
      signal: combinedSignal(signal, timeoutMs || CONFIG.pingTimeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.json();
    return performance.now() - t0;
  }

  async function collectLoadedPings(signal, durationMs, phase) {
    const samples = [];
    const deadline = performance.now() + durationMs;
    const curvePhase = phase === "up" ? "up" : "down";
    while (performance.now() < deadline && !signal.aborted) {
      try {
        const rtt = await pingOnce(signal, CONFIG.pingTimeoutMs);
        samples.push(rtt);
        mainPingCurve.add(rtt, curvePhase, false);
        const loaded = median(samples);
        el.resLoaded.textContent = formatMs(loaded);
      } catch (err) {
        if (err && err.name === "AbortError" && signal.aborted) break;
        mainPingCurve.add(CONFIG.pingTimeoutMs, curvePhase, true);
      }
      const remain = deadline - performance.now();
      if (remain <= 0) break;
      await new Promise((r) => setTimeout(r, Math.min(CONFIG.loadedPingGapMs, remain)));
    }
    return samples;
  }

  async function runPingPhase(signal) {
    gauge.setMode("ping", "測延遲");
    setDetail("正在進行空閒往返延遲探測…");
    const samples = [];
    let attempts = 0;
    let failures = 0;
    let warmupDone = false;
    while (attempts < CONFIG.pingSamples) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      attempts += 1;
      try {
        const rtt = await pingOnce(signal);
        mainPingCurve.add(rtt, "idle", false);
        if (!warmupDone) {
          warmupDone = true;
          gauge.setValue(rtt);
          gauge.setProgress(attempts / CONFIG.pingSamples);
          setDetail(`連接預熱完成 (${formatMs(rtt)} ms)，採集空閒延遲…`);
          continue;
        }
        samples.push(rtt);
        gauge.setValue(rtt);
        gauge.setProgress(attempts / CONFIG.pingSamples);
        el.resPing.textContent = formatMs(median(samples));
        setDetail(`空閒延遲採樣 ${samples.length}/${CONFIG.pingSamples - 1} · 目前 ${formatMs(rtt)} ms`);
      } catch (err) {
        if (err && err.name === "AbortError" && signal.aborted) throw err;
        failures += 1;
        mainPingCurve.add(CONFIG.pingTimeoutMs, "idle", true);
        gauge.setProgress(attempts / CONFIG.pingSamples);
        el.resLoss.textContent = formatLoss((failures / attempts) * 100);
        setDetail(`第 ${attempts} 次探測未響應，繼續採集…`);
      }
    }
    if (!samples.length) throw new Error("延遲探測全部失敗，請檢查與東京節點的連接後重試。");
    const pingMs = median(samples);
    const jitterMs = calcJitter(samples);
    const lossPct = (failures / attempts) * 100;
    el.resPing.textContent = formatMs(pingMs);
    el.resLoss.textContent = formatLoss(lossPct);
    return { pingMs, jitterMs, lossPct };
  }

  async function runDownloadPhase(signal) {
    const workersN = StreamMode.count();
    gauge.setMode("download", "測下載");
    setDetail(`正在使用 ${workersN} 路併發測量下行頻寬，並採集負載延遲…`);
    const startTime = performance.now();
    const warmupEnd = startTime + CONFIG.warmupMs;
    const deadline = startTime + CONFIG.downloadDurationMs;
    const slidingEvents = [];
    let totalBytes = 0;
    let measuredBytes = 0;
    let lastByteAt = startTime;
    let workerErrors = 0;
    const phaseController = new AbortController();
    const onParentAbort = () => phaseController.abort();
    signal.addEventListener("abort", onParentAbort, { once: true });
    const timer = setTimeout(() => phaseController.abort(), CONFIG.downloadDurationMs);
    const uiInterval = setInterval(() => {
      const now = performance.now();
      const liveMbps = computeSlidingMbps(slidingEvents, now, startTime);
      gauge.setValue(liveMbps, true);
      gauge.setProgress(Math.min(1, (now - startTime) / CONFIG.downloadDurationMs));
      el.resDownload.textContent = SpeedUnits.format(liveMbps, false);
    }, 120);

    async function worker() {
      while (!phaseController.signal.aborted && performance.now() < deadline) {
        try {
          const url = `/api/download?bytes=${CONFIG.downloadChunkBytes}&_=${cacheBust()}`;
          const res = await fetch(url, { method: "GET", cache: "no-store", signal: phaseController.signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          if (!res.body) {
            const buf = await res.arrayBuffer();
            const now = performance.now();
            totalBytes += buf.byteLength;
            lastByteAt = now;
            slidingEvents.push({ t: now, b: buf.byteLength });
            if (now >= warmupEnd) measuredBytes += buf.byteLength;
            continue;
          }
          const reader = res.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              const now = performance.now();
              const len = value.byteLength;
              totalBytes += len;
              lastByteAt = now;
              slidingEvents.push({ t: now, b: len });
              if (now >= warmupEnd) measuredBytes += len;
            }
            if (performance.now() >= deadline) {
              try { await reader.cancel(); } catch (_e) { /* ignore */ }
              break;
            }
          }
        } catch (err) {
          if (err && err.name === "AbortError") break;
          workerErrors++;
          if (workerErrors >= workersN * 2) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    }

    const loadedPromise = collectLoadedPings(phaseController.signal, CONFIG.downloadDurationMs, "down");
    try {
      await Promise.all([
        Promise.all(Array.from({ length: workersN }, () => worker())),
        loadedPromise,
      ]);
    } finally {
      clearTimeout(timer);
      clearInterval(uiInterval);
      signal.removeEventListener("abort", onParentAbort);
      if (!phaseController.signal.aborted) phaseController.abort();
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (totalBytes <= 0) throw new Error("下載測速未能接收到有效數據，請檢查網絡或後端服務狀態。");
    const endTime = Math.min(deadline, Math.max(lastByteAt, performance.now()));
    let finalMbps;
    if (measuredBytes > 0 && endTime > warmupEnd + 200) {
      finalMbps = (measuredBytes * 8) / ((endTime - warmupEnd) / 1000) / 1e6;
    } else {
      finalMbps = (totalBytes * 8) / (Math.max(0.1, (endTime - startTime) / 1000)) / 1e6;
    }
    const loadedSamples = await loadedPromise;
    gauge.setValue(finalMbps, true);
    gauge.setProgress(1);
    el.resDownload.textContent = SpeedUnits.format(finalMbps, false);
    return { mbps: finalMbps, loadedSamples };
  }

  async function runUploadPhase(signal) {
    const workersN = StreamMode.count();
    gauge.setMode("upload", "測上傳");
    setDetail(`正在使用 ${workersN} 路上行測量，並採集負載延遲…`);
    const startTime = performance.now();
    const warmupEnd = startTime + CONFIG.warmupMs;
    const deadline = startTime + CONFIG.uploadDurationMs;
    const slidingEvents = [];
    let totalBytes = 0;
    let measuredBytes = 0;
    let lastByteAt = startTime;
    let phaseAborted = false;
    let workerErrors = 0;
    const abortAllXhrs = () => {
      phaseAborted = true;
      for (const xhr of activeXhrs) {
        try { xhr.abort(); } catch (_e) { /* ignore */ }
      }
      activeXhrs.clear();
    };
    const loadedController = new AbortController();
    const onParentAbort = () => { abortAllXhrs(); loadedController.abort(); };
    signal.addEventListener("abort", onParentAbort, { once: true });
    const timer = setTimeout(() => onParentAbort(), CONFIG.uploadDurationMs);
    const uiInterval = setInterval(() => {
      const now = performance.now();
      const liveMbps = computeSlidingMbps(slidingEvents, now, startTime);
      gauge.setValue(liveMbps, true);
      gauge.setProgress(Math.min(1, (now - startTime) / CONFIG.uploadDurationMs));
      el.resUpload.textContent = SpeedUnits.format(liveMbps, false);
    }, 120);

    function sendSingleUpload(chunkSize) {
      return new Promise((resolve, reject) => {
        if (phaseAborted || signal.aborted || performance.now() >= deadline) {
          resolve({ elapsed: 0, aborted: true });
          return;
        }
        const xhr = new XMLHttpRequest();
        activeXhrs.add(xhr);
        let lastLoaded = 0;
        const reqStart = performance.now();
        const payload = getUploadPayload(chunkSize);
        xhr.open("POST", `/api/upload?_=${cacheBust()}`, true);
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.upload.onprogress = (evt) => {
          if (phaseAborted || signal.aborted) return;
          const delta = evt.loaded - lastLoaded;
          if (delta > 0) {
            lastLoaded = evt.loaded;
            const now = performance.now();
            totalBytes += delta;
            lastByteAt = now;
            slidingEvents.push({ t: now, b: delta });
            if (now >= warmupEnd) measuredBytes += delta;
          }
        };
        xhr.onload = () => {
          activeXhrs.delete(xhr);
          if (xhr.status >= 200 && xhr.status < 300) {
            if (!phaseAborted && !signal.aborted && lastLoaded < chunkSize) {
              const remainder = chunkSize - lastLoaded;
              const now = performance.now();
              lastLoaded = chunkSize;
              totalBytes += remainder;
              lastByteAt = now;
              slidingEvents.push({ t: now, b: remainder });
              if (now >= warmupEnd) measuredBytes += remainder;
            }
            resolve({ elapsed: performance.now() - reqStart, aborted: false });
          } else reject(new Error(`HTTP ${xhr.status}`));
        };
        xhr.onerror = () => { activeXhrs.delete(xhr); reject(new Error("network error")); };
        xhr.onabort = () => { activeXhrs.delete(xhr); resolve({ elapsed: performance.now() - reqStart, aborted: true }); };
        xhr.send(payload);
      });
    }

    async function worker() {
      let chunkSize = CONFIG.uploadInitialBytes;
      while (!phaseAborted && !signal.aborted && performance.now() < deadline) {
        try {
          const res = await sendSingleUpload(chunkSize);
          if (res.aborted) break;
          if (res.elapsed > 0 && res.elapsed < 600 && chunkSize < CONFIG.uploadMaxBytes) {
            chunkSize = Math.min(CONFIG.uploadMaxBytes, chunkSize * 2);
          }
        } catch (_err) {
          if (phaseAborted || signal.aborted) break;
          workerErrors++;
          if (workerErrors >= workersN * 2) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    }

    const loadedPromise = collectLoadedPings(loadedController.signal, CONFIG.uploadDurationMs, "up");
    try {
      await Promise.all([
        Promise.all(Array.from({ length: workersN }, () => worker())),
        loadedPromise,
      ]);
    } finally {
      clearTimeout(timer);
      clearInterval(uiInterval);
      signal.removeEventListener("abort", onParentAbort);
      if (!loadedController.signal.aborted) loadedController.abort();
      activeXhrs.clear();
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (totalBytes <= 0) throw new Error("上傳測速未能發送有效數據，請檢查網絡或伺服器接收限制。");
    const endTime = Math.min(deadline, Math.max(lastByteAt, performance.now()));
    let finalMbps;
    if (measuredBytes > 0 && endTime > warmupEnd + 200) {
      finalMbps = (measuredBytes * 8) / ((endTime - warmupEnd) / 1000) / 1e6;
    } else {
      finalMbps = (totalBytes * 8) / (Math.max(0.1, (endTime - startTime) / 1000)) / 1e6;
    }
    const loadedSamples = await loadedPromise;
    gauge.setValue(finalMbps, true);
    gauge.setProgress(1);
    el.resUpload.textContent = SpeedUnits.format(finalMbps, false);
    return { mbps: finalMbps, loadedSamples };
  }

  // ─── History ─────────────────────────────────────────────────────────────────
  function loadHistory() {
    try {
      const raw = localStorage.getItem(CONFIG.historyStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) { return []; }
  }
  function slimHistoryEntry(item, keepSeries) {
    if (keepSeries) return item;
    const copy = Object.assign({}, item);
    delete copy.pingSeries;
    delete copy.throughputSeries;
    return copy;
  }

  function saveHistory(entry) {
    try {
      const items = loadHistory();
      items.unshift(entry);
      if (items.length > CONFIG.maxHistoryItems) items.length = CONFIG.maxHistoryItems;
      const persist = (list) => {
        localStorage.setItem(CONFIG.historyStorageKey, JSON.stringify(list));
      };
      try {
        persist(items);
      } catch (_quota) {
        try {
          persist(items.map((it, idx) => slimHistoryEntry(it, idx < 3)));
        } catch (_quota2) {
          persist(items.map((it) => slimHistoryEntry(it, false)));
        }
      }
    } catch (_err) { /* ignore */ }
  }
  function formatTime(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  function renderHistory(silent) {
    const items = loadHistory();
    // Update history count badge
    if (items.length > 0) {
      el.historyCount.textContent = String(items.length);
      el.historyCount.hidden = false;
    } else {
      el.historyCount.hidden = true;
    }
    if (!historyOpen && silent) return;
    if (!items.length) {
      el.historyEmpty.hidden = false;
      el.historyTableWrap.hidden = true;
      el.historyTbody.innerHTML = "";
      return;
    }
    el.historyEmpty.hidden = true;
    el.historyTableWrap.hidden = false;
    el.historyTbody.innerHTML = "";
    for (const item of items) {
      const tr = document.createElement("tr");
      tr.className = "history-row";
      tr.tabIndex = 0;
      tr.dataset.time = String(item.time);
      if (selectedHistoryTime === item.time) tr.classList.add("is-active");
      const loaded = Number.isFinite(item.loaded) ? item.loaded : item.loadedDown;
      const when = formatTime(item.time);
      tr.setAttribute("aria-label", `回看 ${when} 的測速結果`);
      const cells = [
        when,
        `${formatMs(item.ping)} ms`,
        Number.isFinite(loaded) ? `${formatMs(loaded)} ms` : "--",
        `${formatLoss(item.loss || 0)}%`,
        SpeedUnits.format(item.down),
        SpeedUnits.format(item.up),
        Number.isFinite(item.score) ? String(item.score) : "--",
      ];
      cells.forEach((text) => {
        const td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      });
      const actionTd = document.createElement("td");
      const replayBtn = document.createElement("button");
      replayBtn.type = "button";
      replayBtn.className = "btn-replay";
      replayBtn.textContent = "回看";
      replayBtn.setAttribute("aria-label", `回看 ${when} 的測速結果`);
      replayBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        replayHistoryItem(item);
      });
      actionTd.appendChild(replayBtn);
      tr.appendChild(actionTd);
      tr.addEventListener("click", () => replayHistoryItem(item));
      tr.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          replayHistoryItem(item);
        }
      });
      el.historyTbody.appendChild(tr);
    }
  }

  function replayHistoryItem(item) {
    if (!item) return;
    if (running) {
      if (!historyOpen) {
        historyOpen = true;
        el.historyPanel.hidden = false;
        el.historyToggle.setAttribute("aria-expanded", "true");
        renderHistory();
      }
      showHistoryFeedback("請先結束目前測速再回看");
      return;
    }
    selectedHistoryTime = item.time;
    viewingReplay = true;
    lastPriorHistory = loadHistory().filter((it) => it.time !== item.time);
    showResults(item, true, { replay: true });
    renderHistory();
    if (el.resultCard && el.resultCard.scrollIntoView) {
      el.resultCard.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    showHistoryFeedback("已載入該次測速結果");
  }

  function applyStoredCurves(result) {
    if (result && Array.isArray(result.pingSeries) && result.pingSeries.length) {
      mainPingCurve.load(result.pingSeries);
    } else {
      mainPingCurve.reset();
    }
    if (result && Array.isArray(result.throughputSeries) && result.throughputSeries.length) {
      gauge.loadSparkline(result.throughputSeries);
    } else if (viewingReplay || !running) {
      gauge.clearSparkline();
      if (gauge.graphWrap) gauge.graphWrap.hidden = true;
    }
  }

  // ─── CSV Export ──────────────────────────────────────────────────────────────
  function exportCsv() {
    const items = loadHistory();
    if (!items.length) {
      showHistoryFeedback("暫無歷史記錄可匯出");
      return;
    }

    const unit = SpeedUnits.unit;
    const headers = [
      "時間", "時間戳(ms)",
      `下載(${unit})`, `上傳(${unit})`,
      "空閒延遲(ms)", "空閒抖動(ms)",
      "下載負載延遲(ms)", "上傳負載延遲(ms)", "負載抖動(ms)",
      "丟包(%)", "綜合評分", "線程數", "測速時長(秒)", "曾進入後台",
    ];

    function csvVal(v) {
      if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return "";
      const s = String(v);
      if (s.includes(",") || s.includes('"') || s.includes("\n")) return `"${s.replace(/"/g, '""')}"`;
      return s;
    }

    function speedVal(mbps) {
      if (!Number.isFinite(mbps)) return "";
      return unit === "MB/s" ? (mbps / 8).toFixed(3) : mbps.toFixed(2);
    }

    const lines = [headers.join(",")];
    for (const item of items) {
      const row = [
        formatTime(item.time),
        item.time,
        speedVal(item.down),
        speedVal(item.up),
        Number.isFinite(item.ping) ? item.ping.toFixed(2) : "",
        Number.isFinite(item.jitter) ? item.jitter.toFixed(2) : "",
        Number.isFinite(item.loadedDown) ? item.loadedDown.toFixed(2) : "",
        Number.isFinite(item.loadedUp) ? item.loadedUp.toFixed(2) : "",
        Number.isFinite(item.loadedJitter) ? item.loadedJitter.toFixed(2) : "",
        Number.isFinite(item.loss) ? item.loss.toFixed(1) : "",
        Number.isFinite(item.score) ? item.score : "",
        item.streams || "",
        Number.isFinite(item.durationSec) ? item.durationSec : "",
        item.backgrounded ? "是" : "否",
      ];
      lines.push(row.map(csvVal).join(","));
    }

    const csvContent = "\uFEFF" + lines.join("\r\n"); // BOM for Excel
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `idcai-tokyo-speedtest-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showHistoryFeedback(`已匯出 ${items.length} 條記錄`);
  }

  function showHistoryFeedback(text) {
    el.historyFeedback.textContent = text;
    el.historyFeedback.hidden = false;
    setTimeout(() => { el.historyFeedback.hidden = true; }, 2500);
  }

  // ─── Result display ──────────────────────────────────────────────────────────
  function applyResultNumbers(result) {
    el.resDownload.textContent = SpeedUnits.format(result.down, false);
    el.resUpload.textContent = SpeedUnits.format(result.up, false);
    el.resPing.textContent = formatMs(result.ping);
    el.resLoaded.textContent = formatMs(result.loaded);
    el.resLoss.textContent = formatLoss(result.loss);
    el.cardDownload.textContent = SpeedUnits.format(result.down, false);
    el.cardUpload.textContent = SpeedUnits.format(result.up, false);
    el.cardPing.textContent = formatMs(result.ping);
    el.cardJitter.textContent = formatMs(result.jitter);
    el.cardLoadedDown.textContent = formatMs(result.loadedDown);
    el.cardLoadedUp.textContent = formatMs(result.loadedUp);
    el.cardLoadedJitter.textContent = formatMs(result.loadedJitter);
    el.cardLoss.textContent = formatLoss(result.loss);
  }

  /**
   * @param {object}  result    - test result object
   * @param {boolean} isSnapshot - true when restoring from URL hash (no live test ran)
   */
  function showResults(result, isSnapshot, extras) {
    const opts = extras || {};
    const isReplay = !!opts.replay;
    viewingReplay = isReplay;
    lastResult = result;
    applyResultNumbers(result);
    const grade = scoreGrade(result.score);
    el.scoreNumber.textContent = String(result.score);
    el.scoreLabel.textContent = grade.label;
    el.scoreBadge.dataset.grade = grade.grade;
    if (el.resultCardTitle) {
      el.resultCardTitle.textContent = isReplay ? "歷史測速結果" : (isSnapshot ? "結果快照" : "本次測速結果");
    }

    const bits = [
      isReplay ? "（歷史回看）" : (isSnapshot ? "（結果快照）" : null),
      `完成於 ${formatTime(result.time)}`,
      "測速點：東京",
      visitorInfo.ip && !isSnapshot ? `IP：${visitorInfo.ip}` : null,
      visitorInfo.version && !isSnapshot ? visitorInfo.version : null,
      !isSnapshot && networkLabel() ? networkLabel() : null,
      `${result.streams || StreamMode.count()} 線程`,
      Number.isFinite(result.durationSec) ? `下載/上傳各 ${result.durationSec} 秒` : null,
    ].filter(Boolean);
    el.resultMeta.textContent = bits.join(" · ");
    el.streamHint.textContent = streamingHint(result.down);

    if (el.resultFlag) {
      const flags = [];
      if (isReplay) flags.push("正在回看本機歷史記錄，未重新佔用頻寬。");
      if (result.backgrounded) flags.push("本次測速期間頁面曾進入後台，瀏覽器可能已限速，結果僅供參考。");
      el.resultFlag.textContent = flags.join(" ");
      el.resultFlag.hidden = flags.length === 0;
      el.resultFlag.classList.toggle("result-flag--warn", !!result.backgrounded);
      el.resultFlag.classList.toggle("result-flag--replay", isReplay && !result.backgrounded);
    }

    el.metricsRow.hidden = false;
    el.resultCard.hidden = false;
    el.copyFeedback.hidden = true;

    // Update latency bars
    updateLatencyBars(result);

    // Render comparison vs prior history
    renderComparison(result, lastPriorHistory);

    // Share button — inject if not already present
    injectShareButton();

    if (isReplay || isSnapshot) {
      applyStoredCurves(result);
    } else if (result.pingSeries && result.pingSeries.length) {
      mainPingCurve.load(result.pingSeries);
    }

    if (!isSnapshot) {
      setDetail(`測試完成 · 綜合評分 ${result.score}（${grade.label}）`);
      // Push snapshot URL to history state (no reload)
      const snapUrl = generateShareUrl(result);
      try {
        history.replaceState(null, "", snapUrl);
      } catch (_e) { /* ignore */ }
      // Collect diagnostic timings
      collectDiagTimings(result.ping);
    } else {
      setDetail(isReplay ? "正在回看本機歷史記錄" : "正在顯示歷史快照結果");
      injectDiagnosticsSection(); // ensure section exists
      const diagRtt = document.getElementById("diag-rtt");
      if (diagRtt) diagRtt.textContent = `${formatMs(result.ping)} ms（${isReplay ? "歷史回看" : "快照值"}）`;
    }
  }

  function injectShareButton() {
    if (document.getElementById("share-btn")) return;
    const actionsDiv = el.resultCard.querySelector(".result-actions");
    if (!actionsDiv) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-copy";
    btn.id = "share-btn";
    btn.textContent = "分享結果連結";
    btn.addEventListener("click", copyShareUrl);
    // Insert before retest button
    const retestBtn = actionsDiv.querySelector("#retest-btn");
    actionsDiv.insertBefore(btn, retestBtn || null);
  }

  function resultsText(result) {
    const grade = scoreGrade(result.score);
    return [
      "IDCai Tokyo speedtest",
      "節點：東京",
      `時間：${formatTime(result.time)}`,
      visitorInfo.ip ? `客户端 IP：${visitorInfo.ip}${visitorInfo.version ? "（" + visitorInfo.version + "）" : ""}` : null,
      networkLabel() ? `網絡：${networkLabel()}` : null,
      `模式：${result.streams || StreamMode.count()} 線程`,
      Number.isFinite(result.durationSec) ? `測速時長：下載/上傳各 ${result.durationSec} 秒` : null,
      result.backgrounded ? "説明：測速期間頁面曾進入後台，結果僅供參考" : null,
      `下載：${SpeedUnits.format(result.down)}`,
      `上傳：${SpeedUnits.format(result.up)}`,
      `空閒延遲：${formatMs(result.ping)} ms（抖動 ${formatMs(result.jitter)} ms）`,
      `下載負載延遲：${formatMs(result.loadedDown)} ms`,
      `上傳負載延遲：${formatMs(result.loadedUp)} ms`,
      `負載抖動：${formatMs(result.loadedJitter)} ms`,
      `丟包：${formatLoss(result.loss)}%`,
      `綜合評分：${result.score}（${grade.label}）`,
      streamingHint(result.down),
    ].filter(Boolean).join("\n");
  }

  async function copyResults() {
    if (!lastResult) return;
    const text = resultsText(lastResult);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.left = "-9999px";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      el.copyFeedback.hidden = false;
      el.copyFeedback.textContent = "已複製";
      setTimeout(() => { el.copyFeedback.hidden = true; }, 2000);
    } catch (_err) {
      el.copyFeedback.hidden = false;
      el.copyFeedback.textContent = "複製失敗，請手動選擇文字";
    }
  }

  function saveResultImage() {
    if (!lastResult) return;
    const r = lastResult;
    const grade = scoreGrade(r.score);
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 675;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#1D2133";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const g = ctx.createRadialGradient(200, 0, 40, 200, 0, 500);
    g.addColorStop(0, "rgba(0, 215, 237, 0.18)");
    g.addColorStop(1, "rgba(0, 215, 237, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#00E2D0";
    ctx.font = "600 28px sans-serif";
    ctx.fillText("IDCai", 64, 72);
    ctx.fillStyle = "#F4F7FB";
    ctx.font = "700 48px sans-serif";
    ctx.fillText("Tokyo speedtest", 64, 130);
    ctx.fillStyle = "#9AA3B8";
    ctx.font = "24px sans-serif";
    ctx.fillText(el.resultMeta.textContent || "節點位於東京", 64, 174);

    ctx.fillStyle = "#00E2D0";
    ctx.font = "700 92px monospace";
    ctx.fillText(String(r.score), 920, 130);
    ctx.fillStyle = "#9AA3B8";
    ctx.font = "24px sans-serif";
    ctx.fillText(grade.label, 930, 168);

    const cells = [
      ["下載", SpeedUnits.format(r.down)],
      ["上傳", SpeedUnits.format(r.up)],
      ["空閒延遲", `${formatMs(r.ping)} ms`],
      ["負載延遲", `${formatMs(r.loaded)} ms`],
      ["抖動", `${formatMs(r.jitter)} ms`],
      ["丟包", `${formatLoss(r.loss)}%`],
    ];
    cells.forEach((cell, i) => {
      const x = 64 + (i % 3) * 360;
      const y = 240 + Math.floor(i / 3) * 160;
      ctx.fillStyle = "rgba(38, 43, 64, 0.9)";
      ctx.fillRect(x, y, 330, 130);
      ctx.fillStyle = "#9AA3B8";
      ctx.font = "22px sans-serif";
      ctx.fillText(cell[0], x + 24, y + 42);
      ctx.fillStyle = "#F4F7FB";
      ctx.font = "700 40px monospace";
      ctx.fillText(cell[1], x + 24, y + 96);
    });
    ctx.fillStyle = "#00E2D0";
    ctx.font = "22px sans-serif";
    ctx.fillText(streamingHint(r.down), 64, 620);
    ctx.fillStyle = "#6E7690";
    ctx.font = "18px sans-serif";
    ctx.fillText("IDCai 數據中心人工智能 · 節點位於東京", 64, 652);

    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `idcai-tokyo-speedtest-${r.time}.png`;
    a.click();
  }

  function resetMetrics() {
    ["resDownload", "resUpload", "resPing", "resLoaded", "resLoss"].forEach((k) => {
      el[k].textContent = "--";
    });
  }

  async function startSpeedTest() {
    if (running) return;
    running = true;
    viewingReplay = false;
    selectedHistoryTime = null;
    testBackgrounded = false;
    hideThrottleBanner();
    clearError();
    resetMetrics();
    if (el.resultFlag) {
      el.resultFlag.hidden = true;
      el.resultFlag.textContent = "";
    }
    if (el.resultCardTitle) el.resultCardTitle.textContent = "本次測速結果";
    // Capture history BEFORE this run
    lastPriorHistory = loadHistory();
    lastResult = null;
    el.metricsRow.hidden = false;
    el.resultCard.hidden = true;
    el.startBtn.disabled = true;
    el.startBtn.setAttribute("aria-label", "測速進行中");
    el.abortBtn.hidden = false;
    if (el.durationToggle) el.durationToggle.disabled = true;
    gauge.reset();
    gauge.clearSparkline();
    mainPingCurve.start(performance.now());
    if (pageIsBackgrounded()) {
      testBackgrounded = true;
      showThrottleBanner("測速開始時頁面不在前台。瀏覽器可能限制計時器與網絡調度，結果可能偏低或不準確。請回到此標籤頁繼續。");
    }

    // Clear snapshot from URL while testing
    try {
      if (location.hash.includes("snap=")) history.replaceState(null, "", location.pathname);
    } catch (_e) { /* ignore */ }

    activeAborter = new AbortController();
    const { signal } = activeAborter;

    try {
      el.nodeDot.className = "node-dot";
      el.nodeStatusText.textContent = "目前測速點：東京（測試中）";

      const idle = await runPingPhase(signal);
      const down = await runDownloadPhase(signal);
      const up = await runUploadPhase(signal);

      const loadedDown = down.loadedSamples.length ? median(down.loadedSamples) : NaN;
      const loadedUp = up.loadedSamples.length ? median(up.loadedSamples) : NaN;
      const loadedCombined = [loadedDown, loadedUp].filter((v) => Number.isFinite(v));
      const loaded = loadedCombined.length ? Math.max(...loadedCombined) : NaN;
      const loadedJitter = calcJitter([...(down.loadedSamples || []), ...(up.loadedSamples || [])]);

      const entry = {
        time: Date.now(),
        ping: Number(idle.pingMs.toFixed(2)),
        jitter: Number(idle.jitterMs.toFixed(2)),
        loss: Number(idle.lossPct.toFixed(1)),
        down: Number(down.mbps.toFixed(2)),
        up: Number(up.mbps.toFixed(2)),
        loadedDown: Number.isFinite(loadedDown) ? Number(loadedDown.toFixed(2)) : null,
        loadedUp: Number.isFinite(loadedUp) ? Number(loadedUp.toFixed(2)) : null,
        loaded: Number.isFinite(loaded) ? Number(loaded.toFixed(2)) : null,
        loadedJitter: Number(loadedJitter.toFixed(2)),
        streams: StreamMode.count(),
        durationSec: DurationMode.seconds,
        backgrounded: !!testBackgrounded,
        pingSeries: mainPingCurve.snapshot(),
        throughputSeries: gauge.getSparkline(),
      };
      entry.score = qualityScore(entry);

      gauge.setMode("done");
      gauge.setProgress(1);
      el.nodeDot.className = "node-dot";
      el.nodeStatusText.textContent = "目前測速點：東京";
      showResults(entry, false);
      saveHistory(entry);
      renderHistory(true);
    } catch (err) {
      if (err && err.name === "AbortError") {
        setDetail("測速已由用户手動終止");
        gauge.reset();
        mainPingCurve.reset();
        hideThrottleBanner();
        el.metricsRow.hidden = true;
        el.nodeDot.className = "node-dot";
        el.nodeStatusText.textContent = "目前測速點：東京";
      } else {
        const msg = err && err.message ? err.message : "測速過程中發生未知網絡錯誤，請稍後重試。";
        setDetail("未能完成全部測速步驟");
        el.nodeDot.className = "node-dot node-dot--err";
        el.nodeStatusText.textContent = "目前測速點：東京（連接異常）";
        showError(msg, {
          kind: "error",
          primaryLabel: "重新測速",
          onPrimary: () => { clearError(); startSpeedTest(); },
          secondaryLabel: "檢查連接",
          onSecondary: retryAllConnections,
        });
        gauge.setMode("idle");
        if (el.goLabel) {
          el.goLabel.hidden = false;
          el.goLabel.textContent = "重新測速";
        }
      }
    } finally {
      running = false;
      activeAborter = null;
      el.startBtn.disabled = false;
      el.startBtn.setAttribute("aria-label", "開始測速");
      el.abortBtn.hidden = true;
      if (el.durationToggle) el.durationToggle.disabled = false;
    }
  }

  function abortSpeedTest() {
    if (!running || !activeAborter) return;
    activeAborter.abort();
    for (const xhr of activeXhrs) {
      try { xhr.abort(); } catch (_e) { /* ignore */ }
    }
  }

  async function runStandalonePing() {
    if (pingToolRunning) {
      if (pingToolAborter) pingToolAborter.abort();
      return;
    }
    pingToolRunning = true;
    pingToolAborter = new AbortController();
    const { signal } = pingToolAborter;
    el.pingToolBtn.textContent = "停止探測";
    el.pingToolStatus.textContent = "探測中…";
    el.pingToolStatus.hidden = false;
    pingToolBackgrounded = false;
    toolPingCurve.start(performance.now());
    const samples = [];
    let attempts = 0;
    let failures = 0;
    try {
      while (attempts < CONFIG.standalonePingCount && !signal.aborted) {
        attempts += 1;
        try {
          const rtt = await pingOnce(signal, CONFIG.pingTimeoutMs);
          samples.push(rtt);
          toolPingCurve.add(rtt, "idle", false);
        } catch (err) {
          if (err && err.name === "AbortError") break;
          failures += 1;
          toolPingCurve.add(CONFIG.pingTimeoutMs, "idle", true);
        }
        el.ptMin.textContent = samples.length ? `${formatMs(Math.min(...samples))} ms` : "--";
        el.ptAvg.textContent = samples.length ? `${formatMs(average(samples))} ms` : "--";
        el.ptMax.textContent = samples.length ? `${formatMs(Math.max(...samples))} ms` : "--";
        el.ptJitter.textContent = samples.length >= 2 ? `${formatMs(calcJitter(samples))} ms` : "--";
        el.ptLoss.textContent = `${formatLoss((failures / attempts) * 100)}%`;
        el.ptCount.textContent = `${samples.length}/${attempts}`;
        el.pingToolStatus.textContent = `探測中… (${attempts}/${CONFIG.standalonePingCount})`;
      }
    } finally {
      pingToolRunning = false;
      pingToolAborter = null;
      el.pingToolBtn.textContent = "開始探測";
      let status = samples.length ? `完成 ${samples.length} 次探測` : "已停止";
      if (pingToolBackgrounded) status += "（探測期間頁面曾進入後台，結果可能受影響）";
      el.pingToolStatus.textContent = status;
    }
  }

  // 後端路由追蹤錯誤訊息為簡體中文；在繁體版轉為香港繁體用字，未知訊息保持原樣。
  function localizeBackendError(msg) {
    if (typeof msg !== "string" || !msg) return msg;
    const exact = {
      "无法对当前地址发起路由追踪（非公网地址）": "無法對目前地址發起路由追蹤（非公網地址）",
      "已有路由追踪在进行，请稍后再试": "已有路由追蹤在進行，請稍後再試",
      "无效地址": "無效地址",
      "本节点暂无公网 IPv6，无法发起 IPv6 路由追踪": "本節點暫無公網 IPv6，無法發起 IPv6 路由追蹤",
      "路由追踪超时": "路由追蹤超時",
      "traceroute 失败": "traceroute 失敗",
    };
    if (exact[msg]) return exact[msg];
    let m = msg.match(/^请求过于频繁，请 (\d+) 秒后再试$/);
    if (m) return `請求過於頻繁，請 ${m[1]} 秒後再試`;
    const prefix = "无法启动 traceroute：";
    if (msg.startsWith(prefix)) return "無法啟動 traceroute：" + msg.slice(prefix.length);
    return msg;
  }

  async function runTraceroute() {
    el.traceBtn.disabled = true;
    el.traceRecoveryBtn.hidden = true;
    traceRecoveryAction = null;
    el.traceStatus.textContent = "正在從東京節點追蹤到您的公網 IP…";
    el.traceWrap.hidden = true;
    el.traceTbody.innerHTML = "";
    try {
      const res = await fetch(`/api/traceroute?_=${cacheBust()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const errMsg = (data && data.error && localizeBackendError(data.error)) || `追蹤失敗（${res.status}）`;
        el.traceStatus.textContent = errMsg;
        // 429: show retry after cooldown
        if (res.status === 429 && data.retry_after) {
          const wait = data.retry_after;
          el.traceStatus.textContent = `${errMsg} — ${wait} 秒後可重試`;
          if (traceCooldownTimer) clearTimeout(traceCooldownTimer);
          traceRecoveryAction = runTraceroute;
          traceCooldownTimer = setTimeout(() => {
            el.traceRecoveryBtn.hidden = false;
          }, wait * 1000);
        } else {
          traceRecoveryAction = runTraceroute;
          el.traceRecoveryBtn.hidden = false;
        }
        return;
      }
      el.traceStatus.textContent = `目標 ${data.target} · 從東京發出，共 ${data.hops.length} 跳`;
      data.hops.forEach((hop) => {
        const tr = document.createElement("tr");
        const cells = [
          String(hop.ttl),
          hop.ip || "*",
          hop.rtt_ms != null ? `${formatMs(hop.rtt_ms)} ms` : "*",
        ];
        cells.forEach((text) => {
          const td = document.createElement("td");
          td.textContent = text;
          tr.appendChild(td);
        });
        el.traceTbody.appendChild(tr);
      });
      el.traceWrap.hidden = false;
    } catch (_err) {
      el.traceStatus.textContent = "路由追蹤請求失敗，請稍後重試。";
      traceRecoveryAction = runTraceroute;
      el.traceRecoveryBtn.hidden = false;
    } finally {
      el.traceBtn.disabled = false;
    }
  }

  // ─── Event Listeners ─────────────────────────────────────────────────────────
  el.startBtn.addEventListener("click", startSpeedTest);
  el.retestBtn.addEventListener("click", () => {
    // Clear snapshot from URL on retest
    try {
      if (location.hash.includes("snap=")) history.replaceState(null, "", location.pathname);
    } catch (_e) { /* ignore */ }
    startSpeedTest();
  });
  el.abortBtn.addEventListener("click", abortSpeedTest);
  el.copyBtn.addEventListener("click", copyResults);
  el.saveImageBtn.addEventListener("click", saveResultImage);

  // Error action buttons
  el.errorPrimaryBtn.addEventListener("click", () => {
    if (typeof errorCallbacks.onPrimary === "function") errorCallbacks.onPrimary();
  });
  el.errorSecondaryBtn.addEventListener("click", () => {
    if (typeof errorCallbacks.onSecondary === "function") errorCallbacks.onSecondary();
  });
  el.errorDismissBtn.addEventListener("click", clearError);

  // IP retry button
  el.ipRetryBtn.addEventListener("click", fetchVisitorIp);
  if (el.ispRetryBtn) el.ispRetryBtn.addEventListener("click", fetchVisitorIp);

  // Traceroute recovery button
  el.traceRecoveryBtn.addEventListener("click", () => {
    el.traceRecoveryBtn.hidden = true;
    if (typeof traceRecoveryAction === "function") traceRecoveryAction();
  });

  el.unitToggle.addEventListener("click", () => { SpeedUnits.toggle(); updateSpeedLabels(); });
  el.streamToggle.addEventListener("click", () => { StreamMode.toggle(); updateSpeedLabels(); });
  if (el.durationToggle) {
    el.durationToggle.addEventListener("click", () => {
      if (running) return;
      DurationMode.cycle();
      updateSpeedLabels();
    });
  }
  if (el.throttleDismissBtn) {
    el.throttleDismissBtn.addEventListener("click", hideThrottleBanner);
  }
  document.addEventListener("visibilitychange", handleVisibilityChange);
  el.historyToggle.addEventListener("click", () => {
    historyOpen = !historyOpen;
    el.historyPanel.hidden = !historyOpen;
    el.historyToggle.setAttribute("aria-expanded", String(historyOpen));
    if (historyOpen) renderHistory();
  });
  el.clearHistoryBtn.addEventListener("click", () => {
    try { localStorage.removeItem(CONFIG.historyStorageKey); } catch (_err) { /* ignore */ }
    selectedHistoryTime = null;
    renderHistory();
    showHistoryFeedback("已清空所有本機記錄");
  });
  el.exportCsvBtn.addEventListener("click", exportCsv);
  el.reconnectBtn.addEventListener("click", runConnectivityTests);
  el.pingToolBtn.addEventListener("click", runStandalonePing);
  el.traceBtn.addEventListener("click", runTraceroute);

  // ─── Init ────────────────────────────────────────────────────────────────────
  updateSpeedLabels();
  renderHistory(true);
  fetchVisitorIp();
  checkNodeHealth();
  runConnectivityTests();
  maybeLoadSnapshot();

})(window);
