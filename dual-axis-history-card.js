const CARD_TYPE = "dual-axis-history-card";
const DEFAULT_HOURS = 24;
const DEFAULT_COLORS = [
  "#4fc3f7",
  "#81c784",
  "#ffb74d",
  "#e57373",
  "#ba68c8",
  "#4db6ac",
  "#fff176",
  "#a1887f",
  "#90a4ae",
  "#f06292",
];

const ON_STATES = new Set(["on", "true", "1", "locked", "open", "home", "active", "heat", "heating"]);
const OFF_STATES = new Set(["off", "false", "0", "unlocked", "closed", "not_home", "idle", "standby"]);
const BAD_STATES = new Set(["unknown", "unavailable", "none", "null", "", "nan", "undefined"]);

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function parseTimestamp(stateObj) {
  const raw = stateObj.last_changed || stateObj.last_updated || stateObj.lc || stateObj.lu;
  if (!raw) return null;
  if (typeof raw === "number") {
    // HA compressed timestamps are seconds.
    return raw > 1e12 ? raw : raw * 1000;
  }
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

function stateValue(stateObj) {
  if (stateObj.s !== undefined && stateObj.s !== null) return stateObj.s;
  return stateObj.state;
}

function parseTimestampInput(value, name) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) {
    const t = value.getTime();
    if (!Number.isFinite(t)) throw new Error(`${CARD_TYPE}: \`${name}\` is not a valid timestamp`);
    return t;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${CARD_TYPE}: \`${name}\` is not a valid timestamp`);
    return value;
  }
  const text = String(value).trim();
  // Numeric input is epoch milliseconds; ISO/string input uses Date parsing.
  if (/^-?\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n)) throw new Error(`${CARD_TYPE}: \`${name}\` is not a valid timestamp`);
    return n;
  }
  const t = Date.parse(text);
  if (!Number.isFinite(t)) throw new Error(`${CARD_TYPE}: \`${name}\` is not a valid timestamp`);
  return t;
}

function normalizeAxis(config, name) {
  if (config === undefined || config === null) return { title: "", min: null, max: null };
  if (typeof config !== "object" || Array.isArray(config)) {
    throw new Error(`${CARD_TYPE}: \`${name}\` must be an object with optional title/min/max`);
  }

  const title = config.title === undefined || config.title === null ? "" : String(config.title);
  let min = null;
  let max = null;

  if (config.min !== undefined && config.min !== null) {
    if (typeof config.min === "string" && config.min.trim() === "") throw new Error(`${CARD_TYPE}: \`${name}.min\` must be numeric`);
    min = Number(config.min);
    if (!Number.isFinite(min)) throw new Error(`${CARD_TYPE}: \`${name}.min\` must be numeric`);
  }
  if (config.max !== undefined && config.max !== null) {
    if (typeof config.max === "string" && config.max.trim() === "") throw new Error(`${CARD_TYPE}: \`${name}.max\` must be numeric`);
    max = Number(config.max);
    if (!Number.isFinite(max)) throw new Error(`${CARD_TYPE}: \`${name}.max\` must be numeric`);
  }
  if (min !== null && max !== null && min >= max) {
    throw new Error(`${CARD_TYPE}: \`${name}.min\` must be less than \`${name}.max\``);
  }
  return { title, min, max };
}

function resolveTimeWindow(config, nowMs = Date.now()) {
  const startTimeMs = config.startTimeMs ?? null;
  const endTimeMs = config.endTimeMs ?? null;
  if ((startTimeMs === null) !== (endTimeMs === null)) {
    throw new Error(`${CARD_TYPE}: \`start_time\` and \`end_time\` must be provided together`);
  }
  const hasExplicitPeriod = startTimeMs !== null && endTimeMs !== null;

  let startMs;
  let endMs;
  if (hasExplicitPeriod) {
    startMs = startTimeMs;
    endMs = endTimeMs;
  } else {
    const hoursToShow = Number(config.hoursToShow ?? DEFAULT_HOURS);
    if (!Number.isFinite(hoursToShow) || hoursToShow <= 0) throw new Error(`${CARD_TYPE}: invalid hoursToShow`);
    const periodMs = hoursToShow * 60 * 60 * 1000;
    endMs = nowMs;
    startMs = endMs - periodMs;
  }

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) throw new Error(`${CARD_TYPE}: invalid time period`);
  if (startMs >= endMs) throw new Error(`${CARD_TYPE}: \`start_time\` must be earlier than \`end_time\``);
  return { startMs, endMs, start: new Date(startMs), end: new Date(endMs) };
}

function normalizeSeries(entry, index) {
  if (!entry || typeof entry.entity !== "string" || !entry.entity.trim()) {
    throw new Error(`${CARD_TYPE}: each series needs an \`entity\` string`);
  }
  const axis = (entry.axis || "left").toLowerCase();
  if (axis !== "left" && axis !== "right") {
    throw new Error(`${CARD_TYPE}: series.axis must be "left" or "right" for ${entry.entity}`);
  }
  const valueType = (entry.value_type || "auto").toLowerCase();
  if (!["auto", "numeric", "onoff"].includes(valueType)) {
    throw new Error(`${CARD_TYPE}: series.value_type must be "auto", "numeric", or "onoff" for ${entry.entity}`);
  }
  return {
    entity: entry.entity.trim(),
    name: entry.name || entry.entity.trim(),
    axis,
    unit: entry.unit || "",
    color: entry.color || DEFAULT_COLORS[index % DEFAULT_COLORS.length],
    valueType,
    strokeWidth: Number.isFinite(Number(entry.stroke_width)) ? Number(entry.stroke_width) : 2,
  };
}

class DualAxisHistoryCard extends HTMLElement {
  static getStubConfig() {
    return {
      type: `custom:${CARD_TYPE}`,
      title: "History",
      hours_to_show: 24,
      series: [
        { entity: "sensor.temperature", name: "Temperature", axis: "left" },
        { entity: "sensor.humidity", name: "Humidity", axis: "right" },
      ],
    };
  }

  setConfig(config) {
    if (!config || !Array.isArray(config.series) || config.series.length === 0) {
      throw new Error(`${CARD_TYPE}: \`series\` is required (array of {entity, axis})`);
    }
    const series = config.series.map((s, i) => normalizeSeries(s, i));
    const hours = Number(config.hours_to_show ?? DEFAULT_HOURS);
    const startTimeMs = parseTimestampInput(config.start_time, "start_time");
    const endTimeMs = parseTimestampInput(config.end_time, "end_time");
    if ((startTimeMs === null) !== (endTimeMs === null)) {
      throw new Error(`${CARD_TYPE}: \`start_time\` and \`end_time\` must be provided together`);
    }
    if (startTimeMs !== null && endTimeMs !== null && startTimeMs >= endTimeMs) {
      throw new Error(`${CARD_TYPE}: \`start_time\` must be earlier than \`end_time\``);
    }
    const hasExplicitPeriod = startTimeMs !== null && endTimeMs !== null;
    if (!hasExplicitPeriod && (!Number.isFinite(hours) || hours <= 0)) {
      throw new Error(`${CARD_TYPE}: \`hours_to_show\` must be a positive number`);
    }

    const refresh = Number(config.refresh_interval ?? 0);
    this._config = {
      title: config.title || "History",
      hoursToShow: Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_HOURS,
      startTimeMs,
      endTimeMs,
      refreshInterval: Number.isFinite(refresh) && refresh > 0 ? refresh : 0,
      series,
      axes: {
        left: normalizeAxis(config.left_axis, "left_axis"),
        right: normalizeAxis(config.right_axis, "right_axis"),
      },
    };
    this._historyByEntity = {};
    this._loading = true;
    this._error = null;
    this._initialized = false;
    this._hasLoaded = false;
    this._lastFetch = 0;
    this._pending = (typeof this._pending === "number" ? this._pending : 0) + 1;
    if (this._trailingTimer) {
      window.clearTimeout(this._trailingTimer);
      this._trailingTimer = null;
    }
    this._render();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!this._initialized) {
      this._initialized = true;
      this._startRefreshTimer();
      this._load();
      return;
    }

    // Refresh when any tracked entity changes state.
    const changed = this._config.series.some((s) => {
      const a = old ? old.states[s.entity] : undefined;
      const b = hass.states[s.entity];
      return (a ? a.state : undefined) !== (b ? b.state : undefined);
    });
    if (changed) {
      // Throttle bursts but schedule a trailing refresh for the last change.
      const now = Date.now();
      const elapsed = now - this._lastFetch;
      if (elapsed > 15000) {
        this._load();
      } else {
        this._scheduleTrailingRefresh(15000 - elapsed);
      }
    }
  }

  connectedCallback() {
    if (this._config) {
      this._render();
      this._startRefreshTimer();
    }
  }

  disconnectedCallback() {
    this._stopRefreshTimer();
    if (this._trailingTimer) {
      window.clearTimeout(this._trailingTimer);
      this._trailingTimer = null;
    }
  }

  _scheduleTrailingRefresh(delay) {
    if (this._trailingTimer) return;
    this._trailingTimer = window.setTimeout(() => {
      this._trailingTimer = null;
      this._load();
    }, Math.max(0, delay));
  }

  getCardSize() {
    return 4;
  }

  _startRefreshTimer() {
    this._stopRefreshTimer();
    if (!this._config || !this._config.refreshInterval) return;
    this._refreshTimer = window.setInterval(() => this._load(), this._config.refreshInterval * 1000);
  }

  _stopRefreshTimer() {
    if (this._refreshTimer) {
      window.clearInterval(this._refreshTimer);
      this._refreshTimer = null;
    }
  }
  async _load() {
    if (!this._hass || !this._config) return;
    if (this._trailingTimer) {
      window.clearTimeout(this._trailingTimer);
      this._trailingTimer = null;
    }
    const token = ++this._pending;
    const initial = !this._hasLoaded;
    if (initial) {
      this._loading = true;
      this._error = null;
      this._render();
    }

    const { start, end } = resolveTimeWindow(this._config);
    const entityIds = this._config.series.map((s) => s.entity);
    const path =
      `history/period/${start.toISOString()}?filter_entity_id=${encodeURIComponent(entityIds.join(","))}` +
      `&end_time=${encodeURIComponent(end.toISOString())}&no_attributes&significant_changes_only=0`;

    try {
      const result = await this._hass.callApi("GET", path);
      if (token !== this._pending) return; // stale
      this._historyByEntity = this._normalizeHistory(result, entityIds);
      this._error = null;
      this._hasLoaded = true;
      this._lastFetch = Date.now();
    } catch (err) {
      if (token !== this._pending) return;
      console.error(`${CARD_TYPE}: failed to load history`, err);
      if (!this._hasLoaded) {
        this._error = "Could not load history. Check entity IDs and that history is available.";
        this._historyByEntity = {};
      }
      // Keep last good data on refresh errors.
    }

    this._loading = false;
    this._render();
  }

  _normalizeHistory(result, entityIds) {
    const out = {};
    for (const id of entityIds) out[id] = [];

    const arrays = Array.isArray(result) ? result : [];
    for (const item of arrays) {
      if (Array.isArray(item)) {
        let currentEntity = null;
        for (const stateObj of item) {
          currentEntity = this._pushState(out, stateObj, entityIds, currentEntity);
        }
      } else if (item && typeof item === "object") {
        // Some formats may return a flat map/list; handle entity_id-bearing objects.
        this._pushState(out, item, entityIds, null);
      }
    }

    // Sort and de-dup by timestamp.
    for (const id of entityIds) {
      out[id].sort((a, b) => a.t - b.t);
      const compact = [];
      for (const p of out[id]) {
        const last = compact[compact.length - 1];
        if (last && last.t === p.t) compact[compact.length - 1] = p;
        else compact.push(p);
      }
      out[id] = compact;
    }
    return out;
  }

  _pushState(out, stateObj, entityIds, currentEntity) {
    if (!stateObj || typeof stateObj !== "object") return currentEntity;
    const entityId = stateObj.entity_id || stateObj.e || currentEntity;
    if (!entityId || !Object.prototype.hasOwnProperty.call(out, entityId)) return currentEntity;
    const t = parseTimestamp(stateObj);
    if (t === null) return entityId;
    const raw = stateValue(stateObj);
    if (raw === undefined || raw === null) return entityId;
    const rawStr = String(raw).toLowerCase().trim();
    if (BAD_STATES.has(rawStr)) return entityId;
    out[entityId].push({ t, raw: String(raw) });
    return entityId;
  }

  _coerceValue(raw, series, seenOnOff) {
    const rawStr = String(raw).toLowerCase().trim();
    if (BAD_STATES.has(rawStr)) return null;

    const forceOnOff = series.valueType === "onoff";
    const forceNumeric = series.valueType === "numeric";

    if (!forceNumeric && (ON_STATES.has(rawStr) || OFF_STATES.has(rawStr))) {
      seenOnOff.onoff = true;
      return ON_STATES.has(rawStr) ? 1 : 0;
    }

    if (forceOnOff) {
      // Try to interpret numeric-like on/off too.
      const n = Number(rawStr);
      if (Number.isFinite(n)) return n > 0 ? 1 : 0;
      return null;
    }

    const n = Number(rawStr);
    if (Number.isFinite(n)) return n;
    return null;
  }

  _seriesPoints(series) {
    const rawPoints = this._historyByEntity[series.entity] || [];
    const seen = { onoff: false };
    const points = [];
    for (const p of rawPoints) {
      const v = this._coerceValue(p.raw, series, seen);
      if (v === null) continue;
      points.push({ t: p.t, v });
    }

    let effectiveType = series.valueType;
    if (effectiveType === "auto") {
      effectiveType = seen.onoff ? "onoff" : "numeric";
    }

    // If configured as numeric but data looked boolean, still treat as numeric values 0/1 are fine.
    return { points, effectiveType, entity: series.entity, axis: series.axis };
  }
  _buildModel() {
    const { startMs, endMs } = resolveTimeWindow(this._config);
    const seriesModels = this._config.series.map((s) => {
      const info = this._seriesPoints(s);
      return { ...s, points: info.points, effectiveType: info.effectiveType };
    });

    const byAxis = { left: [], right: [] };
    for (const s of seriesModels) byAxis[s.axis].push(s);

    const ranges = {};
    for (const axis of ["left", "right"]) {
      const list = byAxis[axis];
      const options = this._config.axes?.[axis] || { title: "", min: null, max: null };
      const explicitMin = options.min ?? null;
      const explicitMax = options.max ?? null;
      if (list.length === 0) {
        if (explicitMin === null && explicitMax === null) {
          ranges[axis] = null;
        } else {
          let min = explicitMin ?? 0;
          let max = explicitMax ?? 1;
          if (explicitMin !== null && explicitMax === null && min >= max) max = min + 1;
          if (explicitMax !== null && explicitMin === null && max <= min) min = max - 1;
          ranges[axis] = { min, max, onoffOnly: false };
        }
        continue;
      }

      const onoffOnly = list.every((s) => s.effectiveType === "onoff");
      let autoMin;
      let autoMax;

      if (onoffOnly) {
        autoMin = 0;
        autoMax = 1;
      } else {
        autoMin = Infinity;
        autoMax = -Infinity;
        for (const s of list) {
          for (const p of s.points) {
            if (p.v < autoMin) autoMin = p.v;
            if (p.v > autoMax) autoMax = p.v;
          }
        }
        if (!Number.isFinite(autoMin) || !Number.isFinite(autoMax)) {
          autoMin = 0;
          autoMax = 1;
        } else if (autoMin === autoMax) {
          const pad = autoMin === 0 ? 1 : Math.abs(autoMin) * 0.1;
          autoMin -= pad;
          autoMax += pad;
        } else {
          const pad = (autoMax - autoMin) * 0.08;
          autoMin -= pad;
          autoMax += pad;
        }
      }

      let min = explicitMin ?? autoMin;
      let max = explicitMax ?? autoMax;

      // Keep an open-ended explicit bound compatible with the auto-scaled side.
      if (explicitMin !== null && explicitMax === null && min >= max) max = min + 1;
      if (explicitMax !== null && explicitMin === null && max <= min) min = max - 1;

      // Defensive fallback; explicit min/max pairs are validated in setConfig.
      if (min === max) max = min + 1;
      ranges[axis] = { min, max, onoffOnly, empty: false };
    }

    return { start: startMs, end: endMs, seriesModels, ranges };
  }

  _fmtValue(v, series) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    if (series.effectiveType === "onoff") return v >= 0.5 ? "on" : "off";
    const abs = Math.abs(v);
    const decimals = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
    const n = Number(v.toFixed(decimals));
    return `${n}${series.unit ? ` ${series.unit}` : ""}`;
  }

  _fmtAxisValue(v, axisModel) {
    if (!axisModel) return "";
    const abs = Math.abs(v);
    const decimals = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
    return String(Number(v.toFixed(decimals)));
  }

  _fmtTime(ts, start, end) {
    const d = new Date(ts);
    const span = end - start;
    if (span <= 48 * 60 * 60 * 1000) {
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  _render() {
    if (!this._config) return;
    const title = this._escape(this._config.title);
    const model = this._buildModel();
    const hasData = model.seriesModels.some((s) => s.points.length > 0);

    const legend = model.seriesModels
      .map((s) => {
        const last = s.points.length ? s.points[s.points.length - 1].v : null;
        const val = this._escape(this._fmtValue(last, s));
        return `
          <div class="dah-legend-item">
            <span class="dah-dot" style="background:${this._escapeAttr(s.color)}"></span>
            <span class="dah-legend-name">${this._escape(s.name)}</span>
            <span class="dah-legend-val">${val}</span>
            <span class="dah-legend-axis">${this._escape(s.axis)}</span>
          </div>`;
      })
      .join("");

    let body = "";
    if (this._loading && !this._hasLoaded) {
      body = `<div class="dah-status">Loading history…</div>`;
    } else if (this._error && !this._hasLoaded) {
      body = `<div class="dah-error">${this._escape(this._error)}</div>`;
    } else if (!hasData) {
      body = `<div class="dah-status">No history data for the selected window.</div>`;
    } else {
      body = this._renderChart(model);
    }

    this.innerHTML = `
      <ha-card>
        <style>
          .dah { padding: 16px; }
          .dah-header { margin-bottom: 10px; }
          .dah-title { font-size: 1.1rem; font-weight: 500; color: var(--primary-text-color); margin: 0; }
          .dah-sub { font-size: 0.8rem; color: var(--secondary-text-color); margin: 4px 0 0 0; }
          .dah-legend { display: flex; flex-wrap: wrap; gap: 8px 14px; margin: 10px 0 6px 0; }
          .dah-legend-item { display: inline-flex; align-items: center; gap: 6px; font-size: 0.85rem; color: var(--primary-text-color); min-width: 0; }
          .dah-dot { width: 10px; height: 10px; border-radius: 50%; flex: 0 0 10px; }
          .dah-legend-name { color: var(--secondary-text-color); }
          .dah-legend-val { font-weight: 600; }
          .dah-legend-axis { font-size: 0.72rem; color: var(--secondary-text-color); border: 1px solid var(--divider-color, #555); border-radius: 4px; padding: 0 4px; text-transform: uppercase; }
          .dah-chart { width: 100%; display: block; }
          .dah-status { color: var(--secondary-text-color); font-size: 0.9rem; padding: 20px 0; }
          .dah-error { color: var(--error-color, #c62828); font-size: 0.9rem; padding: 20px 0; }
          .dah-meta { margin-top: 8px; font-size: 0.75rem; color: var(--secondary-text-color); }
        </style>
        <div class="dah">
          <div class="dah-header">
            <h2 class="dah-title">${title}</h2>
            <p class="dah-sub">${this._escape(this._periodLabel())} · left/right axes</p>
          </div>
          <div class="dah-legend">${legend}</div>
          ${body}
          <div class="dah-meta">Read-only history view. Values are not modified by this card.</div>
        </div>
      </ha-card>
    `;
  }
  _periodLabel() {
    if (this._config.startTimeMs !== null && this._config.startTimeMs !== undefined) {
      const start = new Date(this._config.startTimeMs).toLocaleString();
      const end = new Date(this._config.endTimeMs).toLocaleString();
      return `${start} → ${end}`;
    }
    return `Last ${this._config.hoursToShow} hours`;
  }

  _renderChart(model) {
    const W = 1000;
    const H = 340;
    const axisOptions = this._config.axes || {};
    const leftTitle = axisOptions.left?.title || "";
    const rightTitle = axisOptions.right?.title || "";
    const m = {
      top: 16,
      right: 58 + (rightTitle ? 14 : 0),
      bottom: 34,
      left: 58 + (leftTitle ? 14 : 0),
    };
    const plotW = W - m.left - m.right;
    const plotH = H - m.top - m.bottom;
    const { start, end, seriesModels, ranges } = model;

    const xFor = (t) => m.left + ((clamp(t, start, end) - start) / Math.max(1, end - start)) * plotW;
    const yFor = (v, range) => {
      const ratio = (v - range.min) / Math.max(1e-9, range.max - range.min);
      return m.top + plotH - ratio * plotH;
    };

    let grid = "";
    let labels = "";
    const axisDefs = {
      left: { x: m.left - 8, anchor: "end" },
      right: { x: W - m.right + 8, anchor: "start" },
    };

    const axisTicks = (range) =>
      range.onoffOnly && range.min === 0 && range.max === 1 ? [0, 1] : this._niceTicks(range.min, range.max, 4);

    const drawGrid = (axis) => {
      const range = ranges[axis];
      if (!range) return;
      for (const tick of axisTicks(range)) {
        const y = yFor(tick, range);
        grid += `<line x1="${m.left}" y1="${y.toFixed(2)}" x2="${(W - m.right).toFixed(2)}" y2="${y.toFixed(2)}" stroke="var(--divider-color, rgba(128,128,128,0.25))" stroke-width="1" />`;
      }
    };

    const drawAxisLabels = (axis) => {
      const range = ranges[axis];
      if (!range) return;
      const def = axisDefs[axis];
      for (const tick of axisTicks(range)) {
        const y = yFor(tick, range);
        const label = this._fmtAxisValue(tick, range);
        labels += `<text x="${def.x}" y="${(y + 4).toFixed(2)}" text-anchor="${def.anchor}" font-size="11" fill="var(--secondary-text-color)">${this._escape(label)}</text>`;
      }
    };

    if (ranges.left) drawGrid("left");
    else if (ranges.right) drawGrid("right");
    if (ranges.left) drawAxisLabels("left");
    if (ranges.right) drawAxisLabels("right");

    if (leftTitle) {
      const x = 12;
      const y = m.top + plotH / 2;
      labels += `<text x="${x}" y="${y.toFixed(2)}" transform="rotate(-90 ${x} ${y.toFixed(2)})" text-anchor="middle" font-size="12" font-weight="500" fill="var(--secondary-text-color)">${this._escape(leftTitle)}</text>`;
    }
    if (rightTitle) {
      const x = W - 12;
      const y = m.top + plotH / 2;
      labels += `<text x="${x}" y="${y.toFixed(2)}" transform="rotate(90 ${x} ${y.toFixed(2)})" text-anchor="middle" font-size="12" font-weight="500" fill="var(--secondary-text-color)">${this._escape(rightTitle)}</text>`;
    }

    // X labels
    const xTicks = 5;
    for (let i = 0; i <= xTicks; i++) {
      const t = start + ((end - start) * i) / xTicks;
      const x = xFor(t);
      const anchor = i === 0 ? "start" : i === xTicks ? "end" : "middle";
      labels += `<text x="${x.toFixed(2)}" y="${(H - 6).toFixed(2)}" text-anchor="${anchor}" font-size="11" fill="var(--secondary-text-color)">${this._escape(this._fmtTime(t, start, end))}</text>`;
      grid += `<line x1="${x.toFixed(2)}" y1="${m.top}" x2="${x.toFixed(2)}" y2="${(m.top + plotH).toFixed(2)}" stroke="var(--divider-color, rgba(128,128,128,0.10))" stroke-width="1" />`;
    }

    let paths = "";
    for (const s of seriesModels) {
      const range = ranges[s.axis];
      if (!range || s.points.length === 0) continue;
      const color = this._escapeAttr(s.color);
      const sw = Number.isFinite(s.strokeWidth) ? s.strokeWidth : 2;
      const pts = s.points;

      if (pts.length === 1) {
        const x = xFor(pts[0].t);
        const y = yFor(pts[0].v, range);
        if (s.effectiveType === "onoff") {
          const fromX = xFor(start);
          const toX = xFor(end);
          paths += `<path d="M ${fromX.toFixed(2)} ${y.toFixed(2)} H ${toX.toFixed(2)}" fill="none" stroke="${color}" stroke-width="${sw}" />`;
        } else {
          paths += `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="3" fill="${color}" />`;
        }
        continue;
      }

      let d = "";
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const x = xFor(p.t);
        const y = yFor(p.v, range);
        if (i === 0) d += `M ${x.toFixed(2)} ${y.toFixed(2)}`;
        else if (s.effectiveType === "onoff") d += ` H ${x.toFixed(2)} V ${y.toFixed(2)}`;
        else d += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
      }
      if (s.effectiveType === "onoff") d += ` H ${xFor(end).toFixed(2)}`;
      paths += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round" />`;
    }

    const border = `<rect x="${m.left}" y="${m.top}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--divider-color, rgba(128,128,128,0.35))" stroke-width="1" />`;

    return `
      <svg class="dah-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${this._escapeAttr(this._config.title)} history chart">
        ${grid}
        ${border}
        ${paths}
        ${labels}
      </svg>
    `;
  }

  _niceTicks(min, max, count) {
    if (!Number.isFinite(min) || !Number.isFinite(max) || max === min) return [min];
    const span = max - min;
    const step = this._niceStep(span / Math.max(1, count));
    const start = Math.ceil(min / step) * step;
    const ticks = [];
    for (let v = start; v <= max + step * 0.5; v += step) {
      const rounded = Number((Math.round(v / step) * step).toFixed(6));
      if (rounded >= min - step * 0.001 && rounded <= max + step * 0.001) ticks.push(rounded);
    }
    if (ticks.length === 0) return [min, max];
    return ticks;
  }

  _niceStep(raw) {
    if (!Number.isFinite(raw) || raw <= 0) return 1;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const frac = raw / pow;
    let nice;
    if (frac <= 1) nice = 1;
    else if (frac <= 2) nice = 2;
    else if (frac <= 5) nice = 5;
    else nice = 10;
    return nice * pow;
  }
  _escape(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  _escapeAttr(value) {
    return this._escape(value).replace(/`/g, "&#96;");
  }
}

if (!customElements.get(CARD_TYPE)) {
  customElements.define(CARD_TYPE, DualAxisHistoryCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === CARD_TYPE)) {
  window.customCards.push({
    type: CARD_TYPE,
    name: "Dual Axis History Card",
    description: "Graph multiple Home Assistant entity histories on one chart with left/right Y axes.",
    documentationURL: "https://github.com/rmccarter721/lovelace-dual-axis-history-card",
  });
}

export {
  DualAxisHistoryCard,
  normalizeAxis,
  normalizeSeries,
  parseTimestampInput,
  resolveTimeWindow,
};
