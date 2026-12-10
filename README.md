# CircuitLab Pocket Calculator Upgrade

This bundle updates the existing modular CircuitLab simulator while preserving its Canvas 2D drawing pipeline, MNA lifecycle, component registry, JSON serialization format, and collapsible sidebars.

## Files

Replace the corresponding files in your project:

- `js/config.js`
- `js/components.js`
- `js/physics.js`
- `js/ui.js`
- `js/main.js`

`js/wire.js` is included unchanged because the updated UI and solver still use the existing Wire class. Keep your existing `index.html`, CSS, and other project assets.

## New component

- Component ID: `calc-mcu`
- Display name: `CALC-ALU Pocket Calculator Controller (simulated)`
- 24-pin custom DIP-style drawing with ten digit inputs, ADD, SUB, EQ, CLR, VCC/GND, and two BCD output nibbles.
- Key detection is rising-edge triggered at greater than 2.5 V, with an operating supply threshold of 4.0 V.
- Outputs are two active-high BCD nibbles intended to feed two existing CD4511 decoder components.
- Calculator state is saved and restored using the existing component `serializeProps()` / `deserializeProps()` path.

### Important: 74C922 naming clarification

The `calc-mcu` component is a **custom simulator-only calculator controller**, shown with a `74C922-style` marking at the user's request. It is **not** a real 74C922 pin-compatible model. The genuine MM74C922 is an 18-pin keypad encoder: it scans a 4×4 key matrix and provides a four-bit key code plus data-available/handshake signals; it does not perform arithmetic or generate two BCD display buses. Its actual pinout and behavior are different. Do not use this custom 24-pin pinout to wire a physical 74C922. See the Fairchild/MM74C922 data sheet: https://www.ersinelektronik.com/class/INNOVAEditor/assets/Datasheets/74C922.pdf

## Pocket Calculator Demo Preset

Select **Pocket Calculator (0-9 Keypad + 2-Digit Display)** in the left sidebar's Demo Presets.

The preset builds:

- A standard 4×4 calculator key layout: `7 8 9 C / 4 5 6 + / 1 2 3 - / 0 =`.
- Fourteen momentary tactile buttons with editable labels and keyboard shortcuts.
- Keyboard mapping: `0`–`9`, `+`, `-`, `Enter` (=), and `Escape` (C).
- Fourteen 10 kΩ key-input pull-down resistors.
- One custom `calc-mcu` controller, two CD4511 decoders, two 7-segment displays, and fourteen 330 Ω segment resistors.
- A 5 V logic supply.

The first operand is entered, then `+` or `-` selects the operation. The second operand is entered and `=` calculates the result. The displayed range is `00`–`99`; negative subtraction results are clamped to `00`, and results above `99` are clamped to `99`. `C` resets the display to `00`.

## Validation

From this bundle's root, run:

```bash
npm test
```

The tests cover the earlier 74LS83/CD4511 models, the new 24-pin controller's pin map and key-edge behavior, two-digit BCD output, the built-in preset's component inventory and orthogonal wire geometry, and an end-to-end MNA test of `7 + 8 = 15` followed by `C` clearing the displays.
