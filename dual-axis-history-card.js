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

function formatPointTimestamp(ts) {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatPointValue(series, value) {
  if (series.effectiveType === "onoff") return value >= 0.5 ? "1 (on)" : "0 (off)";
  return `${String(value)}${series.unit ? ` ${series.unit}` : ""}`;
}

function fullHistoryPath(entityIds, start, end) {
  const uniqueEntityIds = [...new Set((entityIds || []).filter(Boolean))];
  const params = new URLSearchParams();
  if (uniqueEntityIds.length) params.set("entity_id", uniqueEntityIds.join(","));
  const startDate = start instanceof Date ? start : new Date(start);
  const endDate = end instanceof Date ? end : new Date(end);
  if (Number.isFinite(startDate.getTime())) params.set("start_date", startDate.toISOString());
  if (Number.isFinite(endDate.getTime())) params.set("end_date", endDate.toISOString());
  return `/history${params.toString() ? `?${params.toString()}` : ""}`;
}

function parseTimestampValue(raw) {
  if (!raw) return null;
  if (typeof raw === "number") {
    // HA compressed timestamps are seconds.
    return raw > 1e12 ? raw : raw * 1000;
  }
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

function parseTimestamp(stateObj, preferUpdated = false) {
  const changed = stateObj.last_changed || stateObj.lc;
  const updated = stateObj.last_updated || stateObj.lu;
  const primary = preferUpdated ? updated : changed;
  const secondary = preferUpdated ? changed : updated;
  return parseTimestampValue(primary || secondary);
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

function normalizeEntityRef(value, name) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new Error(`${CARD_TYPE}: \`${name}\` must be an entity id string`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!trimmed.includes(".")) {
    throw new Error(`${CARD_TYPE}: \`${name}\` must be an entity id like input_datetime.range_start`);
  }
  return trimmed;
}

function entitySnapshot(hass, entityId) {
  if (!entityId) return null;
  const stateObj = hass && hass.states ? hass.states[entityId] : undefined;
  if (!stateObj) return null;
  const raw = String(stateValue(stateObj) ?? "").trim();
  if (!raw || BAD_STATES.has(raw.toLowerCase())) return null;
  return { text: raw, attributes: stateObj.attributes || {} };
}

const DURATION_UNITS_MS = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

// Accepts a helper/select state such as "6h", "24", "Last 24 hours", "3 days", "1 week".
function parseDurationMs(text) {
  const normalized = String(text ?? "").trim().toLowerCase();
  if (!normalized) return null;
  const match = normalized.match(
    /(\d+(?:[.,]\d+)?)\s*(seconds?|secs?|s|mins?|minutes?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w)\b/,
  );
  if (match) {
    const value = Number(match[1].replace(",", "."));
    if (!Number.isFinite(value) || value <= 0) return null;
    return value * DURATION_UNITS_MS[match[2][0]];
  }
  if (/^\d+(?:[.,]\d+)?$/.test(normalized)) {
    const hours = Number(normalized.replace(",", "."));
    return Number.isFinite(hours) && hours > 0 ? hours * DURATION_UNITS_MS.h : null;
  }
  return null;
}

function isCustomRangeText(text) {
  return /^custom\b/.test(String(text ?? "").trim().toLowerCase());
}

function formatDurationLabel(ms) {
  const hours = ms / DURATION_UNITS_MS.h;
  if (hours >= 48 && Math.abs(hours / 24 - Math.round(hours / 24)) < 1e-9) {
    const days = Math.round(hours / 24);
    return `${days} ${days === 1 ? "day" : "days"}`;
  }
  if (hours >= 1) {
    const rounded = Math.round(hours * 100) / 100;
    return `${rounded} ${rounded === 1 ? "hour" : "hours"}`;
  }
  const minutes = Math.max(1, Math.round(ms / DURATION_UNITS_MS.m));
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

function parseDateTimeValue(snapshot) {
  const attrTimestamp = snapshot.attributes ? snapshot.attributes.timestamp : undefined;
  if (typeof attrTimestamp === "number" && Number.isFinite(attrTimestamp)) return attrTimestamp * 1000;
  const text = snapshot.text;
  // Date-only values are parsed as local midnight rather than UTC midnight.
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return parseTimestampInput(`${text}T00:00:00`, "timestamp");
  return parseTimestampInput(text, "timestamp");
}

function absoluteWindowFromEntities(config, hass) {
  if (!config.startTimeEntity || !config.endTimeEntity) return null;
  const startSnap = entitySnapshot(hass, config.startTimeEntity);
  const endSnap = entitySnapshot(hass, config.endTimeEntity);
  if (!startSnap || !endSnap) return null;
  let startMs;
  let endMs;
  try {
    startMs = parseDateTimeValue(startSnap);
    endMs = parseDateTimeValue(endSnap);
  } catch (_err) {
    return null;
  }
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) return null;
  return { startMs, endMs, start: new Date(startMs), end: new Date(endMs) };
}

// Resolves the window from live helper entities, falling back to the static config.
// `source` is "preset" (rolling duration from a select/input helper), "custom"
// (absolute start/end from input_datetime helpers), or "config".
function resolveLiveTimeWindow(config, hass, nowMs = Date.now()) {
  const range = entitySnapshot(hass, config.rangeEntity);
  if (range && !isCustomRangeText(range.text)) {
    const periodMs = parseDurationMs(range.text);
    if (periodMs) {
      const endMs = nowMs;
      const startMs = endMs - periodMs;
      return { startMs, endMs, start: new Date(startMs), end: new Date(endMs), source: "preset", durationMs: periodMs };
    }
  }
  const explicit = absoluteWindowFromEntities(config, hass);
  if (explicit) return { ...explicit, source: "custom" };
  return { ...resolveTimeWindow(config, nowMs), source: "config" };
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
  if (entry.attribute !== undefined && entry.attribute !== null && typeof entry.attribute !== "string") {
    throw new Error(`${CARD_TYPE}: series.attribute must be a string for ${entry.entity}`);
  }
  if (entry.attribute !== undefined && entry.attribute !== null && !entry.attribute.trim()) {
    throw new Error(`${CARD_TYPE}: series.attribute must not be empty for ${entry.entity}`);
  }
  return {
    entity: entry.entity.trim(),
    name: entry.name || entry.entity.trim(),
    attribute: typeof entry.attribute === "string" ? entry.attribute.trim() : null,
    axis,
    unit: entry.unit || "",
    color: entry.color || DEFAULT_COLORS[index % DEFAULT_COLORS.length],
    valueType,
    strokeWidth: Number.isFinite(Number(entry.stroke_width)) ? Number(entry.stroke_width) : 2,
  };
}

class DualAxisHistoryCard extends HTMLElement {
  constructor() {
    super();
    this.addEventListener("mouseover", (event) => {
      const point = this._pointFromEvent(event);
      if (point) this._showTooltip(point, event);
    });
    this.addEventListener("mousemove", (event) => {
      const point = this._pointFromEvent(event);
      if (point) this._positionTooltip(point, event);
    });
    this.addEventListener("mouseout", (event) => {
      const point = this._pointFromEvent(event);
      if (!point) return;
      const related = event.relatedTarget;
      if (!related || !point.contains(related)) this._hideTooltip(point);
    });
    this.addEventListener("mouseleave", () => this._hideTooltip());
    this.addEventListener("click", (event) => {
      if (!this._config?.click_to_expand) return;
      const target = event.target;
      const chart = target && typeof target.closest === "function" ? target.closest("svg.dah-chart") : null;
      if (!chart || !this.contains(chart)) return;
      event.preventDefault();
      event.stopPropagation();
      this._openExpanded();
    });
  }

  _pointFromEvent(event) {
    const target = event.target;
    return target && typeof target.closest === "function" ? target.closest(".dah-point-hit") : null;
  }

  _showTooltip(point, event) {
    const container = point.closest(".dah-chart-wrap");
    const tooltip = container?.querySelector(".dah-tooltip");
    if (!container || !tooltip) return;

    const title = document.createElement("div");
    title.className = "dah-tooltip-title";
    title.textContent = point.dataset.series || point.getAttribute("data-series") || "";

    const time = document.createElement("div");
    time.className = "dah-tooltip-time";
    time.textContent = point.dataset.time || point.getAttribute("data-time") || "";

    const value = document.createElement("div");
    value.className = "dah-tooltip-value";
    value.textContent = point.dataset.value || point.getAttribute("data-value") || "";

    tooltip.replaceChildren(title, time, value);
    tooltip.hidden = false;
    this._positionTooltip(point, event);
  }

  _positionTooltip(point, event) {
    const container = point.closest(".dah-chart-wrap");
    const tooltip = container?.querySelector(".dah-tooltip");
    if (!container || !tooltip || tooltip.hidden) return;

    const rect = container.getBoundingClientRect();
    const eventX = Number.isFinite(event.clientX) ? event.clientX : rect.left + rect.width / 2;
    const eventY = Number.isFinite(event.clientY) ? event.clientY : rect.top + rect.height / 2;
    const x = eventX - rect.left;
    const y = eventY - rect.top;
    const width = tooltip.offsetWidth || 180;
    const height = tooltip.offsetHeight || 70;
    const left = clamp(x + 12, 4, Math.max(4, rect.width - width - 4));
    const top = clamp(y + 12, 4, Math.max(4, rect.height - height - 4));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  _openExpanded() {
    if (!this._config) return;
    const source = this._config;
    const originalHeight = Number(source.chart_height ?? 340);
    const expandedHeight = Number.isFinite(originalHeight) && originalHeight > 0 ? Math.max(originalHeight * 2, 680) : 680;
    const hasExplicitPeriod = source.startTimeMs !== null && source.startTimeMs !== undefined && source.endTimeMs !== null && source.endTimeMs !== undefined;
    const series = (source.series || []).map((item) => ({ ...item }));
    const title = source.title || "History";

    const dialog = document.createElement("ha-dialog");
    dialog.heading = title;
    dialog.setAttribute("heading", title);
    dialog.setAttribute("type", "form");
    dialog.style.setProperty("--mdc-dialog-min-width", "min(960px, 95vw)");
    dialog.style.setProperty("--mdc-dialog-max-width", "min(1100px, 95vw)");
    dialog.style.setProperty("--mdc-dialog-max-height", "95vh");

    const content = document.createElement("div");
    content.style.width = "100%";
    content.style.minWidth = "min(320px, 80vw)";
    content.style.padding = "0";

    const expanded = document.createElement(CARD_TYPE);
    expanded.style.display = "block";
    expanded.style.width = "100%";
    expanded.setConfig({
      type: `custom:${CARD_TYPE}`,
      title,
      hours_to_show: source.hoursToShow ?? 24,
      chart_height: expandedHeight,
      series,
      left_axis: { ...(source.axes?.left || {}) },
      right_axis: { ...(source.axes?.right || {}) },
      click_to_expand: false,
      ...(hasExplicitPeriod
        ? {
            start_time: new Date(source.startTimeMs).toISOString(),
            end_time: new Date(source.endTimeMs).toISOString(),
          }
        : {}),
      ...(source.rangeEntity ? { range_entity: source.rangeEntity } : {}),
      ...(source.startTimeEntity && source.endTimeEntity
        ? { start_time_entity: source.startTimeEntity, end_time_entity: source.endTimeEntity }
        : {}),
    });
    expanded.hass = this._hass;
    content.appendChild(expanded);

    const historyEntities = series.map((item) => item.entity).filter(Boolean);
    const openFullHistory = (event = null) => {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      let period;
      try {
        period = resolveTimeWindow(expanded._config || { hoursToShow: source.hoursToShow ?? 24 });
      } catch (_err) {
        period = resolveTimeWindow({ hoursToShow: 24 });
      }
      const url = fullHistoryPath(historyEntities, period.start, period.end);
      dialog.open = false;
      window.history.pushState(null, "", url);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    };

    expanded.addEventListener("click", (event) => {
      const target = event.target;
      const chart = target && typeof target.closest === "function" ? target.closest("svg.dah-chart") : null;
      if (!chart) return;
      openFullHistory(event);
    });

    const historyButton = document.createElement("button");
    historyButton.type = "button";
    historyButton.className = "dah-open-history";
    historyButton.textContent = "Open history";
    historyButton.style.display = "inline-block";
    historyButton.style.margin = "12px 0 0 0";
    historyButton.style.padding = "8px 14px";
    historyButton.style.border = "0";
    historyButton.style.borderRadius = "8px";
    historyButton.style.background = "var(--primary-color, #03a9f4)";
    historyButton.style.color = "var(--text-primary-color, #fff)";
    historyButton.style.cursor = "pointer";
    historyButton.addEventListener("click", (event) => openFullHistory(event));
    content.appendChild(historyButton);

    const close = document.createElement("mwc-button");
    close.slot = "secondaryAction";
    close.textContent = "Close";
    close.addEventListener("click", (event) => { event.stopPropagation(); dialog.open = false; });
    dialog.appendChild(close);

    dialog.appendChild(content);
    dialog.addEventListener("closed", () => dialog.remove(), { once: true });
    document.body.appendChild(dialog);
    dialog.open = true;
  }

  _hideTooltip(point = null) {
    if (point) {
      const tooltip = point.closest(".dah-chart-wrap")?.querySelector(".dah-tooltip");
      if (tooltip) tooltip.hidden = true;
      return;
    }
    for (const tooltip of this.querySelectorAll(".dah-tooltip")) tooltip.hidden = true;
  }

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
    const rangeEntity = normalizeEntityRef(config.range_entity, "range_entity");
    const startTimeEntity = normalizeEntityRef(config.start_time_entity, "start_time_entity");
    const endTimeEntity = normalizeEntityRef(config.end_time_entity, "end_time_entity");
    if ((startTimeEntity === null) !== (endTimeEntity === null)) {
      throw new Error(`${CARD_TYPE}: \`start_time_entity\` and \`end_time_entity\` must be provided together`);
    }
    if ((startTimeMs === null) !== (endTimeMs === null)) {
      throw new Error(`${CARD_TYPE}: \`start_time\` and \`end_time\` must be provided together`);
    }
    if (startTimeMs !== null && endTimeMs !== null && startTimeMs >= endTimeMs) {
      throw new Error(`${CARD_TYPE}: \`start_time\` must be earlier than \`end_time\``);
    }
    const hasExplicitPeriod = startTimeMs !== null && endTimeMs !== null;
    const hasLiveRange =
      rangeEntity !== null ||
      (startTimeEntity !== null && endTimeEntity !== null);
    if (!hasExplicitPeriod && !hasLiveRange && (!Number.isFinite(hours) || hours <= 0)) {
      throw new Error(`${CARD_TYPE}: \`hours_to_show\` must be a positive number`);
    }
    if (config.chart_height !== undefined && config.chart_height !== null) {
      const chartHeight = Number(config.chart_height);
      if (!Number.isFinite(chartHeight) || chartHeight <= 0) {
        throw new Error(`${CARD_TYPE}: \`chart_height\` must be a positive number`);
      }
    }

    const refresh = Number(config.refresh_interval ?? 0);
    this._config = {
      title: config.title || "History",
      hoursToShow: Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_HOURS,
      chart_height: config.chart_height ?? 340,
      click_to_expand: config.click_to_expand ?? true,
      startTimeMs,
      endTimeMs,
      rangeEntity,
      startTimeEntity,
      endTimeEntity,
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
    this._window = null;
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

    // Reload immediately when a range helper changes; throttle series updates.
    const rangeChanged = [this._config.rangeEntity, this._config.startTimeEntity, this._config.endTimeEntity]
      .filter(Boolean)
      .some((id) => {
        const a = old && old.states ? old.states[id] : undefined;
        const b = hass.states ? hass.states[id] : undefined;
        if (!a || !b) return Boolean(a) !== Boolean(b);
        if (String(stateValue(a)) !== String(stateValue(b))) return true;
        return (a.attributes ? a.attributes.timestamp : undefined) !== (b.attributes ? b.attributes.timestamp : undefined);
      });
    if (rangeChanged) {
      this._load();
      return;
    }

    // Refresh when any tracked entity changes state.
    const changed = this._config.series.some((s) => {
      const a = old ? old.states[s.entity] : undefined;
      const b = hass.states[s.entity];
      const stateChanged = (a ? a.state : undefined) !== (b ? b.state : undefined);
      if (!s.attribute) return stateChanged;
      const aAttribute = a?.attributes?.[s.attribute];
      const bAttribute = b?.attributes?.[s.attribute];
      return stateChanged || aAttribute !== bAttribute;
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

    const window = this._resolveWindow();
    this._window = window;
    const { start, end } = window;
    const entityIds = [...new Set(this._config.series.map((s) => s.entity))];
    const path =
      `history/period/${start.toISOString()}?filter_entity_id=${encodeURIComponent(entityIds.join(","))}` +
      `&end_time=${encodeURIComponent(end.toISOString())}&significant_changes_only=0`;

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

  _resolveWindow(nowMs = Date.now()) {
    return resolveLiveTimeWindow(this._config, this._hass, nowMs);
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

    // Keep every update here; each series selects its timestamp + value and de-dups by timestamp.
    for (const id of entityIds) {
      out[id].sort((a, b) => {
        const aT = a.tUpdated ?? a.t ?? a.tChanged ?? 0;
        const bT = b.tUpdated ?? b.t ?? b.tChanged ?? 0;
        return aT - bT;
      });
    }
    return out;
  }

  _pushState(out, stateObj, entityIds, currentEntity) {
    if (!stateObj || typeof stateObj !== "object") return currentEntity;
    const entityId = stateObj.entity_id || stateObj.e || currentEntity;
    if (!entityId || !Object.prototype.hasOwnProperty.call(out, entityId)) return currentEntity;

    const tChanged = parseTimestamp(stateObj, false);
    const tUpdated = parseTimestamp(stateObj, true);
    const t = tChanged ?? tUpdated;
    if (t === null) return entityId;

    const rawStateValue = stateValue(stateObj);
    const rawState = rawStateValue === undefined || rawStateValue === null ? "" : String(rawStateValue);
    const attributes =
      stateObj.attributes && typeof stateObj.attributes === "object"
        ? stateObj.attributes
        : stateObj.a && typeof stateObj.a === "object"
          ? stateObj.a
          : {};

    out[entityId].push({
      t,
      tChanged,
      tUpdated,
      raw: rawState,
      attributes,
    });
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
    const attribute = series.attribute || null;

    for (const p of rawPoints) {
      let raw;
      if (attribute) {
        const attributes = p.attributes || {};
        if (!Object.prototype.hasOwnProperty.call(attributes, attribute)) continue;
        raw = attributes[attribute];
        // Attribute history never falls back to the entity's on/off/heat state.
        if (raw === undefined || raw === null) continue;
      } else {
        raw = p.raw;
      }

      const v = this._coerceValue(raw, series, seen);
      if (v === null) continue;

      let t;
      if (attribute) t = p.tUpdated ?? p.t ?? p.tChanged;
      else t = p.tChanged ?? p.t ?? p.tUpdated;
      if (t === null || t === undefined || !Number.isFinite(t)) continue;
      points.push({ t, v });
    }

    // State series use last_changed; attribute series use last_updated. De-dup by timestamp.
    points.sort((a, b) => a.t - b.t);
    const compact = [];
    for (const point of points) {
      const last = compact[compact.length - 1];
      if (last && last.t === point.t) compact[compact.length - 1] = point;
      else compact.push(point);
    }

    let effectiveType = series.valueType;
    if (effectiveType === "auto") effectiveType = seen.onoff ? "onoff" : "numeric";
    return { points: compact, effectiveType, entity: series.entity, axis: series.axis };
  }

  _buildModel() {
    const window = this._window || this._resolveWindow();
    const { startMs, endMs } = window;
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
          .dah-chart-wrap { position: relative; }
          .dah-chart text { pointer-events: none; }
          .dah-point-hit { fill: transparent; stroke: transparent; cursor: pointer; }
          .dah-point-hit:hover { fill: var(--primary-text-color, #fff); fill-opacity: 0.14; }
          .dah-tooltip { position: absolute; z-index: 4; pointer-events: none; max-width: min(320px, 90%); padding: 8px 10px; border: 1px solid var(--divider-color, #555); border-radius: 8px; background: var(--card-background-color, var(--primary-background-color, #fff)); color: var(--primary-text-color); box-shadow: 0 4px 18px rgba(0,0,0,0.28); font-size: 0.78rem; line-height: 1.35; }
          .dah-tooltip[hidden] { display: none; }
          .dah-tooltip-title { font-weight: 600; }
          .dah-tooltip-time { color: var(--secondary-text-color); margin: 3px 0; }
          .dah-tooltip-value { font-weight: 600; }
          .dah-status { color: var(--secondary-text-color); font-size: 0.9rem; padding: 20px 0; }
          .dah-error { color: var(--error-color, #c62828); font-size: 0.9rem; padding: 20px 0; }
        </style>
        <div class="dah">
          <div class="dah-header">
            <h2 class="dah-title">${title}</h2>
            <p class="dah-sub">${this._escape(this._periodLabel())} · left/right axes</p>
          </div>
          <div class="dah-legend">${legend}</div>
          <div class="dah-chart-wrap">
            ${body}
            <div class="dah-tooltip" role="tooltip" hidden></div>
          </div>
        </div>
      </ha-card>
    `;
  }
  _periodLabel() {
    const window = this._window;
    if (window && window.source === "custom") {
      const start = new Date(window.startMs).toLocaleString();
      const end = new Date(window.endMs).toLocaleString();
      return `${start} → ${end}`;
    }
    if (window && window.source === "preset") {
      return `Last ${formatDurationLabel(window.endMs - window.startMs)}`;
    }
    if (this._config.startTimeMs !== null && this._config.startTimeMs !== undefined) {
      const start = new Date(this._config.startTimeMs).toLocaleString();
      const end = new Date(this._config.endTimeMs).toLocaleString();
      return `${start} → ${end}`;
    }
    return `Last ${this._config.hoursToShow} hours`;
  }

  _renderChart(model) {
    const W = 1000;
    const requestedHeight = Number(this._config.chart_height ?? 340);
    const H = Number.isFinite(requestedHeight) && requestedHeight > 0 ? requestedHeight : 340;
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
    let pointTargets = "";
    for (const s of seriesModels) {
      const range = ranges[s.axis];
      if (!range || s.points.length === 0) continue;
      const color = this._escapeAttr(s.color);
      const sw = Number.isFinite(s.strokeWidth) ? s.strokeWidth : 2;
      const pts = s.points;

      for (const p of pts) {
        const px = xFor(p.t);
        const py = yFor(p.v, range);
        const seriesName = this._escapeAttr(s.name);
        const pointTime = this._escapeAttr(formatPointTimestamp(p.t));
        const pointValue = this._escapeAttr(formatPointValue(s, p.v));
        pointTargets += `<circle class="dah-point-hit" cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="8" data-series="${seriesName}" data-time="${pointTime}" data-value="${pointValue}" />`;
      }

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
        ${pointTargets}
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


const POPUP_CARD_TYPE = "dual-axis-history-popup-card";

function siblingEntity(hass, entityId, deviceClass, fallbackSuffix = null) {
  if (!hass || !entityId) return null;
  const states = hass.states || {};
  const registry = hass.entities || {};
  const deviceId = registry[entityId]?.device_id || null;

  // Prefer another sensor on the same physical device.
  for (const [id, stateObj] of Object.entries(states)) {
    if (id === entityId || !id.startsWith("sensor.")) continue;
    if ((stateObj?.attributes || {}).device_class !== deviceClass) continue;
    if (deviceId && registry[id]?.device_id !== deviceId) continue;
    return id;
  }

  // HA installations without registry exposure often use matching names.
  if (fallbackSuffix) {
    const inferred = entityId.replace(fallbackSuffix.from, fallbackSuffix.to);
    if (inferred !== entityId && states[inferred]) return inferred;
  }

  return null;
}

function popupSeriesFor(hass, entityId, config = {}) {
  const states = hass?.states || {};
  const tempState = states[entityId] || {};
  const tempAttributes = tempState.attributes || {};
  const series = [
    {
      entity: entityId,
      name: "Temperature",
      axis: "left",
      unit: tempAttributes.unit_of_measurement || "°C",
      color: config.temperature_color || "#4fc3f7",
    },
  ];

  const humidityEntity = siblingEntity(hass, entityId, "humidity", {
    from: /_temperature\b/g,
    to: "_humidity",
  });
  if (humidityEntity) {
    const humidityAttributes = (states[humidityEntity] || {}).attributes || {};
    series.push({
      entity: humidityEntity,
      name: "Humidity",
      axis: "right",
      unit: humidityAttributes.unit_of_measurement || "%",
      color: config.humidity_color || "#81c784",
    });
  }
  return series;
}

class DualAxisHistoryPopupCard extends HTMLElement {
  setConfig(config) {
    if (!config || typeof config !== "object") throw new Error(`${POPUP_CARD_TYPE}: config is required`);
    this._config = { ...config };
    this._renderInner();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._innerCard) this._innerCard.hass = hass;
  }

  getCardSize() {
    return 1;
  }

  connectedCallback() {
    this._renderInner();
  }

  constructor() {
    super();
    this.addEventListener("click", (event) => this._onClick(event));
  }

  _renderInner() {
    if (!this._config) return;
    const innerType = (this._config.inner_type || "custom:mushroom-template-card").replace(/^custom:/, "");
    const innerConfig = { ...this._config };
    delete innerConfig.type;
    delete innerConfig.inner_type;
    delete innerConfig.popup_title;
    delete innerConfig.popup_hours_to_show;
    delete innerConfig.temperature_color;
    delete innerConfig.humidity_color;
    delete innerConfig.popup;

    const entity = this._config.entity || this._config.entity_id;
    if (entity) innerConfig.entity = entity;
    innerConfig.tap_action = { action: "none" };
    innerConfig.hold_action = { action: "none" };
    innerConfig.double_tap_action = { action: "none" };

    this.replaceChildren();
    const innerCard = document.createElement(innerType);
    this._innerCard = innerCard;
    if (typeof innerCard.setConfig === "function") innerCard.setConfig(innerConfig);
    if (this._hass) innerCard.hass = this._hass;
    this.appendChild(innerCard);
  }

  _onClick(event) {
    if (!this._config || !this._hass) return;
    const entity = this._config.entity || this._config.entity_id;
    if (!entity) return;
    event.preventDefault();
    event.stopPropagation();
    this._openPopup(entity);
  }

  _openPopup(entity) {
    const states = this._hass.states || {};
    const attributes = (states[entity] || {}).attributes || {};
    const friendlyName = attributes.friendly_name || entity;
    const title = this._config.popup_title || `${friendlyName} history`;
    const hoursToShow = Number(this._config.popup_hours_to_show ?? 24);
    const series = popupSeriesFor(this._hass, entity, this._config);

    const dialog = document.createElement("ha-dialog");
    dialog.heading = title;
    dialog.setAttribute("heading", title);
    dialog.setAttribute("type", "form");
    dialog.style.setProperty("--mdc-dialog-min-width", "min(960px, 95vw)");
    dialog.style.setProperty("--mdc-dialog-max-width", "min(1100px, 95vw)");
    dialog.style.setProperty("--mdc-dialog-max-height", "95vh");

    const content = document.createElement("div");
    content.style.width = "100%";
    content.style.minWidth = "min(320px, 80vw)";
    content.style.padding = "0";

    const historyCard = document.createElement(CARD_TYPE);
    historyCard.style.display = "block";
    historyCard.style.width = "100%";
    historyCard.setConfig({
      type: `custom:${CARD_TYPE}`,
      title: this._config.popup_title || "Temperature & Humidity",
      hours_to_show: Number.isFinite(hoursToShow) && hoursToShow > 0 ? hoursToShow : 24,
      chart_height: 680,
      click_to_expand: false,
      series,
      left_axis: { title: "Temperature", ...(this._config.popup?.left_axis || {}) },
      right_axis: { title: "Humidity", ...(this._config.popup?.right_axis || {}) },
      ...(this._config.popup || {}),
    });
    historyCard._render?.();
    historyCard.hass = this._hass;
    content.appendChild(historyCard);

    const historyEntities = series.map((item) => item.entity).filter(Boolean);
    const openFullHistory = (event = null) => {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      let period;
      try {
        period = resolveTimeWindow(historyCard._config || { hoursToShow });
      } catch (_err) {
        period = resolveTimeWindow({ hoursToShow: 24 });
      }
      const url = fullHistoryPath(historyEntities, period.start, period.end);
      dialog.open = false;
      window.history.pushState(null, "", url);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    };

    historyCard.addEventListener("click", (event) => openFullHistory(event));

    const historyButton = document.createElement("button");
    historyButton.type = "button";
    historyButton.className = "dah-open-history";
    historyButton.textContent = "Open history";
    historyButton.style.display = "inline-block";
    historyButton.style.margin = "12px 0 0 0";
    historyButton.style.padding = "8px 14px";
    historyButton.style.border = "0";
    historyButton.style.borderRadius = "8px";
    historyButton.style.background = "var(--primary-color, #03a9f4)";
    historyButton.style.color = "var(--text-primary-color, #fff)";
    historyButton.style.cursor = "pointer";
    historyButton.addEventListener("click", (event) => openFullHistory(event));
    content.appendChild(historyButton);

    const close = document.createElement("mwc-button");
    close.slot = "secondaryAction";
    close.textContent = "Close";
    close.addEventListener("click", (event) => { event.stopPropagation(); dialog.open = false; });
    dialog.appendChild(close);
    dialog.appendChild(content);

    dialog.addEventListener("closed", () => dialog.remove(), { once: true });
    document.body.appendChild(dialog);
    dialog.open = true;
  }
}

if (!customElements.get(POPUP_CARD_TYPE)) {
  customElements.define(POPUP_CARD_TYPE, DualAxisHistoryPopupCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === POPUP_CARD_TYPE)) {
  window.customCards.push({
    type: POPUP_CARD_TYPE,
    name: "Dual Axis History Popup Card",
    description: "Entity tile that opens temperature + humidity dual-axis history in a modal.",
    documentationURL: "https://github.com/rmccarter721/lovelace-dual-axis-history-card",
  });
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
  DualAxisHistoryPopupCard,
  fullHistoryPath,
  normalizeAxis,
  normalizeEntityRef,
  popupSeriesFor,
  siblingEntity,
  normalizeSeries,
  parseDurationMs,
  parseTimestampInput,
  formatDurationLabel,
  resolveLiveTimeWindow,
  resolveTimeWindow,
};
