# Dual Axis History Card

A Home Assistant Lovelace card that graphs the history of multiple entities on the same chart, with each series assigned to a **left** or **right** Y axis.

![Dual Axis History Card screenshot](docs/screenshot.svg)

It is useful for comparing related values with different units or ranges, such as temperature + humidity, or temperature + a heater on/off state.

This card is **read-only**. It loads history via Home Assistant's history API and never changes entity states.

## Features

- Graph 2 or more entities on one chart
- Two Y axes: `left` and `right`
- Assign any series to either axis
- Supports numeric sensors and on/off entities
- On/off values are plotted as `1` (on) / `0` (off) with stepped lines
- When an axis contains only on/off series, it is pinned to `off/on` (`0/1`)
- Shared X time axis, responsive SVG chart
- Per-point hover tooltips with series, exact timestamp, value, and unit; on/off shown as `1` / `0`
- Numeric **attribute history**, including multiple attributes from one entity; climate `current_temperature`, `temperature`, `target_temp_low`, `target_temp_high`
- Optional `chart_height`
- Rolling windows (`hours_to_show`) or explicit `start_time` / `end_time`
- Shared range picker: `range_entity`, `start_time_entity`, `end_time_entity` read Home Assistant helpers (`input_select`, `input_datetime`); one picker can drive many cards; `Custom`, `6h`, `24h`, `3d`, `7d`, `1 week`, `Last 24 hours`, … presets or explicit ranges; static config is the fallback
- Optional `left` / `right` axis titles and numeric `min` / `max`
- Per-entity `color`, name, unit, axis, type, and stroke width
- Read-only (no service calls, no entity/history mutations)

## Installation (HACS)

1. In HACS, open **Frontend**.
2. Open the three-dot menu and choose **Custom repositories**.
3. Add `https://github.com/rmccarter721/lovelace-dual-axis-history-card` as category **Dashboard**.
4. Install **Dual Axis History Card**.
5. Reload browser resources when prompted.

Manual resource URL (when installed via HACS):

```yaml
url: /hacsfiles/lovelace-dual-axis-history-card/dual-axis-history-card.js
type: module
```

## Manual installation

1. Copy `dual-axis-history-card.js` to `config/www/dual-axis-history-card.js`.
2. Add a Lovelace resource:
   - URL: `/local/dual-axis-history-card.js?v=1`
   - Type: `JavaScript Module`
3. Refresh the browser.

## Usage

Same card for any number of series; no separate dual- or multi-entity card is needed. Temperature + humidity on the left axis, heater on/off on the right axis:

```yaml
type: custom:dual-axis-history-card
title: Sensory + Heater
hours_to_show: 24
series:
  - entity: sensor.sensorysensor_temperature
    name: Temperature
    axis: left
    unit: "°C"
  - entity: sensor.sensorysensor_humidity
    name: Humidity
    axis: left
    unit: "%"
  - entity: switch.johnny_sensory_heater
    name: Heater
    axis: right
    value_type: onoff
    color: "#ffb74d"
```

### Optional axis titles and bounds

```yaml
type: custom:dual-axis-history-card
title: Sensory + Heater
hours_to_show: 24
left_axis:
  title: Temperature / Humidity
  min: 0
  max: 100
right_axis:
  title: Heater
series:
  - entity: sensor.sensorysensor_temperature
    name: Temperature
    axis: left
    unit: "°C"
    color: "#4fc3f7"
  - entity: sensor.sensorysensor_humidity
    name: Humidity
    axis: left
    unit: "%"
    color: "#81c784"
  - entity: switch.johnny_sensory_heater
    name: Heater
    axis: right
    value_type: onoff
    color: "#ffb74d"
```

All bounds are optional. `title`, `min`, and `max` can be used independently. Numeric bounds are shared per axis; when `min` / `max` are omitted, that side auto-scales. An on/off-only side defaults to `0` / `1`, unless explicit bounds are supplied. `min` must be less than `max` when both are set.

Numeric on both axes (temperature + humidity):

```yaml
type: custom:dual-axis-history-card
title: Temperature & Humidity
hours_to_show: 24
series:
  - entity: sensor.living_room_temperature
    name: Temperature
    axis: left
    unit: "°C"
  - entity: sensor.living_room_humidity
    name: Humidity
    axis: right
    unit: "%"
```

### Attribute-based history

Set optional per-series `attribute` to graph an entity attribute instead of its primary `state`. Multiple series can use the same entity with different attributes.

Climate **current + target temperature**, matching Home Assistant history:

```yaml
type: custom:dual-axis-history-card
title: Office Radiator
hours_to_show: 24
series:
  - entity: climate.office_office_radiator
    attribute: current_temperature
    name: Current
    axis: left
    unit: "°C"
  - entity: climate.office_office_radiator
    attribute: temperature
    name: Target
    axis: left
    unit: "°C"
```

In `heat_cool` mode, `temperature` is absent; use `target_temp_low` and `target_temp_high` series instead. Attribute series are numeric by default (`value_type: auto`) unless values are explicitly on/off; explicitly invalid or missing attribute values are skipped, **never** replaced with the entity's `heat` / `off` / `on` state.

- State series use `last_changed`.
- Attribute series use `last_updated`, so attribute-only updates are retained.
- History requests include attributes; `significant_changes_only=0`; no `minimal_response`.
- Changes to either `state` or a configured attribute trigger refresh (subject to the existing 15-second throttle).
- `attribute` takes precedence when set; omitted means current-state behavior is unchanged.

### Time period

Choose a rolling window (default `hours_to_show: 24`):

```yaml
hours_to_show: 2      # any positive number of hours
```

Or choose an explicit absolute period on the **same card**; no separate card is required:

```yaml
start_time: "2026-12-11T00:00:00Z"
end_time: "2026-12-12T00:00:00Z"
# hours_to_show is ignored when start_time + end_time are both set
```

`start_time` / `end_time` accept ISO 8601 timestamps with a timezone (recommended), other valid JavaScript `Date` strings, epoch milliseconds, or `Date` objects. They must be provided together, `start_time` must be earlier than `end_time`, and the period must be valid. If neither is set, `hours_to_show` controls the rolling window ending at the current time. When `hours_to_show` is supplied it must be positive, but it is ignored for an explicit `start_time` + `end_time` period.

### Share a picker across cards (`range_entity`, `start_time_entity`, `end_time_entity`)

Point any number of cards at shared Home Assistant helpers so one picker drives every chart. Nothing renders the picker for you; add a built-in **Entities** card containing the helpers (or Tile cards); Home Assistant supplies the native dropdown / date / time widgets. Create the helpers once in **Settings → Helpers**.

Suggested helpers:

- `input_select.history_range` — options: `Last 6 hours`, `Last 12 hours`, `Last 24 hours`, `Last 3 days`, `Last 7 days`, `Custom`
- `input_datetime.history_range_start`, `input_datetime.history_range_end` — date + time

```yaml
type: custom:dual-axis-history-card
title: History
hours_to_show: 24                       # fallback if helpers are missing
range_entity: input_select.history_range
start_time_entity: input_datetime.history_range_start
end_time_entity: input_datetime.history_range_end
series:
  - entity: sensor.temperature
    axis: left
```

The window is re-evaluated on every reload, and any change to `range_entity` / `start_time_entity` / `end_time_entity` triggers an immediate reload.

**Resolution order:**

1. `range_entity` state `Custom` (anything starting with "custom") → absolute range from `start_time_entity` + `end_time_entity`. Both must exist, not be `unknown` / `unavailable`, and `start < end`. `input_datetime` values are read as local time; the `timestamp` attribute is preferred when present.
2. `range_entity` state matching a duration → rolling window with `end_time = now`. Accepted: `6h`, `24h`, `3d`, `1 week`, `Last 6 hours`, `Last 24 hours`, `Last 3 days`, `Last 7 days`, plain number (hours); `m` / `h` / `d` / `w` or `minutes` / `hours` / `days` / `weeks`. Unrecognized or `unknown` states fall through.
3. `start_time_entity` + `end_time_entity` with no `range_entity` → absolute range.
4. Otherwise static `start_time` / `end_time`, then `hours_to_show`.

If a helper is missing, unavailable, or invalid, the card falls back rather than erroring. Half-configuration in YAML (`start_time_entity` without `end_time_entity`, non-string values, malformed entity ids) is rejected. The expanded (click-to-expand) view inherits the range source.

To make `Custom` sync when a user edits the datetimes, add an automation: trigger on `start_time_entity` / `end_time_entity` state change; if `range_entity != 'Custom'`, `input_select.select_option` `Custom`.

## Options

| Name | Required | Default | Description |
| --- | --- | --- | --- |
| `type` | yes | - | Must be `custom:dual-axis-history-card`. |
| `series` | yes | - | List of series to plot. Each series must have an `entity`. |
| `title` | no | `History` | Card title. |
| `hours_to_show` | no | `24` | Rolling history window in hours. Fallback when no helper/absolute period resolves. |
| `chart_height` | no | `340` | SVG viewBox height; rendered height scales responsively. |
| `click_to_expand` | no | `true` | Click a chart to open a larger modal; inside it, **Open history** / chart click opens full History for all series. |
| `start_time` | no | - | Explicit absolute period start; requires `end_time`. Static fallback. |
| `end_time` | no | - | Explicit absolute period end; requires `start_time`. Static fallback. |
| `range_entity` | no | - | `input_select` / sensor holding `Custom`, `unknown`, or a duration (`6h`, `Last 24 hours`, `7d`, `1 week`, …). `Custom` selects `start_time_entity` / `end_time_entity`. |
| `start_time_entity` | no | - | `input_datetime` helper / sensor with absolute start; requires `end_time_entity`. |
| `end_time_entity` | no | - | `input_datetime` helper / sensor with absolute end; requires `start_time_entity`. |
| `refresh_interval` | no | `0` | Optional refresh interval in seconds (`0` disables timer refresh). |
| `left_axis` | no | - | `{ title, min, max }`, all optional, for the shared left Y axis. |
| `right_axis` | no | - | `{ title, min, max }`, all optional, for the shared right Y axis. |

### Series options

| Name | Required | Default | Description |
| --- | --- | --- | --- |
| `entity` | yes | - | Home Assistant entity ID. |
| `attribute` | no | - | Entity attribute to plot instead of primary `state`; string. Multiple series may share an entity. |
| `name` | no | entity ID | Legend label. |
| `axis` | no | `left` | Which Y axis to use: `left` or `right`. |
| `unit` | no | `""` | Unit label shown in legend/current value. |
| `value_type` | no | `auto` | `auto`, `numeric`, or `onoff`. `onoff` maps on/off-like states to `1/0`. |
| `color` | no | palette | Line color (CSS color value). |
| `stroke_width` | no | `2` | Line width in pixels. |

## Notes

- On/off states such as `on/off`, `true/false`, `1/0`, `open/closed`, `locked/unlocked` are supported.
- `unknown`/`unavailable` states are skipped.
- Numeric series assigned to the same axis share that axis scale.
- This card uses the Home Assistant history API and the browser's existing HA session.

### Entity-click popup wrapper

Use `custom:dual-axis-history-popup-card` around an entity card when you want clicking an entity to open a modal. From the modal, **Open history** or clicking the chart opens Home Assistant **History** with every series entity selected for the chart's current period. The main card click opens this larger modal; it is not bypassed. The wrapper preserves the inner card, suppresses its normal click action, and renders `dual-axis-history-card`. By default it finds humidity on the same device (or matching `_temperature` / `_humidity` entity name) and creates:

- temperature on the **left** axis;
- humidity on the **right** axis.

```yaml
type: custom:dual-axis-history-popup-card
entity: sensor.sensorysensor_temperature
# inner card fields are passed through; inner_type defaults to custom:mushroom-template-card
popup_title: Temperature & Humidity
popup_hours_to_show: 24
temperature_color: "#4fc3f7"
humidity_color: "#81c784"
popup:                         # optional overrides passed to dual-axis-history-card
  left_axis:
    title: Temperature
  right_axis:
    title: Humidity
```

## Development

Plain vanilla JS web component (no runtime build step). Edit `dual-axis-history-card.js` and reload the Lovelace resource.

Tests use [Vitest](https://vitest.dev/) and no browser build; Node.js 22+ is recommended for development:

```bash
npm install
npm test
npm run check
```

## License

MIT
