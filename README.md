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

Temperature + humidity on the left axis, heater on/off on the right axis:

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
```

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

## Options

| Name | Required | Default | Description |
| --- | --- | --- | --- |
| `type` | yes | - | Must be `custom:dual-axis-history-card`. |
| `series` | yes | - | List of series to plot. Each series must have an `entity`. |
| `title` | no | `History` | Card title. |
| `hours_to_show` | no | `24` | History window in hours. |
| `refresh_interval` | no | `0` | Optional refresh interval in seconds (`0` disables timer refresh). |

### Series options

| Name | Required | Default | Description |
| --- | --- | --- | --- |
| `entity` | yes | - | Home Assistant entity ID. |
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

## Development

Plain vanilla JS web component (no build step). Edit `dual-axis-history-card.js` and reload the Lovelace resource.

## License

MIT
