import { beforeAll, describe, expect, it } from "vitest";

let DualAxisHistoryCard;
let fullHistoryPath;
let normalizeAxis;
let normalizeEntityRef;
let normalizeSeries;
let parseDurationMs;
let parseTimestampInput;
let formatDurationLabel;
let popupSeriesFor;
let resolveLiveTimeWindow;
let resolveTimeWindow;
let siblingEntity;

beforeAll(async () => {
  globalThis.HTMLElement = class {};
  globalThis.window = {
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    customCards: [],
  };
  globalThis.customElements = { get: () => true, define: () => {} };

  const mod = await import("../dual-axis-history-card.js");
  DualAxisHistoryCard = mod.DualAxisHistoryCard;
  fullHistoryPath = mod.fullHistoryPath;
  normalizeAxis = mod.normalizeAxis;
  normalizeEntityRef = mod.normalizeEntityRef;
  normalizeSeries = mod.normalizeSeries;
  parseDurationMs = mod.parseDurationMs;
  parseTimestampInput = mod.parseTimestampInput;
  formatDurationLabel = mod.formatDurationLabel;
  popupSeriesFor = mod.popupSeriesFor;
  resolveLiveTimeWindow = mod.resolveLiveTimeWindow;
  resolveTimeWindow = mod.resolveTimeWindow;
  siblingEntity = mod.siblingEntity;
});

function card(config = {}) {
  const instance = Object.create(DualAxisHistoryCard.prototype);
  instance._config = {
    title: "Test",
    hoursToShow: 24,
    startTimeMs: 1000,
    endTimeMs: 5000,
    series: [],
    axes: { left: { title: "", min: null, max: null }, right: { title: "", min: null, max: null } },
    ...config,
  };
  instance._historyByEntity = {};
  return instance;
}

function series(overrides = {}) {
  return {
    entity: "sensor.example",
    name: "Example",
    axis: "left",
    unit: "",
    color: "#4fc3f7",
    valueType: "auto",
    strokeWidth: 2,
    ...overrides,
  };
}

describe("configuration", () => {
  it("requires an entity and validates axis assignment", () => {
    expect(() => normalizeSeries({})).toThrow(/entity/);
    expect(() => normalizeSeries({ entity: "sensor.a", axis: "middle" })).toThrow(/axis/);
    expect(normalizeSeries({ entity: "sensor.a", axis: "RIGHT", color: "#fff" })).toMatchObject({
      entity: "sensor.a",
      axis: "right",
      color: "#fff",
    });
  });

  it("accepts optional per-axis titles and numeric min/max", () => {
    expect(normalizeAxis(undefined, "left_axis")).toEqual({ title: "", min: null, max: null });
    expect(normalizeAxis({ title: "Temperature", min: 10, max: "30" }, "left_axis")).toEqual({
      title: "Temperature",
      min: 10,
      max: 30,
    });
    expect(() => normalizeAxis({ min: "hot" }, "left_axis")).toThrow(/min.*numeric/);
    expect(() => normalizeAxis({ max: NaN }, "left_axis")).toThrow(/max.*numeric/);
    expect(() => normalizeAxis({ min: 30, max: 10 }, "left_axis")).toThrow(/min.*less.*max/);
  });
});

describe("time periods", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");

  it("uses hours_to_show for rolling windows", () => {
    const window = resolveTimeWindow({ hoursToShow: 2 }, now);
    expect(window.endMs - window.startMs).toBe(2 * 60 * 60 * 1000);
    expect(window.startMs).toBe(now - 2 * 60 * 60 * 1000);
    expect(window.endMs).toBe(now);
  });

  it("supports explicit absolute start/end periods", () => {
    const startTimeMs = Date.parse("2026-12-10T00:00:00Z");
    const endTimeMs = Date.parse("2026-12-11T12:30:00Z");
    expect(resolveTimeWindow({ hoursToShow: 999, startTimeMs, endTimeMs }, now)).toMatchObject({ startMs: startTimeMs, endMs: endTimeMs });
    expect(resolveTimeWindow({ hoursToShow: 999, startTimeMs, endTimeMs }, now).startMs).toBe(startTimeMs);
    expect(resolveTimeWindow({ hoursToShow: 999, startTimeMs, endTimeMs }, now).endMs).toBe(endTimeMs);
  });

  it("rejects incomplete, invalid, or reversed periods", () => {
    expect(() => resolveTimeWindow({ hoursToShow: 24, startTimeMs: 1 }, now)).toThrow(/together/);
    expect(() => resolveTimeWindow({ hoursToShow: 24, startTimeMs: 2, endTimeMs: 1 }, now)).toThrow(/earlier/);
    expect(() => resolveTimeWindow({ hoursToShow: 0 }, now)).toThrow(/hours/);
    expect(() => parseTimestampInput("not-a-time", "start_time")).toThrow(/valid timestamp/);
    expect(parseTimestampInput("2026-12-12T12:00:00Z", "start_time")).toBe(now);
  });
});

describe("multi-series value conversion", () => {
  it("maps on/off states to 1 and 0", () => {
    const instance = card();
    const convert = (raw, valueType = "onoff") =>
      instance._coerceValue(raw, series({ valueType }), { onoff: false });

    for (const raw of ["on", "ON", "true", "1", "open", "locked", "home", "heat"]) expect(convert(raw)).toBe(1);
    for (const raw of ["off", "FALSE", "0", "closed", "unlocked", "not_home", "idle", "standby"]) expect(convert(raw)).toBe(0);
    expect(convert("on", "numeric")).toBeNull();
  });

  it("keeps numeric values numeric and drops invalid states", () => {
    const instance = card();
    expect(instance._coerceValue("17.5", series({ valueType: "numeric" }), { onoff: false })).toBe(17.5);
    for (const raw of ["unknown", "unavailable", "none", "null", "nan", "", "NaN"]) {
      expect(instance._coerceValue(raw, series({ valueType: "auto" }), { onoff: false })).toBeNull();
    }
  });

  it("detects stepped on/off history in auto mode", () => {
    const instance = card();
    instance._config.series = [series({ entity: "switch.heater", valueType: "auto", axis: "right" })];
    instance._historyByEntity = { "switch.heater": [{ t: 1000, raw: "off" }, { t: 3000, raw: "on" }] };
    const model = instance._buildModel();
    expect(model.seriesModels[0].points.map((p) => p.v)).toEqual([0, 1]);
    expect(model.seriesModels[0].effectiveType).toBe("onoff");
    expect(model.ranges.right).toMatchObject({ min: 0, max: 1 });
  });
});

describe("shared axes, explicit bounds, titles, and rendering", () => {
  it("supports arbitrary series counts and shares scales per side", () => {
    const instance = card();
    instance._config.series = [
      series({ entity: "sensor.temperature", axis: "left", name: "Temperature" }),
      series({ entity: "sensor.humidity", axis: "left", name: "Humidity" }),
      series({ entity: "switch.heater", axis: "right", name: "Heater", valueType: "onoff" }),
      series({ entity: "sensor.other", axis: "right", name: "Other numeric", valueType: "numeric" }),
      series({ entity: "sensor.third", axis: "left", name: "Third" }),
    ];
    instance._historyByEntity = {
      "sensor.temperature": [{ t: 1000, raw: "17.8" }],
      "sensor.humidity": [{ t: 1000, raw: "61" }],
      "switch.heater": [{ t: 1000, raw: "off" }, { t: 3000, raw: "on" }],
      "sensor.other": [{ t: 1000, raw: "50" }],
      "sensor.third": [{ t: 1000, raw: "25" }],
    };

    const model = instance._buildModel();
    expect(model.seriesModels).toHaveLength(5);
    const leftValues = [17.8, 61, 25];
    const rightValues = [0, 1, 50];
    expect(model.ranges.left.min).toBeLessThan(Math.min(...leftValues));
    expect(model.ranges.left.max).toBeGreaterThan(Math.max(...leftValues));
    expect(model.ranges.right.min).toBeLessThan(Math.min(...rightValues));
    expect(model.ranges.right.max).toBeGreaterThan(Math.max(...rightValues));
  });

  it("applies optional per-axis min/max without affecting the other side", () => {
    const instance = card();
    instance._config.series = [series({ axis: "left" }), series({ entity: "sensor.b", axis: "right" })];
    instance._config.axes.left = { title: "Temperature", min: -10, max: 40 };
    instance._config.axes.right = { title: "Humidity", min: 0, max: 100 };
    instance._historyByEntity = { "sensor.example": [{ t: 1000, raw: "18" }], "sensor.b": [{ t: 1000, raw: "60" }] };

    const model = instance._buildModel();
    expect(model.ranges.left).toMatchObject({ min: -10, max: 40 });
    expect(model.ranges.right).toMatchObject({ min: 0, max: 100 });
  });

  it("applies one-sided min/max overrides", () => {
    const instance = card();
    instance._config.series = [series()];
    instance._config.axes.left.min = 0;
    instance._historyByEntity = { "sensor.example": [{ t: 1000, raw: "18" }] };
    expect(instance._buildModel().ranges.left.min).toBe(0);
  });

  it("renders rotated axis titles and numeric 0/1 ticks for onoff-only axes", () => {
    const instance = card();
    instance._config.series = [series({ valueType: "onoff", axis: "right" })];
    instance._config.axes.right.title = "Heater";
    instance._historyByEntity = { "sensor.example": [{ t: 1000, raw: "on" }] };
    const html = instance._renderChart(instance._buildModel());
    expect(html).toContain("Heater");
    expect(html).toContain("rotate(90");
    expect(html).toContain(">0</text>");
    expect(html).toContain(">1</text>");
  });

  it("renders stepped on/off output without mutating source state", () => {
    const instance = card();
    instance._config.series = [series({ valueType: "onoff", axis: "right" })];
    const rawPoints = [{ t: 1000, raw: "off" }, { t: 3000, raw: "on" }, { t: 4000, raw: "off" }];
    instance._historyByEntity = { "sensor.example": [...rawPoints] };
    const html = instance._renderChart(instance._buildModel());
    expect(html).toContain(" H ");
    expect(html).toContain(" V ");
    expect(instance._historyByEntity["sensor.example"]).toEqual(rawPoints);
  });
});


describe("entity popup wrapper", () => {
  it("puts temperature on the left axis and matching humidity on the right axis", () => {
    const temperature = "sensor.kitchen_temperature";
    const humidity = "sensor.kitchen_humidity";
    const hass = {
      states: {
        [temperature]: { attributes: { device_class: "temperature", unit_of_measurement: "°C" } },
        [humidity]: { attributes: { device_class: "humidity", unit_of_measurement: "%" } },
        "sensor.other_humidity": { attributes: { device_class: "humidity", unit_of_measurement: "%" } },
      },
      entities: {
        [temperature]: { device_id: "kitchen" },
        [humidity]: { device_id: "kitchen" },
        "sensor.other_humidity": { device_id: "other" },
      },
    };

    expect(siblingEntity(hass, temperature, "humidity", { from: /_temperature\b/g, to: "_humidity" })).toBe(humidity);
    expect(popupSeriesFor(hass, temperature)).toEqual([
      expect.objectContaining({ entity: temperature, name: "Temperature", axis: "left", unit: "°C" }),
      expect.objectContaining({ entity: humidity, name: "Humidity", axis: "right", unit: "%" }),
    ]);
  });

  it("falls back to matching entity names when registry device matching is unavailable", () => {
    const temperature = "sensor.sensorysensor_temperature";
    const humidity = "sensor.sensorysensor_humidity";
    const hass = { states: { [temperature]: { attributes: {} }, [humidity]: { attributes: {} } } };
    expect(popupSeriesFor(hass, temperature)).toEqual([
      expect.objectContaining({ axis: "left" }),
      expect.objectContaining({ entity: humidity, axis: "right" }),
    ]);
  });

  it("does not invent a humidity entity when none exists", () => {
    const hass = { states: { "sensor.temperature": { attributes: { device_class: "temperature" } } } };
    expect(popupSeriesFor(hass, "sensor.temperature")).toHaveLength(1);
  });
});

describe("point tooltips and chart height", () => {
  it("renders per-point hover targets with series, exact timestamp, and value", () => {
    const instance = card();
    instance._config.series = [series({ name: "Temperature", unit: "°C", valueType: "numeric" })];
    instance._config.axes.left = { title: "Temperature", min: null, max: null };
    instance._historyByEntity = { "sensor.example": [{ t: 1000, raw: "17.5" }, { t: 3000, raw: "18.25" }] };
    const html = instance._renderChart(instance._buildModel());

    expect(html).toContain('class="dah-point-hit"');
    expect(html).toContain('data-series="Temperature"');
    expect(html).toContain('data-value="17.5 °C"');
    expect(html).toContain('data-value="18.25 °C"');
    expect(html).toMatch(/data-time="[^"]+"/);
  });

  it("labels on/off point values as 1 or 0", () => {
    const instance = card();
    instance._config.series = [series({ valueType: "onoff", axis: "right" })];
    instance._historyByEntity = { "sensor.example": [{ t: 1000, raw: "off" }, { t: 3000, raw: "on" }] };
    const html = instance._renderChart(instance._buildModel());
    expect(html).toContain('data-value="0 (off)"');
    expect(html).toContain('data-value="1 (on)"');
  });

  it("supports an optional chart height and rejects invalid values", () => {
    const instance = card();
    instance._config.series = [series()];
    instance._config.chart_height = 680;
    instance._historyByEntity = { "sensor.example": [{ t: 1000, raw: "18" }] };
    expect(instance._renderChart(instance._buildModel())).toContain('viewBox="0 0 1000 680"');
    expect(() => DualAxisHistoryCard.prototype.setConfig.call({}, {
      series: [{ entity: "sensor.example" }],
      chart_height: -1,
    })).toThrow(/chart_height.*positive/);
  });
});


describe("full history navigation", () => {
  it("builds a History URL containing every unique series entity and the period", () => {
    const start = new Date("2026-12-11T00:00:00Z");
    const end = new Date("2026-12-12T00:00:00Z");
    const url = fullHistoryPath(
      ["sensor.temperature", "sensor.humidity", "switch.heater", "sensor.temperature", null],
      start,
      end,
    );
    const parsed = new URL(url, "http://localhost");
    expect(parsed.pathname).toBe("/history");
    expect(parsed.searchParams.get("entity_id")).toBe("sensor.temperature,sensor.humidity,switch.heater");
    expect(parsed.searchParams.get("start_date")).toBe(start.toISOString());
    expect(parsed.searchParams.get("end_date")).toBe(end.toISOString());
  });
});


describe("chart click expansion", () => {
  it("is enabled by default and can be disabled explicitly", () => {
    const instance = Object.create(DualAxisHistoryCard.prototype);
    instance._render = () => {};
    const base = { series: [{ entity: "sensor.example", axis: "left" }] };

    instance.setConfig(base);
    expect(instance._config.click_to_expand).toBe(true);
    instance.setConfig({ ...base, click_to_expand: false });
    expect(instance._config.click_to_expand).toBe(false);
  });
});

describe("attribute-based history series", () => {
  it("normalizes optional string attributes without changing state-only series", () => {
    expect(normalizeSeries({ entity: "climate.office_office_radiator", attribute: " current_temperature " })).toMatchObject({
      entity: "climate.office_office_radiator",
      attribute: "current_temperature",
    });
    expect(normalizeSeries({ entity: "sensor.temperature" }).attribute).toBeNull();
    expect(() => normalizeSeries({ entity: "climate.a", attribute: 12 })).toThrow(/attribute.*string/);
    expect(() => normalizeSeries({ entity: "climate.a", attribute: "" })).toThrow(/attribute.*not be empty/);
  });

  it("plots numeric climate current + target attributes on the same entity", () => {
    const instance = card();
    const entity = "climate.office_office_radiator";
    instance._config.series = [
      series({ entity, name: "Current", attribute: "current_temperature", valueType: "auto" }),
      series({ entity, name: "Target", attribute: "temperature", valueType: "auto" }),
    ];
    instance._historyByEntity = {
      [entity]: [
        { t: 3000, tChanged: 100, tUpdated: 3000, raw: "heat", attributes: { current_temperature: 19, temperature: 18 } },
        { t: 2000, tChanged: 100, tUpdated: 2000, raw: "heat", attributes: { current_temperature: 18.5, temperature: 18 } },
        { t: 4000, tChanged: 100, tUpdated: 4000, raw: "heat", attributes: { current_temperature: 19, temperature: 20 } },
      ],
    };

    const model = instance._buildModel();
    expect(model.seriesModels[0].points).toEqual([
      { t: 2000, v: 18.5 },
      { t: 3000, v: 19 },
      { t: 4000, v: 19 },
    ]);
    expect(model.seriesModels[1].points).toEqual([
      { t: 2000, v: 18 },
      { t: 3000, v: 18 },
      { t: 4000, v: 20 },
    ]);
    expect(model.seriesModels.every((s) => s.effectiveType === "numeric")).toBe(true);
  });

  it("supports heat_cool target_temp_low and target_temp_high attribute series", () => {
    const instance = card();
    const entity = "climate.office_office_radiator";
    instance._config.series = [
      series({ entity, name: "Low", attribute: "target_temp_low" }),
      series({ entity, name: "High", attribute: "target_temp_high" }),
    ];
    instance._historyByEntity = {
      [entity]: [{ t: 1000, tUpdated: 1000, raw: "heat_cool", attributes: { target_temp_low: 17, target_temp_high: 22 } }],
    };
    const model = instance._buildModel();
    expect(model.seriesModels.map((s) => s.points[0]?.v)).toEqual([17, 22]);
  });

  it("uses last_updated for attribute points and last_changed for state points", () => {
    const instance = card();
    const entity = "climate.office_office_radiator";
    instance._historyByEntity = {
      [entity]: [
        { t: 3000, tChanged: 1000, tUpdated: 3000, raw: "heat", attributes: { current_temperature: 19 } },
        { t: 2000, tChanged: 1000, tUpdated: 2000, raw: "heat", attributes: { current_temperature: 18 } },
      ],
    };
    const attribute = instance._seriesPoints(series({ entity, attribute: "current_temperature" }));
    const state = instance._seriesPoints(series({ entity, valueType: "onoff" }));
    expect(attribute.points.map((p) => p.t)).toEqual([2000, 3000]);
    expect(state.points).toEqual([{ t: 1000, v: 1 }]); // duplicate last_changed at 1000, same value; one de-duped point
  });

  it("skips missing or invalid attribute values and never falls back to entity state", () => {
    const instance = card();
    const entity = "climate.office_office_radiator";
    instance._historyByEntity = {
      [entity]: [
        { t: 1000, raw: "heat" }, // no attributes
        { t: 2000, raw: "off", attributes: {} },
        { t: 3000, raw: "heat", attributes: { current_temperature: null } },
        { t: 4000, raw: "heat", attributes: { current_temperature: "unknown" } },
        { t: 5000, raw: "heat", attributes: { current_temperature: "unavailable" } },
        { t: 6000, raw: "heat", attributes: { current_temperature: "nan" } },
        { t: 7000, raw: "heat", attributes: { current_temperature: "not-a-number" } },
        { t: 8000, raw: "heat", attributes: { current_temperature: 19 } },
      ],
    };
    const points = instance._seriesPoints(series({ entity, attribute: "current_temperature" })).points;
    expect(points).toEqual([{ t: 8000, v: 19 }]);
  });

  it("retains raw state + attributes and reads two attributes from one history event", () => {
    const instance = card();
    const entity = "climate.office_office_radiator";
    const start = new Date(1000).toISOString();
    const updated = new Date(3000).toISOString();
    const result = instance._normalizeHistory(
      [[
        {
          entity_id: entity,
          state: "heat",
          last_changed: start,
          last_updated: updated,
          attributes: { current_temperature: 19, temperature: 18 },
        },
      ]],
      [entity],
    );
    expect(result[entity][0]).toMatchObject({
      raw: "heat",
      attributes: { current_temperature: 19, temperature: 18 },
      tChanged: 1000,
      tUpdated: 3000,
    });
  });

  it("de-dups per series by selected timestamp", () => {
    const instance = card();
    const entity = "climate.office_office_radiator";
    instance._historyByEntity = {
      [entity]: [
        { t: 3000, tChanged: 1000, tUpdated: 3000, raw: "heat", attributes: { current_temperature: 19 } },
        { t: 2000, tChanged: 1000, tUpdated: 2000, raw: "heat", attributes: { current_temperature: 18 } },
        { t: 3000, tChanged: 1000, tUpdated: 3000, raw: "heat", attributes: { current_temperature: 19 } },
      ],
    };
    const points = instance._seriesPoints(series({ entity, attribute: "current_temperature" })).points;
    expect(points).toHaveLength(2);
  });
});

describe("attribute-only change detection + history request", () => {
  function hass(entity, state, attributes) {
    return { states: { [entity]: { state, attributes } } };
  }

  function liveInstance(seriesConfig) {
    const instance = Object.create(DualAxisHistoryCard.prototype);
    instance._initialized = true;
    instance._config = { series: seriesConfig };
    instance._lastFetch = Date.now();
    instance._scheduleTrailingRefresh = () => { instance._scheduled = (instance._scheduled || 0) + 1; };
    instance._load = () => { instance._loaded = (instance._loaded || 0) + 1; };
    return instance;
  }

  it("reloads when a configured attribute changes even when entity state is unchanged", () => {
    const entity = "climate.office_office_radiator";
    const instance = liveInstance([series({ entity, attribute: "current_temperature" })]);
    instance._hass = hass(entity, "heat", { current_temperature: 18 });
    instance.hass = hass(entity, "heat", { current_temperature: 19 });
    expect(instance._scheduled).toBe(1);
    expect(instance._loaded).toBeUndefined();
  });

  it("still reloads on state changes and does not reload when nothing relevant changed", () => {
    const entity = "climate.office_office_radiator";
    const instance = liveInstance([series({ entity, attribute: "current_temperature" })]);
    instance._hass = hass(entity, "heat", { current_temperature: 18 });
    instance.hass = hass(entity, "heat", { current_temperature: 18 });
    expect(instance._scheduled).toBeUndefined();
    instance._hass = hass(entity, "heat", { current_temperature: 18 });
    instance.hass = hass(entity, "off", { current_temperature: 18 });
    expect(instance._scheduled).toBe(1);
  });

  it("keeps the 15s throttle for attribute-only changes", () => {
    const entity = "climate.office_office_radiator";
    const instance = liveInstance([series({ entity, attribute: "current_temperature" })]);
    instance._lastFetch = 0;
    instance._hass = hass(entity, "heat", { current_temperature: 18 });
    instance.hass = hass(entity, "heat", { current_temperature: 19 });
    expect(instance._loaded).toBe(1);
    expect(instance._scheduled).toBeUndefined();
  });

  it("requests attributes, removes no_attributes, keeps significant_changes_only=0, and fetches duplicate entities once", async () => {
    const entity = "climate.office_office_radiator";
    let requestedPath = "";
    const instance = Object.create(DualAxisHistoryCard.prototype);
    instance._render = () => {};
    instance._config = {
      hoursToShow: 24,
      series: [
        { entity, attribute: "current_temperature" },
        { entity, attribute: "temperature" },
      ],
    };
    instance._historyByEntity = {};
    instance._hass = { callApi: async (_method, path) => { requestedPath = path; return []; } };
    await instance._load();
    expect(requestedPath).not.toContain("no_attributes");
    expect(requestedPath).not.toContain("minimal_response");
    expect(requestedPath).toContain("significant_changes_only=0");
    const query = new URL(`http://localhost/${requestedPath}`).searchParams;
    expect(query.get("filter_entity_id")).toBe(entity);
  });
});

describe("helper-driven time ranges", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const RANGE = "input_select.history_range";
  const START = "input_datetime.history_range_start";
  const END = "input_datetime.history_range_end";
  const states = (obj) => ({ states: obj });

  function inputDatetime(iso) {
    return { state: iso.replace("T", " ").replace(/Z$/, ""), attributes: { timestamp: Date.parse(iso) / 1000 } };
  }

  it("parses preset labels into durations", () => {
    expect(parseDurationMs("6h")).toBe(6 * 60 * 60 * 1000);
    expect(parseDurationMs("Last 24 hours")).toBe(24 * 60 * 60 * 1000);
    expect(parseDurationMs("3 days")).toBe(3 * 24 * 60 * 60 * 1000);
    expect(parseDurationMs("1 week")).toBe(7 * 24 * 60 * 60 * 1000);
    expect(parseDurationMs("24")).toBe(24 * 60 * 60 * 1000);
    for (const bad of ["custom", "Custom range", "unavailable", "unknown", "", null, "0h"]) {
      expect(parseDurationMs(bad)).toBeNull();
    }
    expect(formatDurationLabel(24 * 60 * 60 * 1000)).toBe("24 hours");
    expect(formatDurationLabel(72 * 60 * 60 * 1000)).toBe("3 days");
    expect(formatDurationLabel(30 * 60 * 1000)).toBe("30 minutes");
  });

  it("uses a duration helper as a rolling window ending now", () => {
    const hass = states({ [RANGE]: { state: "Last 6 hours", attributes: {} } });
    const window = resolveLiveTimeWindow({ hoursToShow: 24, rangeEntity: RANGE }, hass, now);
    expect(window.source).toBe("preset");
    expect(window.endMs).toBe(now);
    expect(window.startMs).toBe(now - 6 * 60 * 60 * 1000);
  });

  it("uses input_datetime helpers when the range helper says Custom", () => {
    const hass = states({
      [RANGE]: { state: "Custom", attributes: {} },
      [START]: inputDatetime("2026-12-10T08:00:00Z"),
      [END]: inputDatetime("2026-12-11T20:30:00Z"),
    });
    const window = resolveLiveTimeWindow(
      { hoursToShow: 24, rangeEntity: RANGE, startTimeEntity: START, endTimeEntity: END },
      hass,
      now,
    );
    expect(window.source).toBe("custom");
    expect(window.startMs).toBe(Date.parse("2026-12-10T08:00:00Z"));
    expect(window.endMs).toBe(Date.parse("2026-12-11T20:30:00Z"));
  });

  it("reads the datetime helpers without a range helper", () => {
    const hass = states({ [START]: inputDatetime("2026-12-11T00:00:00Z"), [END]: inputDatetime("2026-12-12T00:00:00Z") });
    const window = resolveLiveTimeWindow({ hoursToShow: 2, startTimeEntity: START, endTimeEntity: END }, hass, now);
    expect(window.source).toBe("custom");
    expect(window.endMs - window.startMs).toBe(24 * 60 * 60 * 1000);
  });

  it("falls back to the static window when helpers are missing, unavailable, or reversed", () => {
    const missing = resolveLiveTimeWindow(
      { hoursToShow: 24, rangeEntity: RANGE, startTimeEntity: START, endTimeEntity: END },
      states({}),
      now,
    );
    expect(missing.source).toBe("config");
    expect(missing.startMs).toBe(now - 24 * 60 * 60 * 1000);

    const unavailable = resolveLiveTimeWindow(
      { hoursToShow: 2, rangeEntity: RANGE },
      states({ [RANGE]: { state: "unavailable", attributes: {} } }),
      now,
    );
    expect(unavailable.source).toBe("config");
    expect(unavailable.endMs - unavailable.startMs).toBe(2 * 60 * 60 * 1000);

    const reversed = resolveLiveTimeWindow(
      {
        hoursToShow: 2,
        rangeEntity: RANGE,
        startTimeEntity: START,
        endTimeEntity: END,
      },
      states({
        [RANGE]: { state: "Custom", attributes: {} },
        [START]: inputDatetime("2026-12-12T00:00:00Z"),
        [END]: inputDatetime("2026-12-11T00:00:00Z"),
      }),
      now,
    );
    expect(reversed.source).toBe("config");
  });

  it("prefers an explicit static start/end when no helper resolves", () => {
    const startTimeMs = Date.parse("2026-12-01T00:00:00Z");
    const endTimeMs = Date.parse("2026-12-02T00:00:00Z");
    const window = resolveLiveTimeWindow({ hoursToShow: 24, startTimeMs, endTimeMs }, states({}), now);
    expect(window.source).toBe("config");
    expect(window.startMs).toBe(startTimeMs);
    expect(window.endMs).toBe(endTimeMs);
  });

  it("validates entity id config values", () => {
    expect(normalizeEntityRef(undefined, "range_entity")).toBeNull();
    expect(normalizeEntityRef("  ", "range_entity")).toBeNull();
    expect(normalizeEntityRef(" input_select.history_range ", "range_entity")).toBe("input_select.history_range");
    expect(() => normalizeEntityRef("history_range", "range_entity")).toThrow(/entity id/);
    expect(() => normalizeEntityRef(12, "range_entity")).toThrow(/string/);
  });

  it("reloads right away when a range helper changes", () => {
    const instance = Object.create(DualAxisHistoryCard.prototype);
    instance._initialized = true;
    instance._config = { series: [], rangeEntity: RANGE, startTimeEntity: START, endTimeEntity: END };
    instance._lastFetch = Date.now();
    instance._scheduleTrailingRefresh = () => { instance._scheduled = (instance._scheduled || 0) + 1; };
    instance._load = () => { instance._loaded = (instance._loaded || 0) + 1; };

    instance._hass = states({ [RANGE]: { state: "Last 6 hours", attributes: {} } });
    instance.hass = states({ [RANGE]: { state: "Last 24 hours", attributes: {} } });
    expect(instance._loaded).toBe(1);
    expect(instance._scheduled).toBeUndefined();

    instance._hass = states({ [START]: inputDatetime("2026-12-10T08:00:00Z") });
    instance.hass = states({ [START]: inputDatetime("2026-12-11T08:00:00Z") });
    expect(instance._loaded).toBe(2);
  });
});
