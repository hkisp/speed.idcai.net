(function (global) {
  "use strict";

  const RING_RADIUS = 98;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  function formatNumber(val) {
    if (!Number.isFinite(val) || val < 0) return "0.0";
    if (val >= 1000) return val.toFixed(0);
    return val.toFixed(1);
  }

  class TelemetryGauge {
    constructor() {
      this.stage = document.getElementById("go-stage");
      this.progressArc = document.getElementById("go-progress");
      this.goLabel = document.getElementById("go-label");
      this.goReadout = document.getElementById("go-readout");
      this.goValue = document.getElementById("go-value");
      this.goUnit = document.getElementById("go-unit");
      this.goPhase = document.getElementById("go-phase");
      this.graphWrap = document.getElementById("graph-wrap");
      this.canvas = document.getElementById("throughput-graph");
      this.ctx = this.canvas ? this.canvas.getContext("2d") : null;

      this.arcLength = RING_CIRCUMFERENCE;
      if (this.progressArc) {
        this.progressArc.style.strokeDasharray = `${this.arcLength} ${this.arcLength}`;
        this.progressArc.style.strokeDashoffset = `${this.arcLength}`;
      }

      this.currentFraction = 0;
      this.targetFraction = 0;
      this.displayValue = 0;
      this.targetValue = 0;
      this.mode = "idle";
      this.unit = "Mbps";
      this.rafId = null;
      this.sparklinePoints = [];
      this.maxSparkPoints = 120;
      this._resizeCanvas();
      window.addEventListener("resize", () => this._resizeCanvas());
    }

    _resizeCanvas() {
      if (!this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this._drawSparkline();
    }

    setMode(mode, caption) {
      this.mode = mode;
      if (this.stage) {
        this.stage.classList.toggle("is-running", mode === "ping" || mode === "download" || mode === "upload");
        this.stage.classList.toggle("is-done", mode === "done");
      }

      const testing = mode === "ping" || mode === "download" || mode === "upload";
      if (this.goLabel) this.goLabel.hidden = testing;
      if (this.goReadout) this.goReadout.hidden = !testing;
      if (this.graphWrap) {
        this.graphWrap.hidden = !(mode === "download" || mode === "upload" || (mode === "done" && this.sparklinePoints.length > 2));
      }

      if (mode === "ping") {
        this.unit = "ms";
        if (this.goPhase) this.goPhase.textContent = caption || "Ping";
      } else if (mode === "download") {
        this.unit = global.SpeedUnits ? global.SpeedUnits.unit : "Mbps";
        if (this.goPhase) this.goPhase.textContent = caption || "Download";
      } else if (mode === "upload") {
        this.unit = global.SpeedUnits ? global.SpeedUnits.unit : "Mbps";
        if (this.goPhase) this.goPhase.textContent = caption || "Upload";
      } else if (mode === "done") {
        if (this.goLabel) {
          this.goLabel.hidden = false;
          this.goLabel.textContent = "Test again";
        }
        if (this.goReadout) this.goReadout.hidden = true;
      } else {
        if (this.goLabel) {
          this.goLabel.hidden = false;
          this.goLabel.textContent = "Start";
        }
        if (this.goReadout) this.goReadout.hidden = true;
        if (this.graphWrap) this.graphWrap.hidden = true;
      }
      this._syncUnitLabel();
    }

    _syncUnitLabel() {
      if (!this.goUnit) return;
      this.goUnit.textContent = this.unit;
    }

    refreshUnit() {
      if (this.mode === "download" || this.mode === "upload" || this.mode === "done") {
        this.unit = global.SpeedUnits ? global.SpeedUnits.unit : "Mbps";
        this._syncUnitLabel();
        this._applyVisuals();
        this._drawSparkline();
      }
    }

    setCaption(caption) {
      if (this.goPhase && caption) this.goPhase.textContent = caption;
    }

    setValue(val, pushSparkline) {
      const safeVal = Number.isFinite(val) && val >= 0 ? val : 0;
      this.targetValue = safeVal;
      if (pushSparkline && (this.mode === "download" || this.mode === "upload")) {
        this.sparklinePoints.push({ v: safeVal, mode: this.mode });
        if (this.sparklinePoints.length > this.maxSparkPoints) this.sparklinePoints.shift();
        this._drawSparkline();
      }
      this._ensureLoop();
    }

    setProgress(fraction) {
      this.targetFraction = Math.max(0, Math.min(1, fraction));
      this._ensureLoop();
    }

    getSparkline() {
      return this.sparklinePoints.map((pt) => ({ v: pt.v, mode: pt.mode }));
    }

    loadSparkline(points) {
      this.sparklinePoints = Array.isArray(points)
        ? points
            .filter((pt) => pt && Number.isFinite(pt.v))
            .map((pt) => ({ v: pt.v, mode: pt.mode === "upload" ? "upload" : "download" }))
        : [];
      if (this.graphWrap) this.graphWrap.hidden = this.sparklinePoints.length < 2;
      this._resizeCanvas();
      this._drawSparkline();
    }

    clearSparkline() {
      this.sparklinePoints = [];
      this._drawSparkline();
    }

    reset() {
      this.setMode("idle");
      this.targetValue = 0;
      this.displayValue = 0;
      this.targetFraction = 0;
      this.currentFraction = 0;
      this.clearSparkline();
      this._applyVisuals();
    }

    _ensureLoop() {
      if (this.rafId !== null) return;
      const step = () => {
        const df = this.targetFraction - this.currentFraction;
        const dv = this.targetValue - this.displayValue;
        if (Math.abs(df) < 0.002 && Math.abs(dv) < 0.05) {
          this.currentFraction = this.targetFraction;
          this.displayValue = this.targetValue;
          this._applyVisuals();
          this.rafId = null;
          return;
        }
        this.currentFraction += df * 0.22;
        this.displayValue += dv * 0.24;
        this._applyVisuals();
        this.rafId = requestAnimationFrame(step);
      };
      this.rafId = requestAnimationFrame(step);
    }

    _applyVisuals() {
      if (this.progressArc) {
        const clamped = Math.max(0, Math.min(1, this.currentFraction));
        this.progressArc.style.strokeDashoffset = (this.arcLength * (1 - clamped)).toFixed(2);
      }
      if (!this.goValue) return;
      if (this.mode === "ping") {
        this.goValue.textContent = formatNumber(this.displayValue);
      } else if (global.SpeedUnits) {
        this.goValue.textContent = global.SpeedUnits.format(this.displayValue, false);
      } else {
        this.goValue.textContent = formatNumber(this.displayValue);
      }
    }

    _drawSparkline() {
      if (!this.ctx || !this.canvas) return;
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      const pts = this.sparklinePoints;
      if (pts.length < 2) return;

      const unit = global.SpeedUnits ? global.SpeedUnits.unit : "Mbps";
      const values = pts.map((p) => (unit === "MB/s" ? p.v / 8 : p.v));
      const maxVal = Math.max(1, ...values) * 1.2;
      const dpr = window.devicePixelRatio || 1;
      const padY = 8 * dpr;
      const usableH = Math.max(4, h - padY * 2);
      const stepX = w / Math.max(1, this.maxSparkPoints - 1);
      const startX = w - (pts.length - 1) * stepX;

      const drawSeries = (predicate, stroke, fillTop) => {
        ctx.beginPath();
        let started = false;
        values.forEach((val, idx) => {
          if (predicate && !predicate(pts[idx])) return;
          const x = startX + idx * stepX;
          const y = h - padY - (val / maxVal) * usableH;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        });
        if (!started) return;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2 * dpr;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.stroke();
      };

      // Fill the whole curve
      ctx.beginPath();
      values.forEach((val, idx) => {
        const x = startX + idx * stepX;
        const y = h - padY - (val / maxVal) * usableH;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      const lastX = startX + (values.length - 1) * stepX;
      ctx.lineTo(lastX, h);
      ctx.lineTo(startX, h);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "rgba(0, 226, 208, 0.28)");
      grad.addColorStop(1, "rgba(0, 226, 208, 0.0)");
      ctx.fillStyle = grad;
      ctx.fill();

      drawSeries((p) => p.mode === "download", "#00E2D0");
      drawSeries((p) => p.mode === "upload", "#7dd3fc");
    }
  }

  const PHASE_STROKE = {
    idle: "#00E2D0",
    down: "#FBBF24",
    up: "#818CF8",
    lost: "#F87171",
  };

  function compactPingPoint(pt) {
    const out = {
      t: Math.round(pt.t),
      ms: Number(Number(pt.ms).toFixed(2)),
      p: pt.p || "idle",
    };
    if (pt.x) out.x = 1;
    return out;
  }

  function normalizePingPoint(pt) {
    if (!pt || typeof pt !== "object") return null;
    const t = Number(pt.t);
    const ms = Number(pt.ms);
    if (!Number.isFinite(t) || t < 0) return null;
    const phase = pt.p === "down" || pt.p === "up" || pt.p === "idle" ? pt.p : "idle";
    return { t, ms: Number.isFinite(ms) ? ms : 0, p: phase, x: pt.x ? 1 : 0 };
  }

  class LatencyCurve {
    constructor(opts) {
      opts = opts || {};
      this.wrap = typeof opts.wrap === "string" ? document.getElementById(opts.wrap) : opts.wrap || null;
      this.canvas = typeof opts.canvas === "string" ? document.getElementById(opts.canvas) : opts.canvas || null;
      this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
      this.points = [];
      this.origin = 0;
      this.maxPoints = 360;
      this._onResize = () => this._resizeCanvas();
      window.addEventListener("resize", this._onResize);
    }

    start(origin) {
      this.points = [];
      this.origin = Number.isFinite(origin) ? origin : performance.now();
      this.show();
      this._resizeCanvas();
      this._draw();
    }

    show() {
      if (this.wrap) this.wrap.hidden = false;
      this._resizeCanvas();
    }

    hide() {
      if (this.wrap) this.wrap.hidden = true;
    }

    reset() {
      this.points = [];
      this.origin = 0;
      this._draw();
      this.hide();
    }

    add(ms, phase, lost) {
      const now = performance.now();
      if (!this.origin) this.origin = now;
      const point = {
        t: Math.max(0, now - this.origin),
        ms: Number.isFinite(ms) ? ms : 0,
        p: phase === "down" || phase === "up" ? phase : "idle",
        x: lost ? 1 : 0,
      };
      this.points.push(point);
      if (this.points.length > this.maxPoints) this.points.shift();
      if (this.wrap && this.wrap.hidden) this.show();
      this._draw();
      return point;
    }

    load(series) {
      this.points = Array.isArray(series)
        ? series.map(normalizePingPoint).filter(Boolean)
        : [];
      this.origin = 0;
      if (this.points.length) this.show();
      else this.hide();
      this._resizeCanvas();
      this._draw();
    }

    snapshot(maxPoints) {
      const cap = maxPoints || 180;
      const pts = this.points;
      if (!pts.length) return [];
      if (pts.length <= cap) return pts.map(compactPingPoint);
      const step = (pts.length - 1) / (cap - 1);
      const out = [];
      for (let i = 0; i < cap; i++) {
        out.push(compactPingPoint(pts[Math.round(i * step)]));
      }
      return out;
    }

    _resizeCanvas() {
      if (!this.canvas || !this.wrap || this.wrap.hidden) return;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this._draw();
    }

    _draw() {
      if (!this.ctx || !this.canvas) return;
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      const pts = this.points;
      if (pts.length < 1 || w <= 0 || h <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      const padL = 32 * dpr;
      const padR = 10 * dpr;
      const padY = 10 * dpr;
      const usableW = Math.max(4, w - padL - padR);
      const usableH = Math.max(4, h - padY * 2);
      const maxT = Math.max(1000, pts[pts.length - 1].t, pts[0].t);
      const minT = pts.length === 1 ? 0 : Math.min(pts[0].t, 0);
      const spanT = Math.max(1, maxT - minT);
      const liveMs = pts.filter((p) => !p.x && p.ms > 0).map((p) => p.ms);
      const maxMs = Math.max(20, ...(liveMs.length ? liveMs : [20])) * 1.25;

      const xFor = (t) => padL + ((t - minT) / spanT) * usableW;
      const yFor = (ms) => padY + (1 - Math.max(0, Math.min(ms, maxMs)) / maxMs) * usableH;

      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
      ctx.fillStyle = "rgba(154, 163, 184, 0.85)";
      ctx.lineWidth = 1 * dpr;
      ctx.font = `${11 * dpr}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const ticks = 3;
      for (let i = 0; i <= ticks; i++) {
        const ms = (maxMs / ticks) * i;
        const y = yFor(ms);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        const label = ms >= 100 ? String(Math.round(ms)) : ms.toFixed(0);
        ctx.fillText(label, padL - 4 * dpr, y);
      }
      ctx.restore();

      const drawSegment = (list, color) => {
        if (list.length < 2) return;
        ctx.beginPath();
        list.forEach((pt, idx) => {
          const x = xFor(pt.t);
          const y = yFor(pt.ms);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = 2 * dpr;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.stroke();
      };

      let current = [];
      let currentPhase = null;
      const flush = () => {
        if (current.length) drawSegment(current, PHASE_STROKE[currentPhase] || PHASE_STROKE.idle);
        current = [];
        currentPhase = null;
      };

      pts.forEach((pt) => {
        if (pt.x) {
          flush();
          const x = xFor(pt.t);
          const y = yFor(Math.min(maxMs * 0.92, maxMs));
          ctx.strokeStyle = PHASE_STROKE.lost;
          ctx.lineWidth = 1.6 * dpr;
          const s = 4 * dpr;
          ctx.beginPath();
          ctx.moveTo(x - s, y - s);
          ctx.lineTo(x + s, y + s);
          ctx.moveTo(x + s, y - s);
          ctx.lineTo(x - s, y + s);
          ctx.stroke();
          return;
        }
        if (currentPhase !== pt.p) {
          if (current.length) {
            current.push(pt);
            flush();
            current = [pt];
            currentPhase = pt.p;
            return;
          }
          currentPhase = pt.p;
        }
        current.push(pt);
      });
      flush();

      if (pts.length === 1 && !pts[0].x) {
        const pt = pts[0];
        ctx.fillStyle = PHASE_STROKE[pt.p] || PHASE_STROKE.idle;
        ctx.beginPath();
        ctx.arc(xFor(pt.t), yFor(pt.ms), 3 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  global.TelemetryGauge = TelemetryGauge;
  global.LatencyCurve = LatencyCurve;
  global.formatSpeedNumber = formatNumber;
})(window);
