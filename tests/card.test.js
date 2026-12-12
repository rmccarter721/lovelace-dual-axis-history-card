import { beforeAll, describe, expect, it } from "vitest";

let DualAxisHistoryCard;
let fullHistoryPath;
let normalizeAxis;
let normalizeSeries;
let parseTimestampInput;
let popupSeriesFor;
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
  normalizeSeries = mod.normalizeSeries;
  parseTimestampInput = mod.parseTimestampInput;
  popupSeriesFor = mod.popupSeriesFor;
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
