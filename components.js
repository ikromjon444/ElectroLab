/* CircuitLab component models and realistic Canvas 2D renderers. */
import {
  TERMINAL_HIT_RADIUS, GMIN, COLORS,
  clamp, roundRect, strokeLine, drawText, metalGradient, drawLead,
  hexagonPath, formatOhms, formatAmps, formatVolts, formatSignedVolts,
  formatSignedAmps, formatFarads, formatHenries, resistorBands,
  CMOS_LOGIC_THRESHOLD_RATIO, TTL_LOGIC_THRESHOLD, LOGIC_OUTPUT_RESISTANCE,
  CALCULATOR_KEY_THRESHOLD, CALCULATOR_MIN_SUPPLY, SEVEN_SEGMENT_DIGITS
} from './config.js';
import { fx } from './fx.js';
import { createArduinoUnoClass } from './arduino.js';

let nextComponentId = 1;
export function setNextComponentId(id) { nextComponentId = Math.max(nextComponentId, id); }

/**
 * Piecewise Shockley diode model with series resistance and optional Zener breakdown.
 */
function diodeOperatingPoint(vTerminal, {
  saturationCurrent = 1e-8,
  thermalVoltage = 0.052,
  seriesResistance = 0.05,
  threshold = 0,
  reverseLeakage = 1e-9,
  zenerVoltage = 0,
  zenerResistance = 4,
} = {}) {
  // Reverse Zener breakdown check
  if (zenerVoltage > 0 && vTerminal < -zenerVoltage) {
    const revOver = -vTerminal - zenerVoltage;
    const revG = 1 / Math.max(0.05, zenerResistance);
    const current = -(reverseLeakage + revOver * revG);
    return { current, conductance: revG };
  }

  const overdrive = vTerminal - threshold;
  if (overdrive <= 0) {
    const e = Math.exp(clamp(overdrive / thermalVoltage, -40, 0));
    const current = -reverseLeakage * (1 - e);
    const conductance = Math.max(GMIN, reverseLeakage * e / thermalVoltage);
    return { current, conductance };
  }

  let lo = 0, hi = overdrive;
  for (let k = 0; k < 44; k++) {
    const junction = (lo + hi) * 0.5;
    const exponent = clamp(junction / thermalVoltage, -40, 30);
    const current = saturationCurrent * (Math.exp(exponent) - 1);
    const f = junction + seriesResistance * current - overdrive;
    if (f > 0) hi = junction; else lo = junction;
  }
  const junction = (lo + hi) * 0.5;
  const expTerm = Math.exp(clamp(junction / thermalVoltage, -40, 30));
  const current = saturationCurrent * (expTerm - 1);
  const junctionG = saturationCurrent * expTerm / thermalVoltage;
  const conductance = Math.max(GMIN, junctionG / (1 + seriesResistance * junctionG));
  return { current, conductance };
}

/** Enhancement-mode MOSFET operating point (Vgs & Vds already polarity-adjusted). */
function mosfetOperatingPoint(vgs, vds, { threshold = 2, rdsOn = 0.05 } = {}) {
  const transition = 1.6;
  const overdrive = vgs - threshold;
  const fraction = clamp(overdrive / transition, 0, 1);
  const dfraction = overdrive > 0 && overdrive < transition ? 1 / transition : 0;
  const onConductance = 1 / Math.max(1e-4, rdsOn);
  const gds = GMIN + onConductance * fraction;
  const gm = onConductance * dfraction * vds;
  const current = gds * vds;
  return { current, gds, gm, fraction };
}

class Component {
  constructor(type, x, y) {
    this.id = nextComponentId++;
    this.type = type;
    this.x = x;
    this.y = y;
    this.bounds = { x0: -30, y0: -30, x1: 30, y1: 30 };
    this.terminals = [];       // [{ x, y, dx, dy, label }]
    this.nodes = [];
    this.vDrop = 0;
    this.iFlow = 0;
    this.rotation = 0;
  }

  get displayName() { return 'Component'; }

  toLocalPoint(px, py) {
    const a = -(this.rotation * Math.PI / 180);
    const dx = px - this.x, dy = py - this.y;
    return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
  }
  rotateVector(x, y) {
    const a = this.rotation * Math.PI / 180;
    return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
  }
  terminalPos(i) {
    const t = this.terminals[i], p = this.rotateVector(t.x, t.y);
    return { x: this.x + p.x, y: this.y + p.y };
  }
  terminalDir(i) { const t = this.terminals[i]; return this.rotateVector(t.dx, t.dy); }
  terminalKey(i) { return `${this.id}:${i}`; }

  containsPoint(px, py) {
    const b = this.bounds, p = this.toLocalPoint(px, py);
    return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
  }

  rotate90() { this.rotation = (this.rotation + 90) % 360; }

  terminalAt(px, py) {
    for (let i = 0; i < this.terminals.length; i++) {
      const p = this.terminalPos(i);
      if (Math.hypot(px - p.x, py - p.y) <= TERMINAL_HIT_RADIUS) return i;
    }
    return -1;
  }

  stamp(/* mna, guess, dt */) {}
  readResult(/* v, inject */) {}
  update(/* dt, time */) {}
  onClick() {}
  onPress() {}
  onRelease() {}

  getProperties() { return []; }
  getReadout() { return `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)}`; }
  serializeProps() { return {}; }
  deserializeProps(/* data */) {}

  drawBody(/* ctx, time */) {}

  draw(ctx, { selected = false, time = 0 } = {}) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation * Math.PI / 180);

    if (selected) {
      const b = this.bounds, p = 8;
      ctx.save();
      roundRect(ctx, b.x0 - p, b.y0 - p, b.x1 - b.x0 + p * 2, b.y1 - b.y0 + p * 2, 10);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.05)';
      ctx.fill();
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COLORS.selection;
      ctx.stroke();
      ctx.restore();
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    this.drawBody(ctx, time);

    ctx.setLineDash([]);
    for (const t of this.terminals) {
      ctx.beginPath();
      ctx.arc(t.x, t.y, 6, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.58)';
      ctx.stroke();
    }
    ctx.restore();
  }

  static drawPreview(canvas, comp) {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || 84, H = canvas.clientHeight || 60;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const b = comp.bounds;
    let x0 = b.x0, y0 = b.y0, x1 = b.x1, y1 = b.y1;
    for (const t of comp.terminals) {
      x0 = Math.min(x0, t.x - 8); x1 = Math.max(x1, t.x + 8);
      y0 = Math.min(y0, t.y - 8); y1 = Math.max(y1, t.y + 8);
    }
    const pad = 5;
    const s = Math.min((W - pad * 2) / (x1 - x0), (H - pad * 2) / (y1 - y0), 1);
    ctx.translate(W / 2 - ((x0 + x1) / 2) * s, H / 2 - ((y0 + y1) / 2) * s);
    ctx.scale(s, s);
    comp.x = 0; comp.y = 0;
    comp.draw(ctx, {});
  }
}

/* ========================================================================
   1. POWER & SWITCHES
   ======================================================================== */
class Battery extends Component {
  constructor(x, y) {
    super('battery', x, y);
    this.voltage = 9;
    this.internalResistance = 0.8;
    this.shorted = false;
    this.bounds = { x0: -35, y0: -52, x1: 35, y1: 56 };
    this.terminals = [
      { x: -20, y: -60, dx: 0, dy: -1, label: '−' },
      { x: 20, y: -60, dx: 0, dy: -1, label: '+' },
    ];
  }
  get displayName() { return '9V Battery'; }
  getProperties() {
    return [{ key: 'voltage', label: 'Voltage', type: 'number', unit: 'V', min: 1, max: 48, step: 0.5 }];
  }
  getReadout() { return `Terminal ${formatVolts(this.vDrop)} · supplying ${formatAmps(this.iFlow)}`; }
  serializeProps() { return { voltage: this.voltage }; }
  deserializeProps(d) { if (d.voltage) this.voltage = d.voltage; }

  readResult(v, inject) {
    const [n, p] = this.nodes;
    this.vDrop = v[p] - v[n];
    inject(1, this.iFlow);
    inject(0, -this.iFlow);
  }

  drawBody(ctx, time) {
    const L = -35, R = 35, T = -44, B = 56, W = 70;
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.35)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    roundRect(ctx, L, T, W, B - T, 7);
    let g = ctx.createLinearGradient(L, 0, R, 0);
    g.addColorStop(0, '#0a0d12'); g.addColorStop(0.3, '#2d3644');
    g.addColorStop(0.55, '#1a2029'); g.addColorStop(1, '#06080b');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRect(ctx, L, T, W, B - T, 7);
    ctx.clip();
    g = ctx.createLinearGradient(L, 0, R, 0);
    g.addColorStop(0, '#7a3f1d'); g.addColorStop(0.3, '#e29a63');
    g.addColorStop(0.55, '#b9693a'); g.addColorStop(1, '#6a3216');
    ctx.fillStyle = g;
    ctx.fillRect(L, T, W, 46);
    ctx.fillStyle = '#f5c451';
    ctx.fillRect(L, 2, W, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.fillRect(L + 6, T, 8, B - T);
    ctx.restore();

    drawText(ctx, `${+this.voltage.toFixed(1)}V`, 0, -16, '#2a1206', 22, 800);
    drawText(ctx, '−', -20, -34, '#2a1206', 15, 800);
    drawText(ctx, '+', 20, -34, '#2a1206', 15, 800);
    drawText(ctx, 'ALKALINE', 0, 22, '#d9894f', 9, 700);
    drawText(ctx, 'DC BATTERY', 0, 36, '#94a3b8', 8, 600);

    roundRect(ctx, L + 2, -52, W - 4, 9, 3);
    ctx.fillStyle = metalGradient(ctx, 0, -52, 0, -43);
    ctx.fill();
    ctx.lineWidth = 0.8; ctx.strokeStyle = '#64748b'; ctx.stroke();

    hexagonPath(ctx, -20, -56, 9.5);
    ctx.fillStyle = metalGradient(ctx, -29, -65, -11, -47);
    ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = '#475569'; ctx.stroke();
    ctx.beginPath(); ctx.arc(-20, -56, 4.4, 0, Math.PI * 2);
    ctx.fillStyle = '#1e293b'; ctx.fill(); ctx.strokeStyle = '#94a3b8'; ctx.stroke();

    ctx.beginPath(); ctx.arc(20, -56, 7.6, 0, Math.PI * 2);
    ctx.fillStyle = metalGradient(ctx, 12, -64, 28, -48);
    ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = '#475569'; ctx.stroke();
    ctx.beginPath(); ctx.arc(20, -56, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#cbd5e1'; ctx.fill(); ctx.strokeStyle = '#64748b'; ctx.stroke();

    if (this.shorted) {
      const a = 0.5 + 0.5 * Math.sin(time * 14);
      roundRect(ctx, L - 3, T - 10, W + 6, B - T + 13, 9);
      ctx.lineWidth = 3;
      ctx.strokeStyle = `rgba(220, 38, 38, ${0.45 + 0.5 * a})`;
      ctx.stroke();
    }
  }
}

class DCPowerSupply extends Component {
  constructor(x, y) {
    super('psu', x, y);
    this.voltage = 5.0;
    this.internalResistance = 0.1;
    this.shorted = false;
    this.bounds = { x0: -56, y0: -48, x1: 56, y1: 48 };
    this.terminals = [
      { x: -30, y: 60, dx: 0, dy: 1, label: '−' },
      { x: 30, y: 60, dx: 0, dy: 1, label: '+' },
    ];
  }
  get displayName() { return 'DC Bench Supply'; }
  getProperties() {
    return [{ key: 'voltage', label: 'Voltage', type: 'number', unit: 'V', min: 0, max: 60, step: 0.5 }];
  }
  getReadout() { return `Out ${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)}`; }
  serializeProps() { return { voltage: this.voltage }; }
  deserializeProps(d) { if (d.voltage !== undefined) this.voltage = d.voltage; }

  readResult(v, inject) {
    const [n, p] = this.nodes;
    this.vDrop = v[p] - v[n];
    inject(1, this.iFlow);
    inject(0, -this.iFlow);
  }

  drawBody(ctx) {
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.34)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -56, -48, 112, 96, 10);
    const body = ctx.createLinearGradient(-56, -48, 56, 48);
    body.addColorStop(0, '#475569'); body.addColorStop(0.5, '#334155'); body.addColorStop(1, '#1e293b');
    ctx.fillStyle = body; ctx.fill();
    ctx.restore();

    roundRect(ctx, -50, -42, 100, 84, 7);
    ctx.fillStyle = '#0f172a'; ctx.fill();
    ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1; ctx.stroke();

    // Digital readout
    roundRect(ctx, -42, -34, 84, 34, 5);
    ctx.fillStyle = '#020617'; ctx.fill();
    ctx.strokeStyle = '#334155'; ctx.stroke();
    drawText(ctx, `${this.voltage.toFixed(1)} V`, -36, -22, '#38bdf8', 13, 800, 'left');
    drawText(ctx, `${formatAmps(this.iFlow)}`, -36, -8, '#4ade80', 10, 700, 'left');

    drawText(ctx, 'DC BENCH PSU', 0, 12, '#94a3b8', 8, 700);

    // Binding posts
    for (const [x, col, lbl] of [[-30, '#1e293b', 'GND'], [30, '#dc2626', '+V']]) {
      drawLead(ctx, x, 38, x, 60);
      ctx.beginPath(); ctx.arc(x, 32, 8, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#cbd5e1'; ctx.stroke();
      drawText(ctx, lbl, x, 20, '#e2e8f0', 7.5, 800);
    }
  }
}

class Switch extends Component {
  constructor(x, y) {
    super('switch', x, y);
    this.closed = false;
    this.label = '';
    this.leverAngle = -28;
    this.bounds = { x0: -46, y0: -60, x1: 46, y1: 26 };
    this.terminals = [
      { x: -60, y: 0, dx: -1, dy: 0, label: 'A' },
      { x: 60, y: 0, dx: 1, dy: 0, label: 'B' },
    ];
  }
  get displayName() { return 'Toggle Switch'; }
  getProperties() { return [
    { key: 'label', label: 'Switch label', type: 'text', maxLength: 10 },
    { key: 'closed', label: 'Closed', type: 'checkbox' },
  ]; }
  getReadout() { return this.closed ? `Closed · ${formatAmps(this.iFlow)}` : 'Open · no current'; }
  onClick() { this.closed = !this.closed; }
  serializeProps() { return { closed: this.closed, label: this.label }; }
  deserializeProps(d) { this.closed = !!d.closed; if (d.label !== undefined) this.label = String(d.label).slice(0, 10); }

  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], this.closed ? 200 : GMIN); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd * (this.closed ? 200 : GMIN);
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  update(dt) {
    const target = this.closed ? 28 : -28;
    this.leverAngle += (target - this.leverAngle) * (1 - Math.exp(-dt * 18));
  }
  drawBody(ctx) {
    for (const s of [-1, 1]) {
      const x = s > 0 ? 36 : -60;
      roundRect(ctx, x, -5, 24, 10, 3);
      ctx.fillStyle = metalGradient(ctx, 0, -5, 0, 5); ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = '#64748b'; ctx.stroke();
    }
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.35)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -44, -24, 88, 48, 8);
    const base = ctx.createLinearGradient(0, -24, 0, 24);
    base.addColorStop(0, '#4a5466'); base.addColorStop(1, '#1f2530');
    ctx.fillStyle = base; ctx.fill(); ctx.restore();

    roundRect(ctx, -28, -19, 56, 25, 6);
    ctx.fillStyle = metalGradient(ctx, -28, -19, 28, 6); ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = '#64748b'; ctx.stroke();

    drawText(ctx, 'OFF', -24, 15, this.closed ? '#94a3b8' : '#fb923c', 9, 800);
    drawText(ctx, 'ON', 24, 15, this.closed ? '#4ade80' : '#94a3b8', 9, 800);

    hexagonPath(ctx, 0, -6, 13);
    ctx.fillStyle = metalGradient(ctx, -13, -19, 13, 7); ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = '#475569'; ctx.stroke();

    ctx.save();
    ctx.translate(0, -6);
    ctx.rotate((this.leverAngle * Math.PI) / 180);
    ctx.beginPath();
    ctx.moveTo(-3.6, 0); ctx.lineTo(3.6, 0); ctx.lineTo(2.3, -32); ctx.lineTo(-2.3, -32);
    ctx.closePath();
    ctx.fillStyle = metalGradient(ctx, -4, 0, 4, 0); ctx.fill();
    ctx.strokeStyle = '#64748b'; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -35, 5.8, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0'; ctx.fill(); ctx.stroke();
    ctx.restore();
    if (this.label) drawText(ctx, this.label, 0, -53, '#0f172a', 9, 800);
  }
}

class PushButton extends Component {
  constructor(x, y) {
    super('pushbutton', x, y);
    this.pressed = false;
    this.label = 'BTN';
    this.key = '';
    this.keyboardPressed = false;
    this.bounds = { x0: -34, y0: -34, x1: 34, y1: 34 };
    this.terminals = [
      { x: -40, y: 0, dx: -1, dy: 0, label: 'A' },
      { x: 40, y: 0, dx: 1, dy: 0, label: 'B' },
    ];
  }
  get displayName() { return 'Tactile Push Button'; }
  getProperties() { return [
    { key: 'label', label: 'Keycap label', type: 'text', maxLength: 8 },
    { key: 'key', label: 'Keyboard shortcut', type: 'text', maxLength: 12 },
  ]; }
  getReadout() { return this.pressed ? `Pressed (${this.label || 'BTN'}) · ${formatAmps(this.iFlow)}` : `Released (${this.label || 'BTN'}) · open`; }
  serializeProps() { return { label: this.label, key: this.key }; }
  deserializeProps(d) {
    if (d.label !== undefined) this.label = String(d.label).slice(0, 8);
    if (d.key !== undefined) this.key = String(d.key).slice(0, 12);
  }
  onPress() { this.pressed = true; }
  onRelease() { this.pressed = false; this.keyboardPressed = false; }
  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], this.pressed ? 200 : GMIN); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd * (this.pressed ? 200 : GMIN);
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx) {
    drawLead(ctx, -40, 0, -24, 0);
    drawLead(ctx, 24, 0, 40, 0);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    roundRect(ctx, -24, -24, 48, 48, 7);
    ctx.fillStyle = metalGradient(ctx, -24, -24, 24, 24); ctx.fill();
    ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();

    // Corner rivets
    for (const [rx, ry] of [[-17, -17], [17, -17], [-17, 17], [17, 17]]) {
      ctx.beginPath(); ctx.arc(rx, ry, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#334155'; ctx.fill();
    }

    // Plunger cap
    const r = this.pressed ? 11.5 : 13.5;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
    const cap = ctx.createRadialGradient(-4, -4, 1, 0, 0, r);
    cap.addColorStop(0, '#f87171'); cap.addColorStop(0.5, '#dc2626'); cap.addColorStop(1, '#7f1d1d');
    ctx.fillStyle = cap; ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#450a0a'; ctx.stroke();
    drawText(ctx, this.label || 'BTN', 0, 1, '#fff7ed', this.label && this.label.length > 3 ? 7 : 10, 900);
    if (this.key) drawText(ctx, `[${this.key}]`, 0, 25, '#334155', 7, 700);
  }
}

class SPDTSwitch extends Component {
  constructor(x, y) {
    super('spdt', x, y);
    this.throwTop = true;
    this.bounds = { x0: -34, y0: -32, x1: 34, y1: 32 };
    this.terminals = [
      { x: -45, y: 0, dx: -1, dy: 0, label: 'COM' },
      { x: 45, y: -20, dx: 1, dy: 0, label: 'NO' },
      { x: 45, y: 20, dx: 1, dy: 0, label: 'NC' },
    ];
  }
  get displayName() { return 'SPDT Slide Switch'; }
  getProperties() { return [{ key: 'throwTop', label: 'Position (Top)', type: 'checkbox' }]; }
  getReadout() { return `COM → ${this.throwTop ? 'Top (NO)' : 'Bottom (NC)'} · ${formatAmps(this.iFlow)}`; }
  onClick() { this.throwTop = !this.throwTop; }
  serializeProps() { return { throwTop: this.throwTop }; }
  deserializeProps(d) { if (d.throwTop !== undefined) this.throwTop = !!d.throwTop; }

  stamp(mna) {
    const [com, top, bot] = this.nodes;
    mna.conductance(com, top, this.throwTop ? 200 : GMIN);
    mna.conductance(com, bot, this.throwTop ? GMIN : 200);
  }
  readResult(v, inject) {
    const [com, top, bot] = this.nodes;
    const iTop = (v[com] - v[top]) * (this.throwTop ? 200 : GMIN);
    const iBot = (v[com] - v[bot]) * (this.throwTop ? GMIN : 200);
    this.iFlow = this.throwTop ? iTop : iBot;
    this.vDrop = this.throwTop ? (v[com] - v[top]) : (v[com] - v[bot]);
    inject(0, -(iTop + iBot));
    inject(1, iTop);
    inject(2, iBot);
  }
  drawBody(ctx) {
    drawLead(ctx, -45, 0, -28, 0);
    drawLead(ctx, 28, -20, 45, -20);
    drawLead(ctx, 28, 20, 45, 20);

    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.32)'; ctx.shadowBlur = 9; ctx.shadowOffsetY = 4;
    roundRect(ctx, -30, -30, 60, 60, 8);
    ctx.fillStyle = metalGradient(ctx, -30, -30, 30, 30); ctx.fill();
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();

    roundRect(ctx, -18, -22, 36, 44, 5);
    ctx.fillStyle = '#0f172a'; ctx.fill();

    // Sliding actuator
    const ay = this.throwTop ? -18 : 2;
    roundRect(ctx, -13, ay, 26, 16, 3);
    ctx.fillStyle = '#334155'; ctx.fill();
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1; ctx.stroke();
    for (let k = -8; k <= 8; k += 4) strokeLine(ctx, k, ay + 3, k, ay + 13);
  }
}

/* ========================================================================
   2. PASSIVES (Resistors, Potentiometer, Electrolytic & Ceramic Caps, Inductor)
   ======================================================================== */
class Resistor extends Component {
  constructor(x, y, resistance = 100) {
    super('resistor', x, y);
    this.resistance = clamp(Number(resistance) || 100, 1, 1e7);
    this.bounds = { x0: -50, y0: -14, x1: 50, y1: 14 };
    this.terminals = [
      { x: -60, y: 0, dx: -1, dy: 0, label: 'A' },
      { x: 60, y: 0, dx: 1, dy: 0, label: 'B' },
    ];
  }
  get displayName() { return 'Resistor'; }
  getProperties() {
    return [{ key: 'resistance', label: 'Resistance', type: 'number', unit: 'Ω', min: 1, max: 1e7, step: 10 }];
  }
  getReadout() {
    const p = Math.abs(this.vDrop * this.iFlow);
    return `${formatVolts(Math.abs(this.vDrop))} · ${formatAmps(this.iFlow)} · ${(p * 1000).toFixed(0)} mW`;
  }
  serializeProps() { return { resistance: this.resistance }; }
  deserializeProps(d) { if (d.resistance) this.resistance = d.resistance; }

  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], 1 / this.resistance); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd / this.resistance;
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx) {
    drawLead(ctx, -60, 0, -34, 0);
    drawLead(ctx, 34, 0, 60, 0);
    const bodyPath = () => {
      ctx.beginPath();
      ctx.rect(-27, -8, 54, 16);
      ctx.moveTo(-16, 0); ctx.arc(-27, 0, 11, 0, Math.PI * 2);
      ctx.moveTo(38, 0);  ctx.arc(27, 0, 11, 0, Math.PI * 2);
    };
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    bodyPath();
    let g = ctx.createLinearGradient(0, -11, 0, 11);
    g.addColorStop(0, '#f7ead0'); g.addColorStop(0.5, '#e2c796'); g.addColorStop(1, '#b8935f');
    ctx.fillStyle = g; ctx.fill(); ctx.restore();

    ctx.save();
    bodyPath(); ctx.clip();
    const bands = resistorBands(this.resistance);
    const xs = [-19, -9, 1, 19];
    bands.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(xs[i] - 2.8, -12, 5.6, 24); });
    ctx.fillStyle = 'rgba(255,255,255,0.38)'; ctx.fillRect(-40, -9.5, 80, 4);
    ctx.restore();

    bodyPath(); ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgba(120, 85, 40, 0.55)'; ctx.stroke();
    drawText(ctx, formatOhms(this.resistance), 0, -24, COLORS.textDim, 11, 650);
  }
}

class Potentiometer extends Component {
  constructor(x, y) {
    super('potentiometer', x, y);
    this.resistance = 10000;
    this.position = 50;
    this.bounds = { x0: -38, y0: -33, x1: 38, y1: 42 };
    this.terminals = [
      { x: -27, y: 48, dx: 0, dy: 1, label: 'Pin 1' },
      { x: 0, y: 58, dx: 0, dy: 1, label: 'Wiper' },
      { x: 27, y: 48, dx: 0, dy: 1, label: 'Pin 2' },
    ];
  }
  get displayName() { return 'Potentiometer'; }
  get alpha() { return clamp(this.position / 100, 0, 1); }
  get resistance1() { return Math.max(0.05, this.resistance * this.alpha); }
  get resistance2() { return Math.max(0.05, this.resistance * (1 - this.alpha)); }
  getProperties() {
    return [
      { key: 'resistance', label: 'Total', type: 'number', unit: 'Ω', min: 10, max: 1e6, step: 100 },
      { key: 'position', label: 'Wiper', type: 'range', unit: '%', min: 0, max: 100, step: 1 },
    ];
  }
  getReadout() { return `Wiper ${this.position}% · ${formatOhms(this.resistance1)} / ${formatOhms(this.resistance2)}`; }
  serializeProps() { return { resistance: this.resistance, position: this.position }; }
  deserializeProps(d) {
    if (d.resistance !== undefined) this.resistance = d.resistance;
    if (d.position !== undefined) this.position = d.position;
  }

  stamp(mna) {
    mna.conductance(this.nodes[0], this.nodes[1], 1 / this.resistance1);
    mna.conductance(this.nodes[2], this.nodes[1], 1 / this.resistance2);
  }
  readResult(v, inject) {
    const i1 = (v[this.nodes[0]] - v[this.nodes[1]]) / this.resistance1;
    const i2 = (v[this.nodes[2]] - v[this.nodes[1]]) / this.resistance2;
    this.vDrop = v[this.nodes[0]] - v[this.nodes[2]];
    this.iFlow = i1;
    inject(0, -i1); inject(1, i1 + i2); inject(2, -i2);
  }
  knobAt(px, py) { const p = this.toLocalPoint(px, py); return Math.hypot(p.x, p.y) <= 17; }
  setPositionFromPoint(px, py) {
    const p = this.toLocalPoint(px, py);
    const angle = Math.atan2(p.y, p.x);
    const start = -3 * Math.PI / 4, end = 3 * Math.PI / 4;
    this.position = Math.round(clamp((angle - start) / (end - start) * 100, 0, 100));
  }
  adjustPosition(delta) { this.position = clamp(this.position + delta, 0, 100); }
  drawBody(ctx) {
    drawLead(ctx, -27, 31, -27, 48); drawLead(ctx, 0, 36, 0, 58); drawLead(ctx, 27, 31, 27, 48);
    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.34)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    roundRect(ctx, -36, -29, 72, 67, 11);
    const body = ctx.createLinearGradient(-36, -29, 36, 38);
    body.addColorStop(0, '#60a5fa'); body.addColorStop(.35, '#2563eb'); body.addColorStop(1, '#123a78');
    ctx.fillStyle = body; ctx.fill(); ctx.restore();

    ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2);
    const rim = ctx.createRadialGradient(-6, -8, 2, 0, 0, 19);
    rim.addColorStop(0, '#f8fafc'); rim.addColorStop(.45, '#94a3b8'); rim.addColorStop(1, '#334155');
    ctx.fillStyle = rim; ctx.fill(); ctx.strokeStyle = '#0f172a'; ctx.stroke();

    ctx.beginPath(); ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
    ctx.fillStyle = '#334155'; ctx.fill();
    const a = -3 * Math.PI / 4 + this.position / 100 * 3 * Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * 11, Math.sin(a) * 11);
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.strokeStyle = '#facc15'; ctx.stroke();

    drawText(ctx, `${this.position}%`, 0, -22, '#eff6ff', 9, 800);
    drawText(ctx, '1', -27, 20, '#eff6ff', 9, 800);
    drawText(ctx, 'W', 0, 27, '#fef08a', 9, 800);
    drawText(ctx, '2', 27, 20, '#eff6ff', 9, 800);
  }
}

/**
 * Shared failure model. Over-voltage (or reverse polarity on electrolytics) heats the
 * capacitor: swelling -> venting smoke -> explosion. Bigger capacitance takes longer
 * to fail and explodes harder.
 */
class BlowableCapacitor extends Component {
  initFailure(ratedVoltage, polarized) {
    this.ratedVoltage = ratedVoltage;
    this.polarized = polarized;
    this.heat = 0;            // 0 … 1
    this.exploded = false;
    this.forced = false;      // "Blow up" button
    this.fault = null;
    this.emit = 0;
    this.creak = 0;
    this.wobble = 0;
  }

  /** 0 (10 nF) … 1 (1000 µF and above), logarithmic. */
  get blastSize() { return clamp((Math.log10(Math.max(0.01, this.capacitance)) + 2) / 5, 0, 1); }
  get swell() { return clamp(this.heat / 0.55, 0, 1); }
  get ventLevel() { return this.exploded ? 0 : clamp((this.heat - 0.55) / 0.45, 0, 1); }

  failureProperties() {
    return [
      { key: 'ratedVoltage', label: 'Max voltage', type: 'number', unit: 'V', min: 1, max: 450, step: 1 },
      { type: 'button', label: '💥 Blow up', action: c => { if (!c.exploded) c.forced = true; } },
      { type: 'button', label: 'Replace', action: c => c.replace() },
    ];
  }

  replace() {
    this.heat = 0;
    this.exploded = false;
    this.forced = false;
    this.fault = null;
    this.previousVoltage = 0;
  }

  failureReadout() {
    if (this.exploded) return 'EXPLODED · press Replace';
    if (this.fault) return `DANGER: ${this.fault} · ${formatVolts(this.vDrop)}`;
    return null;
  }

  update(dt) {
    if (this.exploded) {
      // The remains keep smouldering for a few seconds.
      if (this.smoulder > 0) {
        this.smoulder -= dt;
        if (Math.random() < dt * 9) fx.smoke(this.x, this.y, { size: 5 + 7 * this.blastSize, dark: 0.4, spread: 9, rise: 35 });
      }
      return;
    }
    const reversed = this.polarized && this.vDrop < -1.5;
    const volts = Math.abs(this.vDrop);
    const over = volts > this.ratedVoltage * 1.15;
    this.fault = reversed ? 'reverse polarity' : over ? 'over-voltage' : this.forced ? 'overload' : null;

    if (!this.fault) { this.heat = Math.max(0, this.heat - dt * 0.5); return; }

    const fuse = 1.4 + 2.6 * this.blastSize;                      // seconds until the bang
    const severity = over ? clamp(volts / this.ratedVoltage, 1, 2) : 1;
    this.heat += dt * severity / fuse;
    this.wobble += dt * (20 + 60 * this.heat);

    this.creak -= dt;
    if (this.creak <= 0 && this.heat > 0.12) {
      fx.sound.tick();
      this.creak = 0.45 - 0.38 * this.heat;
    }

    if (this.heat > 0.4) {
      this.emit += dt * (4 + 45 * this.ventLevel);
      while (this.emit >= 1) {
        this.emit -= 1;
        fx.smoke(this.x, this.y - 28, { size: 3 + 6 * this.blastSize + 3 * this.ventLevel, dark: this.ventLevel * 0.35, spread: 16, rise: 40 + 70 * this.ventLevel });
        if (this.ventLevel > 0.5 && Math.random() < 0.25) fx.spark(this.x, this.y - 30, 120);
      }
    }

    if (this.heat >= 1) this.explode();
  }

  explode() {
    this.exploded = true;
    this.forced = false;
    this.heat = 1;
    this.fault = null;
    this.smoulder = 2 + 3 * this.blastSize;
    fx.explode(this.x, this.y - 8, this.blastSize, this.polarized);
  }

  /** Swelling, shaking and overheating glow around the normal drawing. */
  drawFailing(ctx, drawNormal) {
    const s = this.swell;
    ctx.save();
    if (this.heat > 0) {
      ctx.translate(Math.sin(this.wobble) * 2.2 * this.heat, 0);
      ctx.translate(0, 26);
      ctx.scale(1 + 0.3 * s, 1 + 0.12 * s);
      ctx.translate(0, -26);
    }
    drawNormal();
    if (this.heat > 0.1) {
      const g = ctx.createRadialGradient(0, -6, 2, 0, -6, 34);
      g.addColorStop(0, `rgba(239,68,68,${0.75 * this.heat})`);
      g.addColorStop(1, 'rgba(239,68,68,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, -6, 34, 0, Math.PI * 2); ctx.fill();
    }
    if (s > 0.3 && this.polarized) {      // bulging top with the vent splitting open
      ctx.beginPath(); ctx.ellipse(0, -31, 20, 4 + 8 * s, 0, Math.PI, Math.PI * 2);
      ctx.fillStyle = '#cbd5e1'; ctx.fill();
      ctx.strokeStyle = '#475569'; ctx.lineWidth = 1; ctx.stroke();
      strokeLine(ctx, -9 * s, -34 - 5 * s, 9 * s, -34 - 5 * s);
      strokeLine(ctx, 0, -32 - 9 * s, 0, -31);
    }
    ctx.restore();
  }

  /** Burnt, torn-open remains. */
  drawRemains(ctx, halfWidth, top, bottom) {
    const soot = ctx.createRadialGradient(0, 0, 4, 0, 0, halfWidth * 2.4);
    soot.addColorStop(0, 'rgba(15,23,42,.55)');
    soot.addColorStop(1, 'rgba(15,23,42,0)');
    ctx.fillStyle = soot;
    ctx.beginPath(); ctx.arc(0, 0, halfWidth * 2.4, 0, Math.PI * 2); ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-halfWidth, bottom);
    [[-1.15, 0.35], [-0.7, 0.62], [-0.55, 0], [-0.15, 0.55], [0.2, 0.15], [0.45, 0.7], [1.2, 0.2]]
      .forEach(([x, h]) => ctx.lineTo(x * halfWidth, top + h * (bottom - top)));
    ctx.lineTo(halfWidth, bottom);
    ctx.closePath();
    ctx.fillStyle = '#1f2937'; ctx.fill();
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.5; ctx.stroke();
    drawText(ctx, '💥 BLOWN', 0, bottom - 9, '#fca5a5', 9, 800);
  }
}

class Capacitor extends BlowableCapacitor {
  constructor(x, y, capacitance = 100) {
    super('capacitor', x, y);
    this.capacitance = capacitance; // microfarads
    this.previousVoltage = 0;
    this.timeStep = 1 / 60;
    this.initFailure(capacitance >= 100 ? 16 : 25, true);
    this.bounds = { x0: -27, y0: -37, x1: 27, y1: 36 };
    this.terminals = [
      { x: -12, y: 48, dx: 0, dy: 1, label: '+' },
      { x: 12, y: 48, dx: 0, dy: 1, label: '−' },
    ];
  }
  get displayName() { return 'Electrolytic Capacitor'; }
  get capacitanceFarads() { return Math.max(1e-12, this.capacitance * 1e-6); }
  getProperties() {
    return [...this.failureProperties(), { key: 'capacitance', label: 'Capacitance', type: 'number', unit: 'µF', min: 0.1, max: 100000, step: 10 }];
  }
  getReadout() { return this.failureReadout() || `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)} · ${formatFarads(this.capacitance)}`; }
  serializeProps() { return { capacitance: this.capacitance, ratedVoltage: this.ratedVoltage }; }
  deserializeProps(d) {
    if (d.capacitance !== undefined) this.capacitance = d.capacitance;
    if (d.ratedVoltage !== undefined) this.ratedVoltage = d.ratedVoltage;
  }

  stamp(mna, guess, dt = this.timeStep) {
    const [p, n] = this.nodes;
    if (this.exploded) { mna.conductance(p, n, GMIN); return; }   // blown = open circuit
    const g = this.capacitanceFarads / Math.max(dt, 1e-7);
    mna.conductance(p, n, g);
    mna.inject(p, g * this.previousVoltage);
    mna.inject(n, -g * this.previousVoltage);
  }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const g = this.capacitanceFarads / Math.max(this.timeStep, 1e-7);
    const i = this.exploded ? 0 : g * (vd - this.previousVoltage);
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  commitStep() { this.previousVoltage = this.exploded ? 0 : this.vDrop; }
  drawBody(ctx) {
    if (this.exploded) {
      drawLead(ctx, -12, 23, -12, 48); drawLead(ctx, 12, 23, 12, 48);
      this.drawRemains(ctx, 25, -30, 27);
      return;
    }
    this.drawFailing(ctx, () => this.drawIntact(ctx));
  }
  drawIntact(ctx) {
    drawLead(ctx, -12, 23, -12, 48); drawLead(ctx, 12, 23, 12, 48);
    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.32)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    roundRect(ctx, -25, -34, 50, 61, 9);
    ctx.fillStyle = metalGradient(ctx, -25, 0, 25, 0); ctx.fill(); ctx.restore();

    roundRect(ctx, -22, -31, 44, 54, 7);
    const sleeve = ctx.createLinearGradient(-22, 0, 22, 0);
    sleeve.addColorStop(0, '#1e40af'); sleeve.addColorStop(.35, '#3b82f6'); sleeve.addColorStop(1, '#172554');
    ctx.fillStyle = sleeve; ctx.fill();
    ctx.save(); roundRect(ctx, -22, -31, 44, 54, 7); ctx.clip();
    ctx.fillStyle = '#e5e7eb'; ctx.fillRect(10, -31, 12, 54);
    ctx.restore();

    ctx.beginPath(); ctx.ellipse(0, -31, 22, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = metalGradient(ctx, 0, -36, 0, -26); ctx.fill(); ctx.strokeStyle = '#64748b'; ctx.stroke();
    drawText(ctx, formatFarads(this.capacitance), 0, -8, '#eff6ff', 9.5, 800);
    drawText(ctx, `${this.ratedVoltage}V`, -4, 5, '#bfdbfe', 8.5, 700);
    drawText(ctx, '−', 16, 12, '#1e293b', 13, 900);
    drawText(ctx, '+', -12, 32, '#dc2626', 10, 900);
  }
}

class CeramicCapacitor extends BlowableCapacitor {
  constructor(x, y, capacitance = 0.1) {
    super('ceramic-cap', x, y);
    this.capacitance = capacitance; // µF (0.1 µF = 100 nF)
    this.previousVoltage = 0;
    this.timeStep = 1 / 60;
    this.initFailure(50, false);
    this.bounds = { x0: -22, y0: -28, x1: 22, y1: 26 };
    this.terminals = [
      { x: -10, y: 40, dx: 0, dy: 1, label: '1' },
      { x: 10, y: 40, dx: 0, dy: 1, label: '2' },
    ];
  }
  get displayName() { return 'Ceramic Disc Capacitor'; }
  get capacitanceFarads() { return Math.max(1e-12, this.capacitance * 1e-6); }
  getProperties() {
    return [...this.failureProperties(), { key: 'capacitance', label: 'Capacitance', type: 'number', unit: 'µF', min: 0.001, max: 10, step: 0.01 }];
  }
  getReadout() { return this.failureReadout() || `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)} · ${formatFarads(this.capacitance)}`; }
  serializeProps() { return { capacitance: this.capacitance, ratedVoltage: this.ratedVoltage }; }
  deserializeProps(d) {
    if (d.capacitance !== undefined) this.capacitance = d.capacitance;
    if (d.ratedVoltage !== undefined) this.ratedVoltage = d.ratedVoltage;
  }

  get eiaCode() {
    const pF = Math.max(10, Math.round(this.capacitance * 1e6));
    const exp = Math.max(0, Math.floor(Math.log10(pF)) - 1);
    const sig = Math.round(pF / Math.pow(10, exp));
    return `${sig}${exp}`;
  }

  stamp(mna, guess, dt = this.timeStep) {
    const [a, b] = this.nodes;
    if (this.exploded) { mna.conductance(a, b, GMIN); return; }   // blown = open circuit
    const g = this.capacitanceFarads / Math.max(dt, 1e-7);
    mna.conductance(a, b, g);
    mna.inject(a, g * this.previousVoltage);
    mna.inject(b, -g * this.previousVoltage);
  }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const g = this.capacitanceFarads / Math.max(this.timeStep, 1e-7);
    const i = this.exploded ? 0 : g * (vd - this.previousVoltage);
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  commitStep() { this.previousVoltage = this.exploded ? 0 : this.vDrop; }

  drawBody(ctx) {
    if (this.exploded) {
      drawLead(ctx, -10, 12, -10, 40); drawLead(ctx, 10, 12, 10, 40);
      this.drawRemains(ctx, 19, -22, 12);
      return;
    }
    this.drawFailing(ctx, () => this.drawIntact(ctx));
  }
  drawIntact(ctx) {
    drawLead(ctx, -10, 12, -10, 40);
    drawLead(ctx, 10, 12, 10, 40);

    // Ceramic lead solder dips
    for (const lx of [-10, 10]) {
      roundRect(ctx, lx - 3.5, 8, 7, 10, 3);
      ctx.fillStyle = '#d97706'; ctx.fill();
    }

    // Mustard-orange ceramic disc
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    ctx.beginPath(); ctx.ellipse(0, -6, 19, 18, 0, 0, Math.PI * 2);
    const disc = ctx.createRadialGradient(-6, -12, 2, 0, -6, 22);
    disc.addColorStop(0, '#fed7aa');
    disc.addColorStop(0.45, '#f59e0b');
    disc.addColorStop(1, '#b45309');
    ctx.fillStyle = disc; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = '#78350f'; ctx.stroke();
    ctx.restore();

    drawText(ctx, this.eiaCode, 0, -6, '#451a03', 10, 800);
    drawText(ctx, formatFarads(this.capacitance), 0, -32, COLORS.textDim, 10, 650);
  }
}

class Inductor extends Component {
  constructor(x, y, inductance = 10) {
    super('inductor', x, y);
    this.inductance = inductance; // mH
    this.previousCurrent = 0;
    this.timeStep = 1 / 60;
    this.bounds = { x0: -48, y0: -20, x1: 48, y1: 20 };
    this.terminals = [
      { x: -60, y: 0, dx: -1, dy: 0, label: 'A' },
      { x: 60, y: 0, dx: 1, dy: 0, label: 'B' },
    ];
  }
  get displayName() { return 'Copper Inductor'; }
  get inductanceHenries() { return Math.max(1e-6, this.inductance * 1e-3); }
  getProperties() {
    return [{ key: 'inductance', label: 'Inductance', type: 'number', unit: 'mH', min: 0.1, max: 5000, step: 1 }];
  }
  getReadout() { return `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)} · ${formatHenries(this.inductance)}`; }
  serializeProps() { return { inductance: this.inductance }; }
  deserializeProps(d) { if (d.inductance !== undefined) this.inductance = d.inductance; }

  stamp(mna, guess, dt = this.timeStep) {
    const [a, b] = this.nodes;
    const h = Math.max(dt, 1e-7);
    const req = this.inductanceHenries / h + 0.2; // small winding ESR
    const g = 1 / req;
    mna.conductance(a, b, g);
    // Backward-Euler companion: I_n = I_{n-1} + (dt/L)*V_n
    mna.inject(a, -this.previousCurrent);
    mna.inject(b, this.previousCurrent);
  }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const h = Math.max(this.timeStep, 1e-7);
    const req = this.inductanceHenries / h + 0.2;
    const i = this.previousCurrent + vd / req;
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  commitStep() { this.previousCurrent = this.iFlow; }

  drawBody(ctx) {
    drawLead(ctx, -60, 0, -38, 0);
    drawLead(ctx, 38, 0, 60, 0);
    // Ferrite core
    roundRect(ctx, -40, -10, 80, 20, 4);
    ctx.fillStyle = '#334155'; ctx.fill();

    // Copper windings
    for (let x = -32; x <= 24; x += 11) {
      roundRect(ctx, x, -15, 8, 30, 4);
      const cu = ctx.createLinearGradient(x, -15, x + 8, 15);
      cu.addColorStop(0, '#fed7aa'); cu.addColorStop(0.5, '#d97706'); cu.addColorStop(1, '#78350f');
      ctx.fillStyle = cu; ctx.fill();
      ctx.strokeStyle = '#451a03'; ctx.lineWidth = 0.8; ctx.stroke();
    }
    drawText(ctx, formatHenries(this.inductance), 0, -25, COLORS.textDim, 10.5, 650);
  }
}

/* ========================================================================
   3. DIODES & LEDS (Red, Blue, Green, Yellow, White, Warm-Orange, RGB, 1N4007, Zener)
   ======================================================================== */
const LED_STYLES = {
  red: {
    label: 'Red', forwardVoltage: 2.0,
    lensLight: 'rgba(254, 215, 215, 0.92)', lens: 'rgba(239, 68, 68, 0.66)', lensDark: 'rgba(153, 27, 27, 0.84)',
    glow: '255,70,60',
  },
  blue: {
    label: 'Blue', forwardVoltage: 3.0,
    lensLight: 'rgba(219, 234, 254, 0.94)', lens: 'rgba(59, 130, 246, 0.68)', lensDark: 'rgba(30, 64, 175, 0.84)',
    glow: '65,130,255',
  },
  green: {
    label: 'Green', forwardVoltage: 2.2,
    lensLight: 'rgba(220, 252, 231, 0.94)', lens: 'rgba(34, 197, 94, 0.66)', lensDark: 'rgba(21, 128, 61, 0.84)',
    glow: '70,235,110',
  },
  yellow: {
    label: 'Yellow', forwardVoltage: 2.1,
    lensLight: 'rgba(254, 249, 195, 0.94)', lens: 'rgba(234, 179, 8, 0.68)', lensDark: 'rgba(133, 77, 14, 0.84)',
    glow: '250,215,45',
  },
  white: {
    label: 'White', forwardVoltage: 3.1,
    lensLight: 'rgba(255, 255, 255, 0.96)', lens: 'rgba(226, 232, 240, 0.72)', lensDark: 'rgba(100, 116, 139, 0.82)',
    glow: '240,248,255',
  },
  orange: {
    label: 'Warm-Orange', forwardVoltage: 2.0,
    lensLight: 'rgba(255, 237, 213, 0.94)', lens: 'rgba(249, 115, 22, 0.68)', lensDark: 'rgba(154, 52, 18, 0.84)',
    glow: '255,130,45',
  },
};

class LED extends Component {
  constructor(x, y, color = 'red') {
    super('led', x, y);
    this._color = 'red';
    this.forwardVoltage = LED_STYLES.red.forwardVoltage;
    this.seriesResistance = 30;
    this.saturationCurrent = 0.0016;
    this.thermalVoltage = 0.15;
    this.maxCurrent = 0.03;
    this.conducting = false;
    this.burnt = false;
    this.stress = 0;
    this.burntAge = 0;
    this.glowLevel = 0;
    this.bounds = { x0: -14, y0: -30, x1: 34, y1: 36 };
    this.terminals = [
      { x: 0, y: 60, dx: 0, dy: 1, label: '+' },
      { x: 20, y: 40, dx: 0, dy: 1, label: '−' },
    ];
    this.color = color;
  }
  get color() { return this._color; }
  set color(value) {
    const key = Object.prototype.hasOwnProperty.call(LED_STYLES, value) ? value : 'red';
    this._color = key;
    this.forwardVoltage = LED_STYLES[key].forwardVoltage;
  }
  get displayName() { return `${LED_STYLES[this.color].label} LED`; }
  getProperties() {
    return [
      { key: 'color', label: 'Colour', type: 'select',
        options: Object.entries(LED_STYLES).map(([value, s]) => ({ value, label: s.label })) },
      { type: 'button', label: 'Replace LED', action: led => led.replace() },
    ];
  }
  getReadout() {
    if (this.burnt) return 'Burned out – over-current';
    return `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)} (Vf ${this.forwardVoltage}V)`;
  }
  serializeProps() { return { color: this.color, burnt: this.burnt }; }
  deserializeProps(d) {
    if (d.color) this.color = d.color;
    if (d.burnt) this.burnt = true;
  }

  burn() { this.burnt = true; this.stress = 0; this.burntAge = 0; this.conducting = false; }
  replace() { this.burnt = false; this.stress = 0; this.burntAge = 0; this.conducting = false; }

  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = this.burnt ? vd * GMIN : diodeOperatingPoint(vd, {
      saturationCurrent: this.saturationCurrent, thermalVoltage: this.thermalVoltage,
      seriesResistance: this.seriesResistance, threshold: this.forwardVoltage,
    }).current;
    this.vDrop = vd;
    this.iFlow = i;
    this.conducting = i > 0.0005;
    inject(0, -i);
    inject(1, i);
  }

  update(dt) {
    let target = 0;
    if (this.conducting && !this.burnt && this.iFlow > 0.0005) {
      target = Math.pow(clamp(this.iFlow / 0.025, 0, 1), 0.6);
    }
    this.glowLevel += (target - this.glowLevel) * (1 - Math.exp(-dt * 12));
    if (this.burnt) this.burntAge += dt;
  }

  drawOpticalGlow(ctx) {
    const level = this.burnt ? 0 : this.glowLevel;
    if (level <= 0.02) return;
    const st = LED_STYLES[this.color] || LED_STYLES.red;
    const cx = 10, cy = -8;
    const radius = 48 + 72 * level;
    const grad = ctx.createRadialGradient(cx, cy, 5, cx, cy, radius);
    grad.addColorStop(0, `rgba(${st.glow}, ${0.52 * level})`);
    grad.addColorStop(0.38, `rgba(${st.glow}, ${0.24 * level})`);
    grad.addColorStop(1, `rgba(${st.glow}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  drawBody(ctx, time) {
    const st = LED_STYLES[this.color] || LED_STYLES.red;
    const g = this.burnt ? 0 : this.glowLevel;
    const cx = 10, cy = -8, R = 20;

    drawLead(ctx, 0, 12, 0, 60);
    drawLead(ctx, 20, 12, 20, 40);
    drawText(ctx, '+', -11, 54, '#dc2626', 13, 800);
    drawText(ctx, '−', 31, 34, '#2563eb', 14, 800);

    const domePath = () => {
      ctx.beginPath();
      ctx.moveTo(cx - R, 12);
      ctx.lineTo(cx - R, cy);
      ctx.arc(cx, cy, R, Math.PI, 0);
      ctx.lineTo(cx + R, 12);
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.28)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    domePath();
    const body = ctx.createRadialGradient(cx - 6, cy - 10, 2, cx, cy, 30);
    body.addColorStop(0, st.lensLight);
    body.addColorStop(0.45, st.lens);
    body.addColorStop(1, st.lensDark);
    ctx.fillStyle = body; ctx.fill(); ctx.restore();

    roundRect(ctx, -13, 10, 46, 5, 2);
    ctx.fillStyle = st.lensDark; ctx.fill();
    ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)'; ctx.stroke();

    ctx.save();
    domePath(); ctx.clip();
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 2.4;
    strokeLine(ctx, 0, 14, 0, -3);
    strokeLine(ctx, 20, 14, 20, -16);
    ctx.beginPath();
    ctx.moveTo(12, -18); ctx.lineTo(28, -18); ctx.lineTo(24, -8); ctx.lineTo(16, -8);
    ctx.closePath();
    ctx.fillStyle = '#cbd5e1'; ctx.fill(); ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -3); ctx.quadraticCurveTo(3, -12, 9, -10); ctx.stroke();
    ctx.fillStyle = g > 0.05 ? `rgba(${st.glow}, 1)` : '#64748b';
    ctx.fillRect(8, -12, 8, 5);
    ctx.globalAlpha = 1;

    if (g > 0.02) {
      ctx.fillStyle = `rgba(${st.glow}, ${0.5 * g})`;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2 + 20);
      const core = ctx.createRadialGradient(cx, cy - 3, 1, cx, cy - 3, 17);
      core.addColorStop(0, `rgba(255,255,255,${0.95 * g})`);
      core.addColorStop(1, `rgba(${st.glow}, 0)`);
      ctx.fillStyle = core;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2 + 20);
    }

    if (this.burnt) {
      ctx.fillStyle = 'rgba(30, 22, 18, 0.84)';
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2 + 20);
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, R - 5, Math.PI * 1.08, Math.PI * 1.42);
    ctx.lineWidth = 3;
    ctx.strokeStyle = this.burnt ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.7)';
    ctx.stroke();

    if (this.burnt || this.stress > 0) {
      const pulse = this.burnt ? 1 : 1 + 0.12 * Math.sin(time * 24);
      ctx.save();
      ctx.translate(cx, -52); ctx.scale(pulse, pulse);
      ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(11, 9); ctx.lineTo(-11, 9); ctx.closePath();
      ctx.fillStyle = this.burnt ? '#dc2626' : '#f59e0b';
      ctx.lineWidth = 3; ctx.strokeStyle = '#ffffff'; ctx.stroke(); ctx.fill();
      drawText(ctx, '!', 0, 2, '#ffffff', 13, 800);
      ctx.restore();
    }
  }
}

class RGBLED extends Component {
  constructor(x, y) {
    super('rgb-led', x, y);
    this.iR = 0; this.iG = 0; this.iB = 0;
    this.gR = 0; this.gG = 0; this.gB = 0;
    this.bounds = { x0: -28, y0: -34, x1: 28, y1: 30 };
    // Common cathode (pin 1), R (pin 0), G (pin 2), B (pin 3)
    this.terminals = [
      { x: -30, y: 50, dx: 0, dy: 1, label: 'R' },
      { x: -10, y: 60, dx: 0, dy: 1, label: '−' },
      { x: 10, y: 50, dx: 0, dy: 1, label: 'G' },
      { x: 30, y: 50, dx: 0, dy: 1, label: 'B' },
    ];
  }
  get displayName() { return 'RGB LED (Common Cathode)'; }
  getReadout() { return `R:${formatAmps(this.iR)} G:${formatAmps(this.iG)} B:${formatAmps(this.iB)}`; }

  stamp(mna, guess) {
    const [r, k, g, b] = this.nodes;
    const channels = [
      { a: r, vf: 2.0 },
      { a: g, vf: 2.2 },
      { a: b, vf: 3.0 },
    ];
    for (const ch of channels) {
      const vd = guess[ch.a] - guess[k];
      const op = diodeOperatingPoint(vd, {
        saturationCurrent: 0.0016, thermalVoltage: 0.15, seriesResistance: 30, threshold: ch.vf,
      });
      const ieq = op.current - op.conductance * vd;
      mna.conductance(ch.a, k, op.conductance);
      mna.inject(ch.a, -ieq);
      mna.inject(k, ieq);
    }
  }
  readResult(v, inject) {
    const [r, k, g, b] = this.nodes;
    const calc = (a, vf) => diodeOperatingPoint(v[a] - v[k], {
      saturationCurrent: 0.0016, thermalVoltage: 0.15, seriesResistance: 30, threshold: vf,
    }).current;
    this.iR = calc(r, 2.0);
    this.iG = calc(g, 2.2);
    this.iB = calc(b, 3.0);
    this.iFlow = this.iR + this.iG + this.iB;
    inject(0, -this.iR);
    inject(1, this.iFlow);
    inject(2, -this.iG);
    inject(3, -this.iB);
  }
  update(dt) {
    const k = 1 - Math.exp(-dt * 12);
    this.gR += (clamp(this.iR / 0.025, 0, 1) - this.gR) * k;
    this.gG += (clamp(this.iG / 0.025, 0, 1) - this.gG) * k;
    this.gB += (clamp(this.iB / 0.025, 0, 1) - this.gB) * k;
  }
  drawOpticalGlow(ctx) {
    const r = Math.round(this.gR * 255), g = Math.round(this.gG * 255), b = Math.round(this.gB * 255);
    const lvl = Math.max(this.gR, this.gG, this.gB);
    if (lvl <= 0.02) return;
    const rad = 54 + 72 * lvl;
    const grad = ctx.createRadialGradient(0, -10, 4, 0, -10, rad);
    grad.addColorStop(0, `rgba(${r},${g},${b},${0.55 * lvl})`);
    grad.addColorStop(0.45, `rgba(${r},${g},${b},${0.22 * lvl})`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, -10, rad, 0, Math.PI * 2); ctx.fill();
  }
  drawBody(ctx) {
    drawLead(ctx, -30, 12, -30, 50);
    drawLead(ctx, -10, 12, -10, 60);
    drawLead(ctx, 10, 12, 10, 50);
    drawLead(ctx, 30, 12, 30, 50);
    drawText(ctx, 'R', -30, 38, '#dc2626', 9, 800);
    drawText(ctx, '−', -10, 48, '#2563eb', 10, 800);
    drawText(ctx, 'G', 10, 38, '#16a34a', 9, 800);
    drawText(ctx, 'B', 30, 38, '#2563eb', 9, 800);

    const R = 22, cy = -10;
    const domePath = () => {
      ctx.beginPath();
      ctx.moveTo(-R, 12); ctx.lineTo(-R, cy);
      ctx.arc(0, cy, R, Math.PI, 0);
      ctx.lineTo(R, 12); ctx.closePath();
    };
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.28)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    domePath();
    const body = ctx.createRadialGradient(-7, cy - 10, 2, 0, cy, 32);
    body.addColorStop(0, 'rgba(255,255,255,0.95)');
    body.addColorStop(0.55, 'rgba(226,232,240,0.75)');
    body.addColorStop(1, 'rgba(148,163,184,0.85)');
    ctx.fillStyle = body; ctx.fill(); ctx.restore();

    roundRect(ctx, -25, 10, 50, 5, 2);
    ctx.fillStyle = '#94a3b8'; ctx.fill();

    const r = Math.round(this.gR * 255), g = Math.round(this.gG * 255), b = Math.round(this.gB * 255);
    const lvl = Math.max(this.gR, this.gG, this.gB);
    if (lvl > 0.02) {
      ctx.save(); domePath(); ctx.clip();
      ctx.fillStyle = `rgba(${r},${g},${b},${0.65 * lvl})`;
      ctx.fillRect(-R, cy - R, R * 2, R * 2 + 22);
      ctx.restore();
    }
    drawText(ctx, 'RGB', 0, -6, '#475569', 9, 800);
  }
}

class Diode extends Component {
  constructor(x, y) {
    super('diode', x, y);
    this.forwardVoltage = 0.7;
    this.saturationCurrent = 1e-8;
    this.thermalVoltage = 0.052;
    this.seriesResistance = 0.05;
    this.reverseLeakage = 1e-9;
    this.bounds = { x0: -38, y0: -20, x1: 38, y1: 20 };
    this.terminals = [
      { x: -55, y: 0, dx: -1, dy: 0, label: 'Anode' },
      { x: 55, y: 0, dx: 1, dy: 0, label: 'Cathode' },
    ];
  }
  get displayName() { return 'Silicon Diode 1N4007'; }
  getProperties() {
    return [{ key: 'seriesResistance', label: 'Series R', type: 'number', unit: 'Ω', min: 0.001, max: 10, step: 0.01 }];
  }
  getReadout() { return `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)} · Vf ≈ 0.7 V`; }
  operatingPoint(v) {
    return diodeOperatingPoint(v, {
      saturationCurrent: this.saturationCurrent, thermalVoltage: this.thermalVoltage,
      seriesResistance: this.seriesResistance, threshold: 0, reverseLeakage: this.reverseLeakage,
    });
  }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = this.operatingPoint(vd).current;
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx) {
    drawLead(ctx, -55, 0, -29, 0); drawLead(ctx, 29, 0, 55, 0);
    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.34)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    roundRect(ctx, -30, -13, 60, 26, 12);
    const epoxy = ctx.createLinearGradient(0, -14, 0, 14);
    epoxy.addColorStop(0, '#475569'); epoxy.addColorStop(.35, '#111827'); epoxy.addColorStop(.75, '#020617'); epoxy.addColorStop(1, '#334155');
    ctx.fillStyle = epoxy; ctx.fill(); ctx.restore();
    ctx.save(); roundRect(ctx, -30, -13, 60, 26, 12); ctx.clip();
    ctx.fillStyle = metalGradient(ctx, 18, -13, 28, 13); ctx.fillRect(18, -14, 8, 28);
    ctx.restore();
    roundRect(ctx, -30, -13, 60, 26, 12); ctx.lineWidth = 1; ctx.strokeStyle = '#64748b'; ctx.stroke();
    drawText(ctx, '1N4007', -2, 1, '#e2e8f0', 8, 800);
    drawText(ctx, 'A', -39, -15, '#dc2626', 10, 800);
    drawText(ctx, 'K', 39, -15, '#2563eb', 10, 800);
  }
}

class ZenerDiode extends Component {
  constructor(x, y) {
    super('zener', x, y);
    this.zenerVoltage = 5.1;
    this.saturationCurrent = 1e-8;
    this.thermalVoltage = 0.052;
    this.seriesResistance = 0.2;
    this.reverseLeakage = 1e-8;
    this.bounds = { x0: -38, y0: -20, x1: 38, y1: 20 };
    this.terminals = [
      { x: -55, y: 0, dx: -1, dy: 0, label: 'A' },
      { x: 55, y: 0, dx: 1, dy: 0, label: 'K' },
    ];
  }
  get displayName() { return `${this.zenerVoltage}V Zener Diode`; }
  getProperties() {
    return [{ key: 'zenerVoltage', label: 'Zener Vz', type: 'number', unit: 'V', min: 1.8, max: 36, step: 0.1 }];
  }
  getReadout() {
    const mode = this.vDrop < -this.zenerVoltage ? 'Zener Clamping' : (this.vDrop > 0.6 ? 'Forward' : 'Blocking');
    return `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)} · ${mode}`;
  }
  serializeProps() { return { zenerVoltage: this.zenerVoltage }; }
  deserializeProps(d) { if (d.zenerVoltage) this.zenerVoltage = d.zenerVoltage; }

  operatingPoint(v) {
    return diodeOperatingPoint(v, {
      saturationCurrent: this.saturationCurrent,
      thermalVoltage: this.thermalVoltage,
      seriesResistance: this.seriesResistance,
      threshold: 0,
      reverseLeakage: this.reverseLeakage,
      zenerVoltage: this.zenerVoltage,
      zenerResistance: 3.5,
    });
  }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = this.operatingPoint(vd).current;
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }

  drawBody(ctx) {
    drawLead(ctx, -55, 0, -28, 0);
    drawLead(ctx, 28, 0, 55, 0);

    // Translucent DO-35 orange-red glass body
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    roundRect(ctx, -28, -11, 56, 22, 6);
    const glass = ctx.createLinearGradient(0, -11, 0, 11);
    glass.addColorStop(0, '#fed7aa');
    glass.addColorStop(0.35, '#ea580c');
    glass.addColorStop(0.75, '#9a3412');
    glass.addColorStop(1, '#fb923c');
    ctx.fillStyle = glass; ctx.fill();
    ctx.restore();

    // Black cathode band
    ctx.save();
    roundRect(ctx, -28, -11, 56, 22, 6); ctx.clip();
    ctx.fillStyle = '#090d16';
    ctx.fillRect(15, -12, 8, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.fillRect(-26, -8, 52, 3);
    ctx.restore();

    roundRect(ctx, -28, -11, 56, 22, 6);
    ctx.lineWidth = 1; ctx.strokeStyle = '#7c2d12'; ctx.stroke();

    drawText(ctx, `${this.zenerVoltage}V`, -4, 0, '#fff7ed', 8.5, 800);
    drawText(ctx, 'A', -38, -14, '#dc2626', 10, 800);
    drawText(ctx, 'K', 38, -14, '#2563eb', 10, 800);
  }
}

/* ========================================================================
   4. TRANSISTORS & MOSFETS (BC547, 2N2222, BC557, IRFZ44N, IRF9540)
   ======================================================================== */
class NPNTransistor extends Component {
  constructor(x, y) {
    super('npn', x, y);
    this.beta = 100;
    this.bounds = { x0: -40, y0: -44, x1: 40, y1: 66 };
    this.terminals = [
      { x: -24, y: 72, dx: 0, dy: 1, label: 'C' },
      { x: 0, y: 72, dx: 0, dy: 1, label: 'B' },
      { x: 24, y: 72, dx: 0, dy: 1, label: 'E' },
    ];
  }
  get displayName() { return 'NPN Transistor BC547'; }
  getProperties() {
    return [{ key: 'beta', label: 'Gain β', type: 'number', min: 10, max: 500, step: 5 }];
  }
  getReadout() { return `VCE ${formatVolts(this.vDrop)} · IC ${formatAmps(this.iFlow)} · β ${this.beta}`; }
  serializeProps() { return { beta: this.beta }; }
  deserializeProps(d) { if (d.beta) this.beta = d.beta; }

  drawBody(ctx) {
    for (const x of [-24, 0, 24]) drawLead(ctx, x, 22, x, 72);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.38)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    ctx.beginPath();
    ctx.moveTo(-31, 22); ctx.lineTo(-31, -4);
    ctx.bezierCurveTo(-31, -46, 31, -46, 31, -4);
    ctx.lineTo(31, 22); ctx.closePath();
    const body = ctx.createLinearGradient(-31, -20, 31, 20);
    body.addColorStop(0, '#020617'); body.addColorStop(.28, '#1f2937');
    body.addColorStop(.68, '#111827'); body.addColorStop(1, '#030712');
    ctx.fillStyle = body; ctx.fill(); ctx.restore();
    drawText(ctx, 'BC547', 0, 2, '#f8fafc', 11, 800);
    drawText(ctx, 'NPN', 0, 15, '#94a3b8', 7, 700);
    for (const [x, label] of [[-24, 'C'], [0, 'B'], [24, 'E']]) {
      drawText(ctx, label, x, 48, '#334155', 10, 900);
    }
  }
}

class NPN2N2222 extends Component {
  constructor(x, y) {
    super('2n2222', x, y);
    this.beta = 150;
    this.bounds = { x0: -38, y0: -38, x1: 38, y1: 66 };
    // Standard 2N2222 TO-18 / TO-92 E-B-C pinout
    this.terminals = [
      { x: -24, y: 72, dx: 0, dy: 1, label: 'E' },
      { x: 0, y: 72, dx: 0, dy: 1, label: 'B' },
      { x: 24, y: 72, dx: 0, dy: 1, label: 'C' },
    ];
  }
  get displayName() { return '2N2222 NPN Metal Can'; }
  getProperties() {
    return [{ key: 'beta', label: 'Gain β', type: 'number', min: 20, max: 400, step: 10 }];
  }
  getReadout() { return `VCE ${formatVolts(this.vDrop)} · IC ${formatAmps(this.iFlow)} · β ${this.beta}`; }
  serializeProps() { return { beta: this.beta }; }
  deserializeProps(d) { if (d.beta) this.beta = d.beta; }

  drawBody(ctx) {
    for (const x of [-24, 0, 24]) drawLead(ctx, x, 20, x, 72);
    // TO-18 Metal Can with orientation tab
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.36)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    ctx.beginPath();
    ctx.moveTo(-34, 18); ctx.lineTo(-27, 12); ctx.lineTo(-27, -26);
    ctx.lineTo(27, -26); ctx.lineTo(27, 18); ctx.closePath();
    ctx.fillStyle = metalGradient(ctx, -32, -26, 32, 18);
    ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#475569'; ctx.stroke();
    ctx.restore();

    roundRect(ctx, -31, 14, 62, 7, 3);
    ctx.fillStyle = '#94a3b8'; ctx.fill(); ctx.strokeStyle = '#475569'; ctx.stroke();

    drawText(ctx, '2N2222', 0, -8, '#0f172a', 10.5, 800);
    drawText(ctx, 'NPN 800mA', 0, 4, '#334155', 7, 700);
    for (const [x, label] of [[-24, 'E'], [0, 'B'], [24, 'C']]) {
      drawText(ctx, label, x, 48, '#334155', 10, 900);
    }
  }
}

class PNPTransistor extends Component {
  constructor(x, y) {
    super('pnp', x, y);
    this.beta = 100;
    this.bounds = { x0: -40, y0: -44, x1: 40, y1: 66 };
    this.terminals = [
      { x: -24, y: 72, dx: 0, dy: 1, label: 'E' },
      { x: 0, y: 72, dx: 0, dy: 1, label: 'B' },
      { x: 24, y: 72, dx: 0, dy: 1, label: 'C' },
    ];
  }
  get displayName() { return 'PNP Transistor BC557'; }
  getProperties() {
    return [{ key: 'beta', label: 'Gain β', type: 'number', min: 10, max: 500, step: 5 }];
  }
  getReadout() { return `VEC ${formatVolts(this.vDrop)} · IE→C ${formatAmps(this.iFlow)} · β ${this.beta}`; }
  serializeProps() { return { beta: this.beta }; }
  deserializeProps(d) { if (d.beta) this.beta = d.beta; }

  drawBody(ctx) {
    for (const x of [-24, 0, 24]) drawLead(ctx, x, 22, x, 72);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.38)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    ctx.beginPath();
    ctx.moveTo(-31, 22); ctx.lineTo(-31, -4);
    ctx.bezierCurveTo(-31, -46, 31, -46, 31, -4);
    ctx.lineTo(31, 22); ctx.closePath();
    const body = ctx.createLinearGradient(-31, -20, 31, 20);
    body.addColorStop(0, '#020617'); body.addColorStop(.28, '#1f2937');
    body.addColorStop(.68, '#111827'); body.addColorStop(1, '#030712');
    ctx.fillStyle = body; ctx.fill(); ctx.restore();
    drawText(ctx, 'BC557', 0, 2, '#f8fafc', 11, 800);
    drawText(ctx, 'PNP', 0, 15, '#94a3b8', 7, 700);
    for (const [x, label] of [[-24, 'E'], [0, 'B'], [24, 'C']]) {
      drawText(ctx, label, x, 48, '#334155', 10, 900);
    }
  }
}

class NChannelMOSFET extends Component {
  constructor(x, y) {
    super('mosfet', x, y);
    this.thresholdVoltage = 2.0;
    this.rdsOn = 0.05;
    this.vgs = 0;
    this.bounds = { x0: -47, y0: -68, x1: 47, y1: 66 };
    this.terminals = [
      { x: -25, y: 74, dx: 0, dy: 1, label: 'G' },
      { x: 0, y: 74, dx: 0, dy: 1, label: 'D' },
      { x: 25, y: 74, dx: 0, dy: 1, label: 'S' },
    ];
  }
  get displayName() { return 'IRFZ44N N-MOSFET'; }
  getProperties() {
    return [
      { key: 'thresholdVoltage', label: 'Vth', type: 'number', unit: 'V', min: 1, max: 5, step: 0.1 },
      { key: 'rdsOn', label: 'RDS(on)', type: 'number', unit: 'Ω', min: 0.01, max: 2, step: 0.01 },
    ];
  }
  getReadout() { return `VGS ${formatVolts(this.vgs || 0)} · VDS ${formatVolts(this.vDrop)} · ID ${formatAmps(this.iFlow)}`; }
  serializeProps() { return { thresholdVoltage: this.thresholdVoltage, rdsOn: this.rdsOn }; }
  deserializeProps(d) {
    if (d.thresholdVoltage !== undefined) this.thresholdVoltage = d.thresholdVoltage;
    if (d.rdsOn !== undefined) this.rdsOn = d.rdsOn;
  }

  readResult(v, inject) {
    const [g, d, s] = this.nodes;
    this.vgs = v[g] - v[s];
    this.vDrop = v[d] - v[s];
    const op = mosfetOperatingPoint(this.vgs, this.vDrop, {
      threshold: this.thresholdVoltage, rdsOn: this.rdsOn,
    });
    this.iFlow = op.current;
    inject(0, 0); inject(1, -op.current); inject(2, op.current);
  }
  drawBody(ctx) {
    for (const x of [-25, 0, 25]) {
      ctx.lineCap = 'square';
      ctx.strokeStyle = '#475569'; ctx.lineWidth = 7; strokeLine(ctx, x, 25, x, 74);
      ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 3.5; strokeLine(ctx, x, 25, x, 74);
    }
    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.3)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    roundRect(ctx, -40, -65, 80, 45, 5);
    ctx.fillStyle = metalGradient(ctx, -40, -65, 40, -20); ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#64748b'; ctx.stroke(); ctx.restore();
    ctx.beginPath(); ctx.arc(0, -49, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#f8fafc'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#64748b'; ctx.stroke();

    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.4)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -37, -31, 74, 62, 5);
    const plastic = ctx.createLinearGradient(-37, 0, 37, 0);
    plastic.addColorStop(0, '#020617'); plastic.addColorStop(.3, '#1f2937');
    plastic.addColorStop(.65, '#111827'); plastic.addColorStop(1, '#030712');
    ctx.fillStyle = plastic; ctx.fill(); ctx.restore();
    drawText(ctx, 'IRFZ44N', 0, -1, '#f8fafc', 11, 800);
    drawText(ctx, 'N-MOSFET', 0, 14, '#94a3b8', 7, 700);
    for (const [x, label] of [[-25, 'G'], [0, 'D'], [25, 'S']]) {
      drawText(ctx, label, x, 46, '#334155', 10, 900);
    }
  }
}

class PChannelMOSFET extends Component {
  constructor(x, y) {
    super('pmosfet', x, y);
    this.thresholdVoltage = 2.5;
    this.rdsOn = 0.11;
    this.vsg = 0;
    this.bounds = { x0: -47, y0: -68, x1: 47, y1: 66 };
    // Standard TO-220 pinout: G, D, S
    this.terminals = [
      { x: -25, y: 74, dx: 0, dy: 1, label: 'G' },
      { x: 0, y: 74, dx: 0, dy: 1, label: 'D' },
      { x: 25, y: 74, dx: 0, dy: 1, label: 'S' },
    ];
  }
  get displayName() { return 'IRF9540 P-MOSFET'; }
  getProperties() {
    return [
      { key: 'thresholdVoltage', label: '|Vth|', type: 'number', unit: 'V', min: 1, max: 5, step: 0.1 },
      { key: 'rdsOn', label: 'RDS(on)', type: 'number', unit: 'Ω', min: 0.02, max: 2, step: 0.01 },
    ];
  }
  getReadout() { return `VSG ${formatVolts(this.vsg || 0)} · VSD ${formatVolts(this.vDrop)} · IS→D ${formatAmps(this.iFlow)}`; }
  serializeProps() { return { thresholdVoltage: this.thresholdVoltage, rdsOn: this.rdsOn }; }
  deserializeProps(d) {
    if (d.thresholdVoltage !== undefined) this.thresholdVoltage = d.thresholdVoltage;
    if (d.rdsOn !== undefined) this.rdsOn = d.rdsOn;
  }

  readResult(v, inject) {
    const [g, d, s] = this.nodes;
    this.vsg = v[s] - v[g];
    this.vDrop = v[s] - v[d];
    const op = mosfetOperatingPoint(this.vsg, this.vDrop, {
      threshold: this.thresholdVoltage, rdsOn: this.rdsOn,
    });
    this.iFlow = op.current;
    inject(0, 0); inject(1, op.current); inject(2, -op.current);
  }
  drawBody(ctx) {
    for (const x of [-25, 0, 25]) {
      ctx.lineCap = 'square';
      ctx.strokeStyle = '#475569'; ctx.lineWidth = 7; strokeLine(ctx, x, 25, x, 74);
      ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 3.5; strokeLine(ctx, x, 25, x, 74);
    }
    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.3)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    roundRect(ctx, -40, -65, 80, 45, 5);
    ctx.fillStyle = metalGradient(ctx, -40, -65, 40, -20); ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#64748b'; ctx.stroke(); ctx.restore();
    ctx.beginPath(); ctx.arc(0, -49, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#f8fafc'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#64748b'; ctx.stroke();

    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.4)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -37, -31, 74, 62, 5);
    const plastic = ctx.createLinearGradient(-37, 0, 37, 0);
    plastic.addColorStop(0, '#0f172a'); plastic.addColorStop(.3, '#1e293b');
    plastic.addColorStop(.65, '#0f172a'); plastic.addColorStop(1, '#020617');
    ctx.fillStyle = plastic; ctx.fill(); ctx.restore();
    drawText(ctx, 'IRF9540', 0, -1, '#f8fafc', 11, 800);
    drawText(ctx, 'P-MOSFET', 0, 14, '#38bdf8', 7, 700);
    for (const [x, label] of [[-25, 'G'], [0, 'D'], [25, 'S']]) {
      drawText(ctx, label, x, 46, '#334155', 10, 900);
    }
  }
}

/* ========================================================================
   5. ICs & TIMERS (NE555, LM358 Dual Op-Amp, 74HC00 Quad NAND, CD4017 Counter)
   ======================================================================== */
function drawDIPPackage(ctx, w, h, title, subtitle, leftPins, rightPins) {
  // Metallic DIP pins
  for (const p of leftPins) {
    roundRect(ctx, p.x, p.y - 4, -p.x - w / 2 + 2, 8, 2);
    ctx.fillStyle = metalGradient(ctx, p.x, p.y - 4, -w / 2, p.y + 4);
    ctx.fill(); ctx.strokeStyle = '#475569'; ctx.lineWidth = 0.8; ctx.stroke();
  }
  for (const p of rightPins) {
    roundRect(ctx, w / 2 - 2, p.y - 4, p.x - w / 2 + 2, 8, 2);
    ctx.fillStyle = metalGradient(ctx, w / 2, p.y - 4, p.x, p.y + 4);
    ctx.fill(); ctx.strokeStyle = '#475569'; ctx.lineWidth = 0.8; ctx.stroke();
  }

  // Black epoxy DIP body
  ctx.save();
  ctx.shadowColor = 'rgba(15,23,42,.38)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
  roundRect(ctx, -w / 2, -h / 2, w, h, 6);
  const body = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
  body.addColorStop(0, '#090d16'); body.addColorStop(0.25, '#1e293b');
  body.addColorStop(0.75, '#111827'); body.addColorStop(1, '#020617');
  ctx.fillStyle = body; ctx.fill();
  ctx.restore();

  roundRect(ctx, -w / 2, -h / 2, w, h, 6);
  ctx.strokeStyle = '#475569'; ctx.lineWidth = 1; ctx.stroke();

  // Top orientation notch & Pin 1 dot
  ctx.beginPath(); ctx.arc(0, -h / 2, 8, 0, Math.PI);
  ctx.fillStyle = '#020617'; ctx.fill(); ctx.strokeStyle = '#475569'; ctx.stroke();
  ctx.beginPath(); ctx.arc(-w / 2 + 10, -h / 2 + 12, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#64748b'; ctx.fill();

  for (const p of leftPins) drawText(ctx, p.label, -w / 2 + 8, p.y, '#cbd5e1', 7.5, 700, 'left');
  for (const p of rightPins) drawText(ctx, p.label, w / 2 - 8, p.y, '#cbd5e1', 7.5, 700, 'right');

  drawText(ctx, title, 0, -6, '#f8fafc', 11, 800);
  if (subtitle) drawText(ctx, subtitle, 0, 8, '#94a3b8', 7.5, 600);
}

class NE555Timer extends Component {
  constructor(x, y) {
    super('ne555', x, y);
    this.flipFlopHigh = true; // Q = 1 -> Output HIGH, Discharge OFF
    this.outVoltage = 0;
    this.vccVoltage = 0;
    this.bounds = { x0: -48, y0: -52, x1: 48, y1: 52 };
    // Authentic DIP-8 pinout: 1..4 left top-to-bottom, 8..5 right top-to-bottom
    this.terminals = [
      { x: -60, y: -30, dx: -1, dy: 0, label: '1:GND' },
      { x: -60, y: -10, dx: -1, dy: 0, label: '2:TRIG' },
      { x: -60, y: 10, dx: -1, dy: 0, label: '3:OUT' },
      { x: -60, y: 30, dx: -1, dy: 0, label: '4:RST' },
      { x: 60, y: 30, dx: 1, dy: 0, label: '5:CTRL' },
      { x: 60, y: 10, dx: 1, dy: 0, label: '6:THRS' },
      { x: 60, y: -10, dx: 1, dy: 0, label: '7:DISC' },
      { x: 60, y: -30, dx: 1, dy: 0, label: '8:VCC' },
    ];
  }
  get displayName() { return 'NE555 Precision Timer'; }
  getReadout() {
    return `VCC ${formatVolts(this.vccVoltage)} · OUT ${formatVolts(this.outVoltage)} (${this.flipFlopHigh ? 'HIGH' : 'LOW'})`;
  }

  stamp(mna) {
    const [gnd, , out, , ctrl, , disch, vcc] = this.nodes;
    // Internal 5k - 5k - 5k voltage divider
    mna.conductance(vcc, ctrl, 1 / 5000);
    mna.conductance(ctrl, gnd, 1 / 10000);

    // Output totem-pole driver (~15 ohm output impedance)
    const rOut = 15;
    if (this.flipFlopHigh) {
      mna.conductance(vcc, out, 1 / rOut);
      mna.conductance(out, gnd, 1e-7);
    } else {
      mna.conductance(out, gnd, 1 / rOut);
      mna.conductance(vcc, out, 1e-7);
    }

    // Pin 7 Discharge open-collector transistor (ON when output is LOW)
    mna.conductance(disch, gnd, this.flipFlopHigh ? GMIN : 1 / 8);
  }

  readResult(v, inject) {
    const [gnd, trig, out, rst, ctrl, thres, disch, vcc] = this.nodes;
    const vGnd = v[gnd];
    const vVcc = v[vcc] - vGnd;
    const vTrig = v[trig] - vGnd;
    const vThres = v[thres] - vGnd;
    const vCtrl = v[ctrl] - vGnd;
    const vRst = v[rst] - vGnd;

    this.vccVoltage = vVcc;
    this.outVoltage = v[out] - vGnd;
    this.vDrop = this.outVoltage;

    if (vVcc > 2.5) {
      const upperThresh = Math.max(0.5, vCtrl);
      const lowerThresh = upperThresh * 0.5;
      if (vRst < 0.7) {
        this.flipFlopHigh = false;
      } else if (vTrig < lowerThresh) {
        this.flipFlopHigh = true;
      } else if (vThres > upperThresh) {
        this.flipFlopHigh = false;
      }
    } else {
      this.flipFlopHigh = false;
    }

    const iDiv1 = (v[vcc] - v[ctrl]) / 5000;
    const iDiv2 = (v[ctrl] - v[gnd]) / 10000;
    const iOutHigh = (v[vcc] - v[out]) * (this.flipFlopHigh ? 1 / 15 : 1e-7);
    const iOutLow = (v[out] - v[gnd]) * (this.flipFlopHigh ? 1e-7 : 1 / 15);
    const iDisch = (v[disch] - v[gnd]) * (this.flipFlopHigh ? GMIN : 1 / 8);

    this.iFlow = Math.abs(iOutHigh - iOutLow);
    inject(0, iDiv2 + iOutLow + iDisch); // 1:GND
    inject(2, iOutHigh - iOutLow);       // 3:OUT
    inject(4, iDiv1 - iDiv2);            // 5:CTRL
    inject(6, -iDisch);                  // 7:DISCH
    inject(7, -(iDiv1 + iOutHigh));      // 8:VCC
  }

  drawBody(ctx) {
    drawDIPPackage(ctx, 88, 84, 'NE555', 'TIMER',
      this.terminals.slice(0, 4), this.terminals.slice(4, 8));
  }
}

class LM358OpAmp extends Component {
  constructor(x, y) {
    super('lm358', x, y);
    this.vOutA = 0;
    this.vOutB = 0;
    this.bounds = { x0: -48, y0: -52, x1: 48, y1: 52 };
    // DIP-8 Dual Op-Amp pinout: 1:OUT1, 2:IN1-, 3:IN1+, 4:GND | 5:IN2+, 6:IN2-, 7:OUT2, 8:VCC
    this.terminals = [
      { x: -60, y: -30, dx: -1, dy: 0, label: '1:OUT1' },
      { x: -60, y: -10, dx: -1, dy: 0, label: '2:IN1−' },
      { x: -60, y: 10, dx: -1, dy: 0, label: '3:IN1+' },
      { x: -60, y: 30, dx: -1, dy: 0, label: '4:GND' },
      { x: 60, y: 30, dx: 1, dy: 0, label: '5:IN2+' },
      { x: 60, y: 10, dx: 1, dy: 0, label: '6:IN2−' },
      { x: 60, y: -10, dx: 1, dy: 0, label: '7:OUT2' },
      { x: 60, y: -30, dx: 1, dy: 0, label: '8:VCC' },
    ];
  }
  get displayName() { return 'LM358 Dual Op-Amp'; }
  getReadout() { return `OUT1 ${formatVolts(this.vOutA)} · OUT2 ${formatVolts(this.vOutB)}`; }

  stamp(mna, guess) {
    const [out1, in1N, in1P, gnd, in2P, in2N, out2, vcc] = this.nodes;
    const vSupply = Math.max(0, guess[vcc] - guess[gnd]);
    const vMax = Math.max(0, vSupply - 1.2);
    const gain = 20000;
    const rOut = 25;

    const stampStage = (outN, pN, nN) => {
      mna.conductance(pN, nN, 1e-7); // ~10 MOhm differential input
      const vDiff = guess[pN] - guess[nN];
      const target = clamp(vDiff * gain, 0, vMax);
      mna.conductance(outN, gnd, 1 / rOut);
      mna.inject(outN, target / rOut);
      mna.inject(gnd, -target / rOut);
    };

    stampStage(out1, in1P, in1N);
    stampStage(out2, in2P, in2N);
    mna.conductance(vcc, gnd, 1 / 12000); // quiescent supply draw
  }

  readResult(v, inject) {
    const [out1, in1N, in1P, gnd, in2P, in2N, out2, vcc] = this.nodes;
    this.vOutA = v[out1] - v[gnd];
    this.vOutB = v[out2] - v[gnd];
    this.vDrop = this.vOutA;
    const i1 = (v[in1P] - v[in1N]) * 1e-7;
    const i2 = (v[in2P] - v[in2N]) * 1e-7;
    const iq = (v[vcc] - v[gnd]) / 12000;
    this.iFlow = iq;
    inject(1, i1); inject(2, -i1);
    inject(4, -i2); inject(5, i2);
    inject(7, -iq); inject(3, iq);
  }

  drawBody(ctx) {
    drawDIPPackage(ctx, 88, 84, 'LM358', 'OP-AMP',
      this.terminals.slice(0, 4), this.terminals.slice(4, 8));
  }
}

class Logic74HC00 extends Component {
  constructor(x, y) {
    super('74hc00', x, y);
    this.outY1 = 0;
    this.bounds = { x0: -48, y0: -82, x1: 48, y1: 82 };
    // DIP-14 Quad 2-Input NAND
    this.terminals = [
      { x: -60, y: -60, dx: -1, dy: 0, label: '1:1A' },
      { x: -60, y: -40, dx: -1, dy: 0, label: '2:1B' },
      { x: -60, y: -20, dx: -1, dy: 0, label: '3:1Y' },
      { x: -60, y: 0,   dx: -1, dy: 0, label: '4:2A' },
      { x: -60, y: 20,  dx: -1, dy: 0, label: '5:2B' },
      { x: -60, y: 40,  dx: -1, dy: 0, label: '6:2Y' },
      { x: -60, y: 60,  dx: -1, dy: 0, label: '7:GND' },
      { x: 60, y: 60,   dx: 1, dy: 0, label: '8:3Y' },
      { x: 60, y: 40,   dx: 1, dy: 0, label: '9:3A' },
      { x: 60, y: 20,   dx: 1, dy: 0, label: '10:3B' },
      { x: 60, y: 0,    dx: 1, dy: 0, label: '11:4Y' },
      { x: 60, y: -20,  dx: 1, dy: 0, label: '12:4A' },
      { x: 60, y: -40,  dx: 1, dy: 0, label: '13:4B' },
      { x: 60, y: -60,  dx: 1, dy: 0, label: '14:VCC' },
    ];
  }
  get displayName() { return '74HC00 Quad NAND'; }
  getReadout() { return `Gate 1 Output Y1 = ${formatVolts(this.outY1)}`; }

  stamp(mna, guess) {
    const n = this.nodes;
    const gnd = n[6], vcc = n[13];
    const vSupply = Math.max(0, guess[vcc] - guess[gnd]);
    const thresh = vSupply * 0.5;
    const gates = [
      [n[0], n[1], n[2]],
      [n[3], n[4], n[5]],
      [n[8], n[9], n[7]],
      [n[11], n[12], n[10]],
    ];
    for (const [a, b, y] of gates) {
      const highA = (guess[a] - guess[gnd]) > thresh;
      const highB = (guess[b] - guess[gnd]) > thresh;
      const outHigh = vSupply > 1.8 && !(highA && highB);
      if (outHigh) {
        mna.conductance(vcc, y, 1 / 25);
        mna.conductance(y, gnd, 1e-7);
      } else {
        mna.conductance(y, gnd, 1 / 25);
        mna.conductance(vcc, y, 1e-7);
      }
    }
  }
  readResult(v, inject) {
    const n = this.nodes;
    const gnd = n[6], vcc = n[13];
    this.outY1 = v[n[2]] - v[gnd];
    this.vDrop = this.outY1;
    const vSupply = Math.max(0, v[vcc] - v[gnd]);
    const thresh = vSupply * 0.5;
    const gates = [
      [0, 1, 2],
      [3, 4, 5],
      [8, 9, 7],
      [11, 12, 10],
    ];
    let iSup = 0, iGnd = 0;
    for (const [ia, ib, iy] of gates) {
      const highA = (v[n[ia]] - v[gnd]) > thresh;
      const highB = (v[n[ib]] - v[gnd]) > thresh;
      const outHigh = vSupply > 1.8 && !(highA && highB);
      const ih = (v[vcc] - v[n[iy]]) * (outHigh ? 1 / 25 : 1e-7);
      const il = (v[n[iy]] - v[gnd]) * (outHigh ? 1e-7 : 1 / 25);
      iSup += ih;
      iGnd += il;
      inject(iy, ih - il);
    }
    this.iFlow = iSup;
    inject(13, -iSup);
    inject(6, iGnd);
  }
  drawBody(ctx) {
    drawDIPPackage(ctx, 88, 144, '74HC00', 'QUAD NAND',
      this.terminals.slice(0, 7), this.terminals.slice(7, 14));
  }
}

/**
 * CD4511B BCD-to-seven-segment latch/decoder/driver.
 * Physical DIP-16 pinout follows the TI CD4511B datasheet:
 * 1:B, 2:C, 3:LT, 4:BI, 5:LE, 6:D, 7:A, 8:VSS,
 * 9:e, 10:d, 11:c, 12:b, 13:a, 14:g, 15:f, 16:VDD.
 */
class CD4511Decoder extends Component {
  constructor(x, y) {
    super('cd4511', x, y);
    this.latchedBCD = 0;
    this.previousLE = false;
    this.lastDigit = 0;
    this.lastSegments = [1, 1, 1, 1, 1, 1, 0];
    this.bounds = { x0: -52, y0: -92, x1: 52, y1: 92 };
    this.terminals = [
      { x: -60, y: -70, dx: -1, dy: 0, label: '1:B/D1' },
      { x: -60, y: -50, dx: -1, dy: 0, label: '2:C/D2' },
      { x: -60, y: -30, dx: -1, dy: 0, label: '3:LT̅' },
      { x: -60, y: -10, dx: -1, dy: 0, label: '4:BI̅' },
      { x: -60, y: 10, dx: -1, dy: 0, label: '5:LE' },
      { x: -60, y: 30, dx: -1, dy: 0, label: '6:D/D3' },
      { x: -60, y: 50, dx: -1, dy: 0, label: '7:A/D0' },
      { x: -60, y: 70, dx: -1, dy: 0, label: '8:GND' },
      { x: 60, y: -70, dx: 1, dy: 0, label: '16:VCC' },
      { x: 60, y: -50, dx: 1, dy: 0, label: '15:f' },
      { x: 60, y: -30, dx: 1, dy: 0, label: '14:g' },
      { x: 60, y: -10, dx: 1, dy: 0, label: '13:a' },
      { x: 60, y: 10, dx: 1, dy: 0, label: '12:b' },
      { x: 60, y: 30, dx: 1, dy: 0, label: '11:c' },
      { x: 60, y: 50, dx: 1, dy: 0, label: '10:d' },
      { x: 60, y: 70, dx: 1, dy: 0, label: '9:e' },
    ];
  }

  get displayName() { return 'CD4511 BCD Decoder'; }
  getReadout() {
    const lit = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].filter((_, i) => this.lastSegments[i]).join('');
    return `BCD ${this.lastDigit} · segments ${lit || 'blank'}`;
  }

  readInputs(voltageVector) {
    const n = this.nodes;
    const gnd = n[7], vcc = n[8];
    const vSupply = Math.max(0, voltageVector[vcc] - voltageVector[gnd]);
    const threshold = Math.max(1.0, vSupply * CMOS_LOGIC_THRESHOLD_RATIO);
    const high = index => (voltageVector[n[index]] - voltageVector[gnd]) >= threshold;
    const bcd = (high(5) ? 8 : 0) | (high(1) ? 4 : 0) | (high(0) ? 2 : 0) | (high(6) ? 1 : 0);
    return {
      vSupply,
      bcd,
      le: high(4),
      blank: !high(3),
      lampTest: !high(2),
    };
  }

  getSegmentState(input) {
    let digit = input.le ? this.latchedBCD : input.bcd;
    let segments;
    if (input.lampTest) {
      segments = [1, 1, 1, 1, 1, 1, 1];
    } else if (input.blank || input.vSupply < 2.0 || digit > 9) {
      segments = [0, 0, 0, 0, 0, 0, 0];
    } else {
      const lit = SEVEN_SEGMENT_DIGITS[digit] || '';
      segments = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(segment => lit.includes(segment) ? 1 : 0);
    }
    return { digit, segments };
  }

  stamp(mna, guess) {
    const n = this.nodes;
    const gnd = n[7], vcc = n[8];
    const input = this.readInputs(guess);
    const state = this.getSegmentState(input);
    const gDrive = 1 / LOGIC_OUTPUT_RESISTANCE;
    const gOff = GMIN;
    const outputIndexes = [11, 12, 13, 14, 15, 9, 10]; // a,b,c,d,e,f,g
    for (let s = 0; s < 7; s++) {
      const out = n[outputIndexes[s]];
      if (input.vSupply > 1.8 && state.segments[s]) {
        mna.conductance(vcc, out, gDrive);
        mna.conductance(out, gnd, gOff);
      } else {
        mna.conductance(out, gnd, gDrive);
        mna.conductance(vcc, out, gOff);
      }
    }
  }

  readResult(v, inject) {
    const n = this.nodes;
    const gnd = n[7], vcc = n[8];
    const input = this.readInputs(v);
    if (!input.le) this.latchedBCD = input.bcd;
    const state = this.getSegmentState(input);
    this.lastDigit = state.digit;
    this.lastSegments = state.segments.slice();
    this.previousLE = input.le;

    const gDrive = 1 / LOGIC_OUTPUT_RESISTANCE;
    const gOff = GMIN;
    const outputIndexes = [11, 12, 13, 14, 15, 9, 10];
    let supplyCurrent = 0, groundCurrent = 0;
    for (let s = 0; s < 7; s++) {
      const idx = outputIndexes[s], out = n[idx];
      const isHigh = input.vSupply > 1.8 && state.segments[s];
      const ih = (v[vcc] - v[out]) * (isHigh ? gDrive : gOff);
      const il = (v[out] - v[gnd]) * (isHigh ? gOff : gDrive);
      supplyCurrent += ih;
      groundCurrent += il;
      inject(idx, ih - il);
    }
    inject(8, -supplyCurrent);
    inject(7, groundCurrent);
  }

  drawBody(ctx) {
    drawDIPPackage(ctx, 92, 164, 'CD4511', 'BCD → 7-SEG DRIVER',
      this.terminals.slice(0, 8), this.terminals.slice(8, 16));
  }
}

/**
 * 74LS83-based 4-bit adder/subtractor block.
 * It uses the standard 74LS83 DIP pin locations. The SUB input is a simulator
 * convenience that internally performs B inversion and C0=1 for A-B.
 * Physical hardware requires a four-bit XOR stage plus the carry-in wiring.
 */
class AdderSubtractor74LS83 extends Component {
  constructor(x, y) {
    super('74ls83', x, y);
    this.lastA = 0;
    this.lastB = 0;
    this.lastResult = 0;
    this.lastCarry = 0;
    this.lastSubtract = false;
    this.bounds = { x0: -52, y0: -92, x1: 52, y1: 92 };
    // Standard 74LS83A 16-pin DIP pin positions, converted to bit-0-first labels.
    // Physical pins: 1=A3, 2=S2, 3=A2, 4=B2, 5=VCC, 6=S1, 7=B1, 8=A1,
    // 9=S0, 10=A0, 11=B0, 12=GND, 13=C0/SUB, 14=COUT, 15=S3, 16=B3.
    this.terminals = [
      { x: -60, y: -70, dx: -1, dy: 0, label: '1:A3' },
      { x: -60, y: -50, dx: -1, dy: 0, label: '2:S2' },
      { x: -60, y: -30, dx: -1, dy: 0, label: '3:A2' },
      { x: -60, y: -10, dx: -1, dy: 0, label: '4:B2' },
      { x: -60, y: 10, dx: -1, dy: 0, label: '5:VCC' },
      { x: -60, y: 30, dx: -1, dy: 0, label: '6:S1' },
      { x: -60, y: 50, dx: -1, dy: 0, label: '7:B1' },
      { x: -60, y: 70, dx: -1, dy: 0, label: '8:A1' },
      { x: 60, y: -70, dx: 1, dy: 0, label: '16:B3' },
      { x: 60, y: -50, dx: 1, dy: 0, label: '15:S3' },
      { x: 60, y: -30, dx: 1, dy: 0, label: '14:COUT' },
      { x: 60, y: -10, dx: 1, dy: 0, label: '13:SUB/C0' },
      { x: 60, y: 10, dx: 1, dy: 0, label: '12:GND' },
      { x: 60, y: 30, dx: 1, dy: 0, label: '11:B0' },
      { x: 60, y: 50, dx: 1, dy: 0, label: '10:A0' },
      { x: 60, y: 70, dx: 1, dy: 0, label: '9:S0' },
    ];
  }

  get displayName() { return '74LS83 4-Bit ALU'; }
  getReadout() {
    const operation = this.lastSubtract ? '−' : '+';
    const carry = this.lastSubtract ? (this.lastCarry ? 'no borrow' : 'borrow') : `carry ${this.lastCarry}`;
    return `${this.lastA} ${operation} ${this.lastB} = ${this.lastResult} · ${carry}`;
  }

  evaluate(voltageVector) {
    const n = this.nodes;
    const gnd = n[12], vcc = n[4];
    const vSupply = Math.max(0, voltageVector[vcc] - voltageVector[gnd]);
    const threshold = TTL_LOGIC_THRESHOLD;
    const high = index => (voltageVector[n[index]] - voltageVector[gnd]) >= threshold;
    const A = (high(14) ? 1 : 0) | (high(7) ? 2 : 0) | (high(2) ? 4 : 0) | (high(0) ? 8 : 0);
    const B = (high(13) ? 1 : 0) | (high(6) ? 2 : 0) | (high(3) ? 4 : 0) | (high(8) ? 8 : 0);
    const subtract = high(11);
    const raw = subtract ? A + ((~B) & 0x0f) + 1 : A + B;
    return {
      vSupply, A, B, subtract,
      result: raw & 0x0f,
      carry: (raw >> 4) & 1,
      outputs: [raw & 1, (raw >> 1) & 1, (raw >> 2) & 1, (raw >> 3) & 1, (raw >> 4) & 1],
    };
  }

  stamp(mna, guess) {
    const n = this.nodes;
    const gnd = n[12], vcc = n[4];
    const state = this.evaluate(guess);
    const outputIndexes = [15, 5, 1, 9, 10]; // S0,S1,S2,S3,COUT
    const gDrive = 1 / LOGIC_OUTPUT_RESISTANCE;
    for (let i = 0; i < outputIndexes.length; i++) {
      const out = n[outputIndexes[i]];
      if (state.vSupply >= 4.0 && state.outputs[i]) {
        mna.conductance(vcc, out, gDrive);
        mna.conductance(out, gnd, GMIN);
      } else {
        mna.conductance(out, gnd, gDrive);
        mna.conductance(vcc, out, GMIN);
      }
    }
  }

  readResult(v, inject) {
    const n = this.nodes;
    const gnd = n[12], vcc = n[4];
    const state = this.evaluate(v);
    this.lastA = state.A;
    this.lastB = state.B;
    this.lastResult = state.result;
    this.lastCarry = state.carry;
    this.lastSubtract = state.subtract;

    const outputIndexes = [15, 5, 1, 9, 10];
    const gDrive = 1 / LOGIC_OUTPUT_RESISTANCE;
    let supplyCurrent = 0, groundCurrent = 0;
    for (let i = 0; i < outputIndexes.length; i++) {
      const idx = outputIndexes[i], out = n[idx];
      const isHigh = state.vSupply >= 4.0 && state.outputs[i];
      const ih = (v[vcc] - v[out]) * (isHigh ? gDrive : GMIN);
      const il = (v[out] - v[gnd]) * (isHigh ? GMIN : gDrive);
      supplyCurrent += ih;
      groundCurrent += il;
      inject(idx, ih - il);
    }
    inject(4, -supplyCurrent);
    inject(12, groundCurrent);
  }

  drawBody(ctx) {
    drawDIPPackage(ctx, 92, 164, '74LS83 ALU', '4-BIT ADD / SUB',
      this.terminals.slice(0, 8), this.terminals.slice(8, 16));
  }
}


/**
 * Stateful pocket-calculator controller with a 24-pin DIP-style interface.
 * This is a simulator-defined behavioral CALC-ALU (74C922-style label), not a
 * pin-compatible implementation of a manufacturer's 74C922 keypad encoder.
 * It detects active-high key pulses and presents two BCD nibbles for CD4511s.
 */
class PocketCalculatorController extends Component {
  constructor(x, y) {
    super('calc-mcu', x, y);
    this.displayValue = 0;
    this.entryText = '0';
    this.firstOperand = null;
    this.pendingOperator = null;
    this.awaitingSecondOperand = false;
    this.resultShown = false;
    this.previousKeyHigh = new Array(14).fill(false);
    this.lastSupplyVoltage = 0;
    this.lastKeyEvent = '—';
    this.bounds = { x0: -105, y0: -136, x1: 105, y1: 136 };

    // 24-pin DIP-style pin map. Left: 1..12 top-to-bottom. Right: 24..13.
    // The right-side BCD buses are D0..D3 in low-to-high bit order when used.
    const leftLabels = [
      '1:KEY0', '2:KEY1', '3:KEY2', '4:KEY3', '5:KEY4', '6:KEY5',
      '7:KEY6', '8:KEY7', '9:KEY8', '10:KEY9', '11:ADD', '12:SUB',
    ];
    const rightLabels = [
      '24:ONES D3', '23:ONES D2', '22:ONES D1', '21:ONES D0',
      '20:TENS D3', '19:TENS D2', '18:TENS D1', '17:TENS D0',
      '16:GND', '15:VCC', '14:CLR', '13:EQ',
    ];
    this.terminals = [];
    for (let i = 0; i < 12; i++) {
      this.terminals.push({
        x: -112, y: -110 + i * 20, dx: -1, dy: 0, label: leftLabels[i],
      });
    }
    for (let i = 0; i < 12; i++) {
      this.terminals.push({
        x: 112, y: -110 + i * 20, dx: 1, dy: 0, label: rightLabels[i],
      });
    }
  }

  get displayTens() { return Math.floor(this.displayValue / 10); }
  get displayOnes() { return this.displayValue % 10; }
  get displayText() { return `${this.displayTens}${this.displayOnes}`; }
  get displayName() { return 'CALC-ALU Pocket Calculator Controller (simulated)'; }

  getReadout() {
    const expression = this.pendingOperator
      ? `${this.firstOperand ?? this.displayValue} ${this.pendingOperator} ${this.awaitingSecondOperand ? '…' : this.entryText}`
      : (this.resultShown ? 'Result' : 'Entry');
    return `${expression} · Display ${this.displayText} · ${this.lastKeyEvent}`;
  }

  serializeProps() {
    return {
      displayValue: this.displayValue,
      entryText: this.entryText,
      firstOperand: this.firstOperand,
      pendingOperator: this.pendingOperator,
      awaitingSecondOperand: this.awaitingSecondOperand,
      resultShown: this.resultShown,
    };
  }

  deserializeProps(data) {
    if (data.displayValue !== undefined) this.displayValue = clamp(Math.trunc(Number(data.displayValue) || 0), 0, 99);
    if (data.entryText !== undefined) this.entryText = String(data.entryText).replace(/[^0-9]/g, '').slice(0, 2) || '0';
    if (data.firstOperand !== undefined) this.firstOperand = data.firstOperand === null ? null : clamp(Math.trunc(Number(data.firstOperand) || 0), 0, 99);
    if (data.pendingOperator === '+' || data.pendingOperator === '-') this.pendingOperator = data.pendingOperator;
    if (data.pendingOperator === null) this.pendingOperator = null;
    if (data.awaitingSecondOperand !== undefined) this.awaitingSecondOperand = !!data.awaitingSecondOperand;
    if (data.resultShown !== undefined) this.resultShown = !!data.resultShown;
    this.previousKeyHigh.fill(false);
  }

  setDisplay(value) {
    this.displayValue = clamp(Math.trunc(Number(value) || 0), 0, 99);
  }

  clearCalculator() {
    this.displayValue = 0;
    this.entryText = '0';
    this.firstOperand = null;
    this.pendingOperator = null;
    this.awaitingSecondOperand = false;
    this.resultShown = false;
    this.lastKeyEvent = 'C';
  }

  enterDigit(digit) {
    const char = String(digit);
    if (this.pendingOperator === null && this.resultShown) {
      this.entryText = '0';
      this.displayValue = 0;
      this.resultShown = false;
    }
    if (this.pendingOperator !== null && this.awaitingSecondOperand) {
      this.entryText = '0';
      this.awaitingSecondOperand = false;
    }

    if (this.entryText === '0') this.entryText = char;
    else if (this.entryText.length < 2) this.entryText += char;
    this.setDisplay(parseInt(this.entryText || '0', 10));
    this.lastKeyEvent = char;
  }

  chooseOperator(operator) {
    // A new operator after a result continues from the displayed result.
    this.firstOperand = this.displayValue;
    this.pendingOperator = operator;
    this.entryText = '0';
    this.displayValue = 0;
    this.awaitingSecondOperand = true;
    this.resultShown = false;
    this.lastKeyEvent = operator;
  }

  calculateResult() {
    if (this.pendingOperator === null) {
      this.lastKeyEvent = '=';
      return;
    }
    const second = this.awaitingSecondOperand ? 0 : parseInt(this.entryText || '0', 10);
    const first = this.firstOperand ?? 0;
    const raw = this.pendingOperator === '+' ? first + second : first - second;
    this.setDisplay(raw);
    this.entryText = String(this.displayValue);
    this.firstOperand = null;
    this.pendingOperator = null;
    this.awaitingSecondOperand = false;
    this.resultShown = true;
    this.lastKeyEvent = '=';
  }

  processKey(index) {
    if (index >= 0 && index <= 9) this.enterDigit(index);
    else if (index === 10) this.chooseOperator('+');
    else if (index === 11) this.chooseOperator('-');
    else if (index === 12) this.calculateResult();
    else if (index === 13) this.clearCalculator();
  }

  readKeyEdges(voltageVector) {
    const n = this.nodes;
    const gnd = n[20], vcc = n[21];
    const supply = Math.max(0, voltageVector[vcc] - voltageVector[gnd]);
    const powered = supply >= CALCULATOR_MIN_SUPPLY;
    const events = [];
    // Logical key order differs from physical pin order for the final two keys:
    // EQ is pin 13 (terminal 23) and CLR is pin 14 (terminal 22).
    const inputTerminals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 23, 22];
    for (let key = 0; key < inputTerminals.length; key++) {
      const inputNode = n[inputTerminals[key]];
      const isHigh = powered && (voltageVector[inputNode] - voltageVector[gnd]) > CALCULATOR_KEY_THRESHOLD;
      if (isHigh && !this.previousKeyHigh[key]) events.push(key);
      this.previousKeyHigh[key] = isHigh;
    }
    this.lastSupplyVoltage = supply;
    return events;
  }

  bcdOutputs() {
    const tens = this.displayTens;
    const ones = this.displayOnes;
    return [
      (tens >> 0) & 1, (tens >> 1) & 1, (tens >> 2) & 1, (tens >> 3) & 1,
      (ones >> 0) & 1, (ones >> 1) & 1, (ones >> 2) & 1, (ones >> 3) & 1,
    ];
  }

  stamp(mna) {
    const n = this.nodes;
    const gnd = n[20], vcc = n[21];
    const outputs = [19, 18, 17, 16, 15, 14, 13, 12]; // TENS D0..D3, ONES D0..D3
    const bits = this.bcdOutputs();
    const gDrive = 1 / LOGIC_OUTPUT_RESISTANCE;
    for (let i = 0; i < outputs.length; i++) {
      const out = n[outputs[i]];
      if (this.lastSupplyVoltage >= CALCULATOR_MIN_SUPPLY && bits[i]) {
        mna.conductance(vcc, out, gDrive);
        mna.conductance(out, gnd, GMIN);
      } else {
        mna.conductance(out, gnd, gDrive);
        mna.conductance(vcc, out, GMIN);
      }
    }
  }

  readResult(v, inject) {
    const n = this.nodes;
    const gnd = n[20], vcc = n[21];
    const events = this.readKeyEdges(v);

    if (this.lastSupplyVoltage >= CALCULATOR_MIN_SUPPLY && events.length) {
      // Prioritize clear/equal/operator keys if more than one input is pulsed together.
      if (events.includes(13)) this.processKey(13);
      else if (events.includes(12)) this.processKey(12);
      else if (events.includes(10)) this.processKey(10);
      else if (events.includes(11)) this.processKey(11);
      else {
        for (const key of events) if (key <= 9) this.processKey(key);
      }
    }

    const outputs = [19, 18, 17, 16, 15, 14, 13, 12];
    const bits = this.bcdOutputs();
    const gDrive = 1 / LOGIC_OUTPUT_RESISTANCE;
    let supplyCurrent = 0, groundCurrent = 0;
    for (let i = 0; i < outputs.length; i++) {
      const idx = outputs[i], out = n[idx];
      const isHigh = this.lastSupplyVoltage >= CALCULATOR_MIN_SUPPLY && !!bits[i];
      const ih = (v[vcc] - v[out]) * (isHigh ? gDrive : GMIN);
      const il = (v[out] - v[gnd]) * (isHigh ? GMIN : gDrive);
      supplyCurrent += ih;
      groundCurrent += il;
      inject(idx, ih - il);
    }
    inject(21, -supplyCurrent);
    inject(20, groundCurrent);
    this.vDrop = this.lastSupplyVoltage;
    this.iFlow = supplyCurrent;
  }

  drawBody(ctx) {
    drawDIPPackage(ctx, 200, 250, 'CALC-ALU', '74C922-STYLE · POCKET CALC',
      this.terminals.slice(0, 12), this.terminals.slice(12, 24));
  }
}

class CD4017Counter extends Component {
  constructor(x, y) {
    super('cd4017', x, y);
    this.count = 0;
    this.prevClkHigh = false;
    this.bounds = { x0: -52, y0: -92, x1: 52, y1: 92 };
    // DIP-16 Decade Counter (Q0..Q9 outputs + CLK, EN, RST, CO, GND, VCC)
    this.terminals = [
      { x: -60, y: -70, dx: -1, dy: 0, label: '1:Q5' },
      { x: -60, y: -50, dx: -1, dy: 0, label: '2:Q1' },
      { x: -60, y: -30, dx: -1, dy: 0, label: '3:Q0' },
      { x: -60, y: -10, dx: -1, dy: 0, label: '4:Q2' },
      { x: -60, y: 10,  dx: -1, dy: 0, label: '5:Q6' },
      { x: -60, y: 30,  dx: -1, dy: 0, label: '6:Q7' },
      { x: -60, y: 50,  dx: -1, dy: 0, label: '7:Q3' },
      { x: -60, y: 70,  dx: -1, dy: 0, label: '8:GND' },
      { x: 60, y: 70,   dx: 1, dy: 0, label: '9:Q8' },
      { x: 60, y: 50,   dx: 1, dy: 0, label: '10:Q4' },
      { x: 60, y: 30,   dx: 1, dy: 0, label: '11:Q9' },
      { x: 60, y: 10,   dx: 1, dy: 0, label: '12:CO' },
      { x: 60, y: -10,  dx: 1, dy: 0, label: '13:EN' },
      { x: 60, y: -30,  dx: 1, dy: 0, label: '14:CLK' },
      { x: 60, y: -50,  dx: 1, dy: 0, label: '15:RST' },
      { x: 60, y: -70,  dx: 1, dy: 0, label: '16:VCC' },
    ];
  }
  get displayName() { return 'CD4017 Decade Counter'; }
  getReadout() { return `Active Output: Q${this.count} (Count ${this.count}/9)`; }

  // Map Q0..Q9 to terminal index
  qTerminalIndex(q) {
    return [2, 1, 3, 6, 9, 0, 4, 5, 8, 10][q];
  }

  stamp(mna) {
    const n = this.nodes;
    const gnd = n[7], vcc = n[15];
    for (let q = 0; q < 10; q++) {
      const pinNode = n[this.qTerminalIndex(q)];
      if (q === this.count) {
        mna.conductance(vcc, pinNode, 1 / 40);
        mna.conductance(pinNode, gnd, 1e-7);
      } else {
        mna.conductance(pinNode, gnd, 1 / 40);
        mna.conductance(vcc, pinNode, 1e-7);
      }
    }
    // Carry Out (pin 12 / idx 11): HIGH for counts 0..4
    const coNode = n[11];
    if (this.count < 5) {
      mna.conductance(vcc, coNode, 1 / 40);
    } else {
      mna.conductance(coNode, gnd, 1 / 40);
    }
  }

  readResult(v, inject) {
    const n = this.nodes;
    const gnd = n[7], vcc = n[15];
    const vSupply = Math.max(0, v[vcc] - v[gnd]);
    const thresh = vSupply * 0.5;

    const clkHigh = (v[n[13]] - v[gnd]) > thresh;
    const enLow = (v[n[12]] - v[gnd]) <= thresh;
    const rstHigh = (v[n[14]] - v[gnd]) > thresh;

    if (vSupply > 2.0) {
      if (rstHigh) {
        this.count = 0;
      } else if (clkHigh && !this.prevClkHigh && enLow) {
        this.count = (this.count + 1) % 10;
      }
    } else {
      this.count = 0;
    }
    this.prevClkHigh = clkHigh;

    let iSup = 0, iGnd = 0;
    for (let q = 0; q < 10; q++) {
      const idx = this.qTerminalIndex(q);
      const pinNode = n[idx];
      const isHigh = q === this.count;
      const ih = (v[vcc] - v[pinNode]) * (isHigh ? 1 / 40 : 1e-7);
      const il = (v[pinNode] - v[gnd]) * (isHigh ? 1e-7 : 1 / 40);
      iSup += ih; iGnd += il;
      inject(idx, ih - il);
    }
    this.iFlow = iSup;
    inject(15, -iSup);
    inject(7, iGnd);
  }

  drawBody(ctx) {
    drawDIPPackage(ctx, 92, 164, 'CD4017', `Q${this.count} ACTIVE`,
      this.terminals.slice(0, 8), this.terminals.slice(8, 16));
  }
}

/* ========================================================================
   6. SENSORS, OUTPUTS & THERMAL
   ======================================================================== */
class DCMotor extends Component {
  constructor(x, y) {
    super('dcmotor', x, y);
    this.armatureResistance = 8; // 8 Ohm hobby motor -> ~1A at 9V, never overheats
    this.omega = 0;
    this.propAngle = 0;
    this.bounds = { x0: -68, y0: -32, x1: 58, y1: 32 };
    // Horizontal FA-130 hobby motor: shaft & prop on LEFT, BOTH terminals on RIGHT nylon end-cap
    this.terminals = [
      { x: 64, y: -14, dx: 1, dy: 0, label: '+' },
      { x: 64, y: 14, dx: 1, dy: 0, label: '−' },
    ];
  }
  get displayName() { return 'Toy DC Motor (FA-130)'; }
  get rpm() { return Math.round(Math.abs(this.omega) * 60 / (2 * Math.PI)); }
  getReadout() {
    return `${formatVolts(this.vDrop)} · ${formatAmps(this.iFlow)} · ${this.rpm} RPM`;
  }

  stamp(mna) {
    const [p, n] = this.nodes;
    const ke = 0.015;
    const backEmf = ke * this.omega;
    const g = 1 / this.armatureResistance;
    mna.conductance(p, n, g);
    mna.inject(p, -backEmf * g);
    mna.inject(n, backEmf * g);
  }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const ke = 0.015;
    const backEmf = ke * this.omega;
    const i = (vd - backEmf) / this.armatureResistance;
    this.vDrop = vd;
    this.iFlow = i;
    inject(0, -i);
    inject(1, i);
  }
  update(dt) {
    const targetOmega = clamp(this.vDrop * 45, -600, 600);
    this.omega += (targetOmega - this.omega) * (1 - Math.exp(-dt * 5));
    this.propAngle += this.omega * dt * 0.28;
  }

  drawBody(ctx) {
    // Rear terminal lugs & leads on the RIGHT nylon end-cap
    drawLead(ctx, 44, -14, 64, -14);
    drawLead(ctx, 44, 14, 64, 14);
    drawText(ctx, '+', 54, -23, '#dc2626', 10, 800);
    drawText(ctx, '−', 54, 23, '#2563eb', 11, 800);

    // White nylon rear end-cap (RIGHT)
    roundRect(ctx, 32, -23, 14, 46, 4);
    const cap = ctx.createLinearGradient(0, -23, 0, 23);
    cap.addColorStop(0, '#ffffff'); cap.addColorStop(0.5, '#e2e8f0'); cap.addColorStop(1, '#94a3b8');
    ctx.fillStyle = cap; ctx.fill();
    ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1; ctx.stroke();

    // Brushed steel cylindrical can (CENTER)
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.34)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -34, -25, 68, 50, 4);
    const steel = ctx.createLinearGradient(0, -25, 0, 25);
    steel.addColorStop(0, '#94a3b8');
    steel.addColorStop(0.22, '#f8fafc');
    steel.addColorStop(0.48, '#cbd5e1');
    steel.addColorStop(0.82, '#64748b');
    steel.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = steel; ctx.fill();
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();

    // Flux ring band
    ctx.fillStyle = 'rgba(71, 85, 105, 0.25)';
    ctx.fillRect(-16, -25, 32, 50);
    drawText(ctx, 'FA-130', 0, -5, '#1e293b', 9.5, 800);
    drawText(ctx, `${this.rpm} RPM`, 0, 8, '#334155', 7.5, 700);

    // Stepped front bearing boss (LEFT)
    roundRect(ctx, -43, -11, 9, 22, 2);
    ctx.fillStyle = metalGradient(ctx, 0, -11, 0, 11); ctx.fill();
    ctx.strokeStyle = '#475569'; ctx.stroke();

    // Protruding steel shaft (LEFT)
    roundRect(ctx, -60, -3, 17, 6, 1.5);
    ctx.fillStyle = metalGradient(ctx, 0, -3, 0, 3); ctx.fill();
    ctx.strokeStyle = '#334155'; ctx.stroke();

    // Spinning propeller mounted on left shaft tip
    ctx.save();
    ctx.translate(-56, 0);
    const bladeLen = 30 * Math.cos(this.propAngle);
    ctx.beginPath();
    ctx.ellipse(0, bladeLen * 0.5, 4.5, Math.abs(bladeLen * 0.5) + 3, 0, 0, Math.PI * 2);
    ctx.ellipse(0, -bladeLen * 0.5, 4.5, Math.abs(bladeLen * 0.5) + 3, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.85)';
    ctx.fill();
    ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 1; ctx.stroke();

    // Nose spinner cone
    ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#f97316'; ctx.fill(); ctx.stroke();
    ctx.restore();
  }
}

class ActiveBuzzer extends Component {
  constructor(x, y) {
    super('buzzer', x, y);
    this.buzzing = false;
    this.bounds = { x0: -28, y0: -28, x1: 28, y1: 28 };
    this.terminals = [
      { x: -12, y: 40, dx: 0, dy: 1, label: '+' },
      { x: 12, y: 40, dx: 0, dy: 1, label: '−' },
    ];
  }
  get displayName() { return 'Active Piezo Buzzer'; }
  getReadout() { return `${formatVolts(this.vDrop)} · ${this.buzzing ? '🔊 Beeping (2.4 kHz)' : 'Silent'}`; }

  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], 1 / 240); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd / 240;
    this.vDrop = vd; this.iFlow = i;
    this.buzzing = vd >= 2.2;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx, time) {
    drawLead(ctx, -12, 20, -12, 40);
    drawLead(ctx, 12, 20, 12, 40);
    drawText(ctx, '+', -19, 34, '#dc2626', 10, 800);
    drawText(ctx, '−', 19, 34, '#2563eb', 10, 800);

    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.38)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2);
    const body = ctx.createRadialGradient(-8, -8, 2, 0, 0, 28);
    body.addColorStop(0, '#334155'); body.addColorStop(0.6, '#0f172a'); body.addColorStop(1, '#020617');
    ctx.fillStyle = body; ctx.fill(); ctx.restore();

    // Sound hole
    ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = metalGradient(ctx, -6, -6, 6, 6); ctx.fill();

    if (this.buzzing) {
      const pulse = (time * 6) % 1;
      ctx.beginPath(); ctx.arc(0, 0, 28 + pulse * 16, -0.7, 0.7);
      ctx.strokeStyle = `rgba(37, 99, 235, ${1 - pulse})`;
      ctx.lineWidth = 2.2; ctx.stroke();
    }
  }
}

class LDRSensor extends Component {
  constructor(x, y) {
    super('ldr', x, y);
    this.lux = 50; // 0 (dark) .. 100 (bright light)
    this.bounds = { x0: -24, y0: -26, x1: 24, y1: 26 };
    this.terminals = [
      { x: -10, y: 40, dx: 0, dy: 1, label: '1' },
      { x: 10, y: 40, dx: 0, dy: 1, label: '2' },
    ];
  }
  get displayName() { return 'LDR Photoresistor'; }
  get resistance() {
    // 100 kOhm in dark -> ~400 Ohm in bright light
    return Math.round(100000 * Math.pow(0.004, this.lux / 100));
  }
  getProperties() {
    return [{ key: 'lux', label: 'Light Level', type: 'range', unit: '%', min: 0, max: 100, step: 1 }];
  }
  getReadout() { return `Light ${this.lux}% · R = ${formatOhms(this.resistance)}`; }
  serializeProps() { return { lux: this.lux }; }
  deserializeProps(d) { if (d.lux !== undefined) this.lux = d.lux; }

  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], 1 / this.resistance); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd / this.resistance;
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx) {
    drawLead(ctx, -10, 16, -10, 40);
    drawLead(ctx, 10, 16, 10, 40);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    ctx.beginPath(); ctx.arc(0, -4, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#f8fafc'; ctx.fill();
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();

    // Cadmium-sulfide serpentine track
    ctx.strokeStyle = '#ea580c';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-10, -12); ctx.lineTo(10, -12);
    ctx.lineTo(-10, -6); ctx.lineTo(10, -6);
    ctx.lineTo(-10, 0); ctx.lineTo(10, 0);
    ctx.lineTo(-10, 6); ctx.lineTo(10, 6);
    ctx.stroke();

    drawText(ctx, `☀ ${this.lux}%`, 0, -32, COLORS.textDim, 10, 700);
  }
}

class NTCThermistor extends Component {
  constructor(x, y) {
    super('thermistor', x, y);
    this.tempC = 25;
    this.bounds = { x0: -22, y0: -26, x1: 22, y1: 26 };
    this.terminals = [
      { x: -10, y: 40, dx: 0, dy: 1, label: '1' },
      { x: 10, y: 40, dx: 0, dy: 1, label: '2' },
    ];
  }
  get displayName() { return 'NTC Thermistor (10k)'; }
  get resistance() {
    // Steinhart-Hart / Beta approximation (R25 = 10k, B = 3950)
    const tK = this.tempC + 273.15;
    return Math.round(10000 * Math.exp(3950 * (1 / tK - 1 / 298.15)));
  }
  getProperties() {
    return [{ key: 'tempC', label: 'Temp', type: 'range', unit: '°C', min: -10, max: 120, step: 1 }];
  }
  getReadout() { return `${this.tempC}°C · R = ${formatOhms(this.resistance)}`; }
  serializeProps() { return { tempC: this.tempC }; }
  deserializeProps(d) { if (d.tempC !== undefined) this.tempC = d.tempC; }

  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], 1 / this.resistance); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd / this.resistance;
    this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx) {
    drawLead(ctx, -10, 10, -10, 40);
    drawLead(ctx, 10, 10, 10, 40);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.32)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    ctx.beginPath(); ctx.ellipse(0, -6, 13, 16, 0, 0, Math.PI * 2);
    const bead = ctx.createRadialGradient(-4, -12, 2, 0, -6, 16);
    bead.addColorStop(0, '#475569'); bead.addColorStop(0.5, '#0f172a'); bead.addColorStop(1, '#020617');
    ctx.fillStyle = bead; ctx.fill();
    ctx.restore();
    drawText(ctx, `${this.tempC}°C`, 0, -30, COLORS.textDim, 10, 700);
  }
}

class SevenSegmentDisplay extends Component {
  constructor(x, y) {
    super('7seg', x, y);
    this.segCurrents = new Float32Array(7);
    this.bounds = { x0: -40, y0: -52, x1: 40, y1: 52 };
    // Common Cathode (pin 7 = COM), pins 0..6 = A,B,C,D,E,F,G
    this.terminals = [
      { x: -30, y: -60, dx: 0, dy: -1, label: 'A' },
      { x: -10, y: -60, dx: 0, dy: -1, label: 'B' },
      { x: 10,  y: -60, dx: 0, dy: -1, label: 'C' },
      { x: 30,  y: -60, dx: 0, dy: -1, label: 'D' },
      { x: -30, y: 60,  dx: 0, dy: 1, label: 'E' },
      { x: -10, y: 60,  dx: 0, dy: 1, label: 'F' },
      { x: 10,  y: 60,  dx: 0, dy: 1, label: 'G' },
      { x: 30,  y: 60,  dx: 0, dy: 1, label: 'COM' },
    ];
  }
  get displayName() { return '7-Segment LED Display'; }
  getReadout() {
    const lit = ['A','B','C','D','E','F','G'].filter((_, i) => this.segCurrents[i] > 0.001).join('');
    return `Active segments: ${lit || 'None'}`;
  }

  stamp(mna, guess) {
    const com = this.nodes[7];
    for (let s = 0; s < 7; s++) {
      const a = this.nodes[s];
      const vd = guess[a] - guess[com];
      const op = diodeOperatingPoint(vd, {
        saturationCurrent: 0.0016, thermalVoltage: 0.15, seriesResistance: 40, threshold: 2.0,
      });
      const ieq = op.current - op.conductance * vd;
      mna.conductance(a, com, op.conductance);
      mna.inject(a, -ieq);
      mna.inject(com, ieq);
    }
  }
  readResult(v, inject) {
    const com = this.nodes[7];
    let total = 0;
    for (let s = 0; s < 7; s++) {
      const i = diodeOperatingPoint(v[this.nodes[s]] - v[com], {
        saturationCurrent: 0.0016, thermalVoltage: 0.15, seriesResistance: 40, threshold: 2.0,
      }).current;
      this.segCurrents[s] = i;
      total += i;
      inject(s, -i);
    }
    this.iFlow = total;
    inject(7, total);
  }

  drawBody(ctx) {
    for (const t of this.terminals) drawLead(ctx, t.x, t.y > 0 ? 46 : -46, t.x, t.y);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.36)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -38, -48, 76, 96, 7);
    ctx.fillStyle = '#0f172a'; ctx.fill();
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();

    const segRects = [
      [-14, -34, 28, 5],  // A
      [14, -28, 5, 25],   // B
      [14, 3, 5, 25],     // C
      [-14, 29, 28, 5],   // D
      [-19, 3, 5, 25],    // E
      [-19, -28, 5, 25],  // F
      [-14, -2.5, 28, 5], // G
    ];
    segRects.forEach(([sx, sy, sw, sh], i) => {
      const on = clamp(this.segCurrents[i] / 0.015, 0, 1);
      roundRect(ctx, sx, sy, sw, sh, 2.5);
      ctx.fillStyle = on > 0.05 ? `rgba(239, 68, 68, ${0.25 + 0.75 * on})` : '#1e293b';
      ctx.fill();
    });
  }
}

class Relay extends Component {
  constructor(x, y) {
    super('relay', x, y);
    this.energized = false;
    this.bounds = { x0: -48, y0: -38, x1: 48, y1: 38 };
    // Coil: 0 (+), 1 (-); Contact: 2 (COM), 3 (NO), 4 (NC)
    this.terminals = [
      { x: -60, y: -20, dx: -1, dy: 0, label: 'COIL+' },
      { x: -60, y: 20,  dx: -1, dy: 0, label: 'COIL−' },
      { x: 60, y: 0,    dx: 1, dy: 0, label: 'COM' },
      { x: 60, y: -24,  dx: 1, dy: 0, label: 'NO' },
      { x: 60, y: 24,   dx: 1, dy: 0, label: 'NC' },
    ];
  }
  get displayName() { return 'SPDT Electromagnetic Relay'; }
  getReadout() { return `Coil ${formatVolts(this.vDrop)} · ${this.energized ? 'Energized (NO)' : 'Idle (NC)'}`; }

  stamp(mna) {
    const [cP, cN, com, no, nc] = this.nodes;
    mna.conductance(cP, cN, 1 / 120); // 120 Ohm relay coil
    mna.conductance(com, no, this.energized ? 200 : GMIN);
    mna.conductance(com, nc, this.energized ? GMIN : 200);
  }
  readResult(v, inject) {
    const [cP, cN, com, no, nc] = this.nodes;
    const vCoil = v[cP] - v[cN];
    const iCoil = vCoil / 120;
    this.vDrop = vCoil;
    this.iFlow = iCoil;
    this.energized = Math.abs(vCoil) >= 3.6;

    const iNo = (v[com] - v[no]) * (this.energized ? 200 : GMIN);
    const iNc = (v[com] - v[nc]) * (this.energized ? GMIN : 200);
    inject(0, -iCoil); inject(1, iCoil);
    inject(2, -(iNo + iNc)); inject(3, iNo); inject(4, iNc);
  }
  drawBody(ctx) {
    for (const t of this.terminals) drawLead(ctx, t.x > 0 ? 44 : -44, t.y, t.x, t.y);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.34)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -46, -36, 92, 72, 8);
    const body = ctx.createLinearGradient(-46, -36, 46, 36);
    body.addColorStop(0, '#3b82f6'); body.addColorStop(0.5, '#2563eb'); body.addColorStop(1, '#1d4ed8');
    ctx.fillStyle = body; ctx.fill();
    ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();

    // Schematic overlay on top of blue relay housing
    roundRect(ctx, -32, -20, 18, 40, 3);
    ctx.strokeStyle = '#dbeafe'; ctx.lineWidth = 1.5; ctx.stroke();
    strokeLine(ctx, -32, -10, -14, 10);

    // Armature switch
    ctx.beginPath(); ctx.arc(28, 0, 3, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(28, 0);
    ctx.lineTo(10, this.energized ? -18 : 18);
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.5; ctx.stroke();
    drawText(ctx, '5V RELAY', 0, -28, '#eff6ff', 8, 800);
  }
}

function drawLCD(ctx, x, y, w, h, value, accent = '#0f172a') {
  roundRect(ctx, x, y, w, h, 5);
  const lcd = ctx.createLinearGradient(0, y, 0, y + h);
  lcd.addColorStop(0, '#d9f2cf'); lcd.addColorStop(1, '#9fbe9b');
  ctx.fillStyle = lcd; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = '#111827'; ctx.stroke();
  drawText(ctx, value, x + w / 2, y + h / 2 + 1, accent, 15, 800);
}

class Voltmeter extends Component {
  constructor(x, y) {
    super('voltmeter', x, y);
    this.internalResistance = 10e6;
    this.measuredVoltage = 0;
    this.bounds = { x0: -48, y0: -64, x1: 48, y1: 62 };
    this.terminals = [
      { x: 25, y: 76, dx: 0, dy: 1, label: '+' },
      { x: -25, y: 76, dx: 0, dy: 1, label: '−' },
    ];
  }
  get displayName() { return 'Digital Voltmeter'; }
  getReadout() { return `V = ${formatSignedVolts(this.measuredVoltage)} · Rin 10 MΩ`; }
  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], 1 / this.internalResistance); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd / this.internalResistance;
    this.measuredVoltage = vd; this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx) {
    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.32)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -48, -64, 96, 126, 13);
    const shell = ctx.createLinearGradient(-48, 0, 48, 0);
    shell.addColorStop(0, '#9b6906'); shell.addColorStop(.2, '#facc15');
    shell.addColorStop(.55, '#fef08a'); shell.addColorStop(1, '#a16207');
    ctx.fillStyle = shell; ctx.fill(); ctx.restore();
    roundRect(ctx, -42, -58, 84, 114, 10);
    ctx.fillStyle = '#1e293b'; ctx.fill();
    drawLCD(ctx, -34, -47, 68, 27, this.measuredVoltage.toFixed(2), '#10251a');
    drawText(ctx, 'V DC', 0, -10, '#e2e8f0', 9, 800);
    ctx.beginPath(); ctx.arc(0, 17, 18, 0, Math.PI * 2);
    ctx.fillStyle = metalGradient(ctx, -18, 0, 18, 34); ctx.fill();
    for (const [x, color, label] of [[25, '#ef4444', '+'], [-25, '#111827', '−']]) {
      ctx.beginPath(); ctx.arc(x, 55, 7, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#cbd5e1'; ctx.stroke();
      drawText(ctx, label, x, 69, color, 10, 800);
    }
  }
}

class Ammeter extends Component {
  constructor(x, y) {
    super('ammeter', x, y);
    this.internalResistance = 0.005;
    this.measuredCurrent = 0;
    this.bounds = { x0: -52, y0: -46, x1: 52, y1: 48 };
    this.terminals = [
      { x: 27, y: 62, dx: 0, dy: 1, label: '+' },
      { x: -27, y: 62, dx: 0, dy: 1, label: '−' },
    ];
  }
  get displayName() { return 'Digital Ammeter'; }
  getReadout() { return `I = ${formatSignedAmps(this.measuredCurrent)} · Rshunt 5 mΩ`; }
  stamp(mna) { mna.conductance(this.nodes[0], this.nodes[1], 1 / this.internalResistance); }
  readResult(v, inject) {
    const vd = v[this.nodes[0]] - v[this.nodes[1]];
    const i = vd / this.internalResistance;
    this.measuredCurrent = i; this.vDrop = vd; this.iFlow = i;
    inject(0, -i); inject(1, i);
  }
  drawBody(ctx) {
    ctx.save(); ctx.shadowColor = 'rgba(15,23,42,.33)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -52, -46, 104, 94, 12);
    const shell = ctx.createLinearGradient(-52, 0, 52, 0);
    shell.addColorStop(0, '#0f2f55'); shell.addColorStop(.35, '#2563a8');
    shell.addColorStop(.7, '#3b82c4'); shell.addColorStop(1, '#12375d');
    ctx.fillStyle = shell; ctx.fill(); ctx.restore();
    roundRect(ctx, -46, -40, 92, 82, 9);
    ctx.fillStyle = '#1e293b'; ctx.fill();
    drawLCD(ctx, -36, -29, 72, 29, formatSignedAmps(this.measuredCurrent), '#142319');
    drawText(ctx, 'DC CURRENT', 0, 13, '#e2e8f0', 9, 800);
    for (const [x, color, label] of [[27, '#ef4444', '+'], [-27, '#0f172a', '−']]) {
      ctx.beginPath(); ctx.arc(x, 43, 7, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#cbd5e1'; ctx.stroke();
      drawText(ctx, label, x, 57, '#f8fafc', 9, 800);
    }
  }
}

class Heatsink extends Component {
  constructor(x, y) {
    super('heatsink', x, y);
    this.bounds = { x0: -48, y0: -38, x1: 48, y1: 38 };
    this.terminals = [
      { x: 0, y: 46, dx: 0, dy: 1, label: 'TAB' },
    ];
  }
  get displayName() { return 'Aluminum Fin Heatsink'; }
  getReadout() { return 'Thermal Dissipation · RθJA = 8 °C/W'; }
  drawBody(ctx) {
    drawLead(ctx, 0, 32, 0, 46);
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,.34)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(ctx, -46, -36, 92, 70, 5);
    const body = ctx.createLinearGradient(-46, -36, 46, 34);
    body.addColorStop(0, '#0f172a'); body.addColorStop(0.5, '#334155'); body.addColorStop(1, '#020617');
    ctx.fillStyle = body; ctx.fill();
    ctx.restore();

    // Extruded cooling fins
    for (let fx = -40; fx <= 34; fx += 10.5) {
      roundRect(ctx, fx, -34, 6, 54, 2);
      ctx.fillStyle = metalGradient(ctx, fx, -34, fx + 6, 20);
      ctx.fill();
    }
    // Mounting hole
    ctx.beginPath(); ctx.arc(0, 26, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#cbd5e1'; ctx.fill();
    drawText(ctx, 'TO-220 COOLER', 0, -6, '#f8fafc', 7.5, 800);
  }
}

/* ------------------------------------------------------------------------
   HV arc generator module: MNA input load + built-in flexible HV leads.
   The two red output leads belong to the component (not wires); only IN+/IN-
   are wireable terminals. Tip separation is `props.gapMm`.
   ------------------------------------------------------------------------ */
const HV_TIERS = {
  // Legacy keys are retained so previously saved CircuitLab files still load.
  '400kV': {
    label: '6 V · 1 mA', vMin: 3, nominalInput: 5, vMax: 6.5, vBurn: 7.5,
    outputVoltage: 6, outputCurrentLimit: 0.001, efficiency: 0.78,
    defaultGap: 12, maxGap: 25, limit: 8,
    level: 0.35, color: '167,139,250', core: '245,243,255', branches: 1, width: 1.4, rise: 3,
  },
  '1000kV': {
    label: '12 V · 1 mA', vMin: 6, nominalInput: 10, vMax: 12.5, vBurn: 14,
    outputVoltage: 12, outputCurrentLimit: 0.001, efficiency: 0.8,
    defaultGap: 30, maxGap: 55, limit: 10,
    level: 0.65, color: '192,132,252', core: '250,245,255', branches: 2, width: 2, rise: 7,
  },
  '2000kV': {
    label: '24 V · 1 mA', vMin: 12, nominalInput: 20, vMax: 24.5, vBurn: 27,
    outputVoltage: 24, outputCurrentLimit: 0.001, efficiency: 0.82,
    defaultGap: 55, maxGap: 95, limit: 6,
    level: 1, color: '99,120,255', core: '224,236,255', branches: 3, width: 2.6, rise: 11,
  },
};
const HV_CX = 95, HV_TIP_Y = -40, HV_PIN_TOP = -49;

class HVGenerator extends Component {
  constructor(x, y) {
    super('hv-generator', x, y);
    this.props = { tier: '400kV', gapMm: HV_TIERS['400kV'].defaultGap };
    this.mode = 'low';
    this.arcing = false;             // visual spark only; not an air-breakdown calculation
    this.overdrive = false;
    this.overBurn = false;
    this.burnt = false;
    this.fault = null;
    this.arcTime = 0;
    this.heat = 0;
    this.smoulder = 0;
    this.vInput = 0;
    this.iInput = 0;
    this.vOutput = 0;
    this.iOutput = 0;
    this.outputPowerW = 0;
    this.stampInputG = GMIN;
    this.stampOutputG = GMIN;
    this.stampOutputVoltage = 0;
    this.terminals = [
      { x: -60, y: -20, dx: -1, dy: 0, label: 'IN+' },
      { x: -60, y: 20, dx: -1, dy: 0, label: 'IN−' },
      { x: 0, y: HV_TIP_Y, dx: -1, dy: 0, label: 'OUT+' },
      { x: 0, y: HV_TIP_Y, dx: 1, dy: 0, label: 'OUT−' },
    ];
    this.updateBounds();
  }

  get displayName() { return `HV-style Generator · ${this.spec.outputVoltage} V`; }
  get spec() { return HV_TIERS[this.props.tier] || HV_TIERS['400kV']; }
  get tier() { return this.props.tier; }
  set tier(v) {
    if (!HV_TIERS[v] || v === this.props.tier) return;
    this.props.tier = v;
    this.gapMm = HV_TIERS[v].defaultGap;
    this.arcTime = 0;
    this.heat = 0;
  }
  get gapMm() { return this.props.gapMm; }
  set gapMm(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return;
    this.props.gapMm = clamp(Math.round(n), 1, 100);
    this.updateBounds();
  }
  get tipSep() { return Math.max(5, this.props.gapMm); }
  tipLocal(i) { return { x: HV_CX + (i ? 1 : -1) * this.tipSep / 2, y: HV_PIN_TOP }; }
  localToWorld(x, y) {
    const p = this.rotateVector(x, y);
    return { x: this.x + p.x, y: this.y + p.y };
  }
  updateBounds() {
    this.bounds = { x0: -54, y0: -64, x1: Math.max(78, HV_CX + this.tipSep / 2 + 16), y1: 40 };
    if (this.terminals?.length >= 4) {
      const plus = this.tipLocal(0), minus = this.tipLocal(1);
      Object.assign(this.terminals[2], plus, { y: HV_TIP_Y, dx: -1, dy: 0, label: 'OUT+' });
      Object.assign(this.terminals[3], minus, { y: HV_TIP_Y, dx: 1, dy: 0, label: 'OUT−' });
    }
  }

  getProperties() {
    return [
      { key: 'tier', label: 'Output profile', type: 'select', rerender: true,
        options: Object.entries(HV_TIERS).map(([value, s]) => ({ value, label: s.label })) },
      { key: 'gapMm', label: 'Spark gap (visual)', type: 'range', unit: ' mm', min: 1, max: 100, step: 1 },
      { type: 'info', text: 'Averaged MNA demo: output is capped at 24 V / 1 mA. Spark artwork is visual-only, not real air breakdown.' },
      { type: 'button', label: 'Replace', action: c => c.replace() },
    ];
  }
  serializeProps() { return { tier: this.props.tier, gapMm: this.props.gapMm }; }
  deserializeProps(d) {
    if (HV_TIERS[d.tier]) this.props.tier = d.tier;
    if (d.gapMm !== undefined) this.gapMm = d.gapMm;
    else this.updateBounds();
  }

  getReadout() {
    const t = this.spec;
    let status;
    if (this.burnt) status = `BURNED OUT (${this.fault || 'fault'}) · press Replace`;
    else if (this.mode === 'reverse') status = 'Reverse input polarity · output disabled';
    else if (this.mode === 'low') status = `Input below ${formatVolts(t.vMin)} · output idle`;
    else if (this.arcing) status = `SIMULATED SPARK (visual only) · heat ${Math.round(this.heat * 100)}%`;
    else status = 'Output active · visual gap open';
    return `IN ${formatVolts(this.vInput)} / ${formatAmps(this.iInput)} · OUT ${formatVolts(this.vOutput)} / ${formatAmps(this.iOutput)} · limit ${formatAmps(t.outputCurrentLimit)} · ${status}`;
  }

  outputSetpoint(vin) {
    const t = this.spec;
    if (this.burnt || vin < t.vMin || vin <= 0) return 0;
    return clamp(vin * (t.outputVoltage / t.nominalInput), 0, t.outputVoltage);
  }

  // Average-value converter equivalent. Output is a current-limited Thevenin source
  // coupled to the input by a controlled MNA current source. Input power follows
  // the previous solved output load, avoiding a fixed-resistance fake output.
  stamp(mna, guess) {
    const [inP, inN, outP, outN] = this.nodes;
    if (this.burnt) {
      mna.conductance(inP, inN, GMIN);
      mna.conductance(outP, outN, GMIN);
      this.stampInputG = this.stampOutputG = GMIN;
      this.stampOutputVoltage = 0;
      return;
    }

    const t = this.spec;
    const vin = guess[inP] - guess[inN];
    const active = vin >= t.vMin;
    const ratio = t.outputVoltage / t.nominalInput;
    const rawSetpoint = active ? vin * ratio : 0;
    const setpoint = clamp(rawSetpoint, 0, t.outputVoltage);
    const rOut = t.outputVoltage / t.outputCurrentLimit;
    const gOut = 1 / rOut;

    const pin = active ? Math.max(0.001, this.outputPowerW / t.efficiency) : 0;
    const gIn = active ? pin / Math.max(vin * vin, 0.25) : GMIN;
    this.stampInputG = Math.max(GMIN, Math.min(gIn, 1 / 100));
    this.stampOutputG = active ? gOut : GMIN;
    this.stampOutputVoltage = setpoint;

    mna.conductance(inP, inN, this.stampInputG);
    mna.conductance(outP, outN, this.stampOutputG);
    if (active && rawSetpoint < t.outputVoltage) {
      mna.controlledCurrent(outP, outN, [{ p: inP, n: inN, g: -gOut * ratio }], 0);
    } else if (active) {
      mna.inject(outP, gOut * t.outputVoltage);
      mna.inject(outN, -gOut * t.outputVoltage);
    }
  }

  readResult(v, inject) {
    const [inP, inN, outP, outN] = this.nodes;
    const t = this.spec;
    const vin = v[inP] - v[inN];
    const vout = v[outP] - v[outN];
    const vset = this.outputSetpoint(vin);
    const iIn = vin * this.stampInputG;
    const iOutBranch = (vout - vset) * this.stampOutputG;
    const iOut = -iOutBranch;

    this.vInput = this.vDrop = vin;
    this.iInput = this.iFlow = iIn;
    this.vOutput = vout;
    this.iOutput = iOut;
    this.outputPowerW = Math.max(0, vset * iOut); // includes internal output-resistance loss

    inject(0, -iIn); inject(1, iIn);
    inject(2, -iOutBranch); inject(3, iOutBranch);

    if (this.burnt) this.mode = 'burnt';
    else if (vin < -0.5) this.mode = 'reverse';
    else if (vin >= t.vMin - (this.mode === 'run' ? 0.35 : 0)) this.mode = 'run';
    else this.mode = 'low';
    this.arcing = this.mode === 'run' && this.gapMm <= t.maxGap && vset >= t.outputVoltage * 0.55;
    this.overdrive = vin > t.vMax;
    this.overBurn = !this.burnt && vin > t.vBurn;
  }

  arcCenter() {
    const a = this.tipLocal(0), b = this.tipLocal(1);
    return this.localToWorld((a.x + b.x) / 2, HV_TIP_Y - this.spec.rise * 0.6);
  }
  smokePuff(strength) {
    const p = this.localToWorld(HV_CX, -56);
    fx.smoke(p.x, p.y, { size: 4 + 5 * strength, dark: 0.2 + 0.5 * strength, spread: 14, rise: 40 + 40 * strength });
  }
  burn(reason) {
    this.burnt = true; this.fault = reason; this.arcing = false; this.mode = 'burnt';
    this.outputPowerW = 0;
    this.smoulder = 4;
    fx.sound.pop(0.45);
    const c = this.arcCenter();
    for (let i = 0; i < 14; i++) this.smokePuff(1);
    for (let i = 0; i < 18; i++) fx.spark(c.x, c.y, 220);
  }
  replace() {
    this.burnt = false; this.fault = null; this.arcTime = 0; this.heat = 0;
    this.smoulder = 0; this.mode = 'low'; this.arcing = false;
    this.outputPowerW = 0; this.vInput = this.iInput = this.vOutput = this.iOutput = 0;
  }
  update(dt) {
    const t = this.spec;
    if (this.burnt) {
      if (this.smoulder > 0) { this.smoulder -= dt; if (Math.random() < dt * 8) this.smokePuff(0.6); }
      return;
    }
    if (this.overBurn) { this.burn('input over-voltage'); return; }
    this.arcTime = clamp(this.arcTime + dt * (this.arcing ? (this.overdrive ? 1.8 : 1) : -0.6), 0, t.limit);
    this.heat = this.arcTime / t.limit;
    if (this.heat >= 1) { this.burn('thermal overload'); return; }

    if (this.arcing) {
      const c = this.arcCenter();
      fx.sound.crackle(t.level);
      if (Math.random() < dt * (6 + 14 * t.level)) fx.spark(c.x, c.y, 80 + 120 * t.level);
      if (Math.random() < dt * (5 + 12 * t.level)) fx.heat(c.x, c.y - 4, { size: 4 + 4 * t.level, rise: 50 + 40 * t.level });
    }
    if (this.heat > 0.12 && Math.random() < dt * (4 + 26 * this.heat)) {
      const p = this.localToWorld(-9, -38);
      fx.heat(p.x, p.y, { size: 6, spread: 8 });
    }
    if (this.heat > 0.55 && Math.random() < dt * (6 + 50 * (this.heat - 0.55))) this.smokePuff(this.heat);
  }

  drawArc(ctx, ax, bx, y0) {
    const t = this.spec, span = bx - ax, rnd = () => Math.random() * 2 - 1;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const rad = 16 + span * 0.5 + t.width * 5;
    const glow = ctx.createRadialGradient((ax + bx) / 2, y0 - t.rise * 0.6, 2, (ax + bx) / 2, y0 - t.rise * 0.6, rad);
    glow.addColorStop(0, `rgba(${t.color},0.38)`); glow.addColorStop(1, `rgba(${t.color},0)`);
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc((ax + bx) / 2, y0 - t.rise * 0.6, rad, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 0.7 + 0.3 * Math.random();
    for (let b = 0; b < t.branches; b++) {
      const bow = t.rise * (1 + 0.5 * b), amp = 2.5 + span * 0.05 + b * 1.5;
      const n = Math.max(6, Math.round(span / 5) + 6);
      ctx.beginPath();
      for (let k = 0; k <= n; k++) {
        const u = k / n, env = Math.sin(Math.PI * u), edge = k > 0 && k < n;
        const x = ax + span * u + (edge ? rnd() * 2 : 0);
        const y = y0 - env * bow + (edge ? rnd() * amp * env : 0);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (const [w, c] of [[t.width * 4, `rgba(${t.color},0.16)`], [t.width * 1.8, `rgba(${t.color},0.6)`], [t.width * 0.7, `rgba(${t.core},0.95)`]]) {
        ctx.lineWidth = w; ctx.strokeStyle = c; ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawBody(ctx) {
    const t = this.spec, half = this.tipSep / 2;
    const tipX = [HV_CX - half, HV_CX + half], roots = [-8, 8];

    // Input cable lugs.
    drawLead(ctx, -60, -20, -46, -20);
    drawLead(ctx, -60, 20, -46, 20);
    for (const [y, color] of [[-20, '#dc2626'], [20, '#16a34a']]) {
      roundRect(ctx, -58, y - 3, 14, 6, 3); ctx.fillStyle = color; ctx.fill();
    }
    drawText(ctx, 'IN+', -52, -31, '#fca5a5', 8, 800);
    drawText(ctx, 'IN−', -52, 31, '#86efac', 8, 800);

    // Extruded lower shell and raised enclosure: Canvas pseudo-3D shading.
    ctx.save();
    ctx.shadowColor = 'rgba(2,6,23,.48)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 6;
    roundRect(ctx, -50, -31, 84, 70, 10);
    const shell = ctx.createLinearGradient(-50, -31, 34, 39);
    shell.addColorStop(0, '#475569'); shell.addColorStop(0.42, '#111827'); shell.addColorStop(1, '#020617');
    ctx.fillStyle = shell; ctx.fill(); ctx.restore();
    roundRect(ctx, -48, -36, 80, 68, 9);
    const body = ctx.createLinearGradient(-48, -36, 32, 32);
    body.addColorStop(0, '#334155'); body.addColorStop(0.18, '#172033');
    body.addColorStop(0.58, '#080d17'); body.addColorStop(1, '#02040a');
    ctx.fillStyle = body; ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = this.heat > 0.3 ? `rgba(239,68,68,${this.heat})` : '#64748b'; ctx.stroke();

    // Brushed-metal inset panel and subtle extrusion highlight.
    roundRect(ctx, -44, -31, 72, 58, 6);
    const panel = ctx.createLinearGradient(-44, -31, 28, 27);
    panel.addColorStop(0, 'rgba(148,163,184,.22)'); panel.addColorStop(0.45, 'rgba(15,23,42,.08)');
    panel.addColorStop(1, 'rgba(0,0,0,.28)');
    ctx.fillStyle = panel; ctx.fill();
    ctx.strokeStyle = 'rgba(203,213,225,.18)'; ctx.lineWidth = 0.8; ctx.stroke();

    // Four recessed case screws.
    for (const [x, y] of [[-40, -27], [24, -27], [-40, 23], [24, 23]]) {
      ctx.beginPath(); ctx.arc(x, y, 3.1, 0, Math.PI * 2);
      ctx.fillStyle = '#020617'; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = '#94a3b8'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 1.7, y + 1.3); ctx.lineTo(x + 1.7, y - 1.3);
      ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 0.8; ctx.stroke();
    }

    drawText(ctx, 'HV-STYLE MODULE', -8, -12, '#e2e8f0', 8.5, 800);
    drawText(ctx, `${t.outputVoltage} V`, -8, 4, `rgb(${t.color})`, 16, 900);
    drawText(ctx, 'MNA · 1 mA CURRENT LIMIT', -8, 19, '#cbd5e1', 6.3, 700);

    // Status LED with a soft lens highlight.
    const ledColor = { run: '#4ade80', low: '#facc15', reverse: '#ef4444', burnt: '#7f1d1d' }[this.mode] || '#facc15';
    ctx.save(); ctx.shadowColor = ledColor; ctx.shadowBlur = this.mode === 'run' ? 9 : 2;
    ctx.beginPath(); ctx.arc(-32, -16, 3.5, 0, Math.PI * 2); ctx.fillStyle = ledColor; ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.arc(-32, -16, 3.5, 0, Math.PI * 2); ctx.lineWidth = 0.8; ctx.strokeStyle = '#cbd5e1'; ctx.stroke();

    if (this.heat > 0.1 && !this.burnt) {
      const g = ctx.createRadialGradient(-8, 0, 4, -8, 0, 48);
      g.addColorStop(0, `rgba(239,68,68,${0.3 * this.heat})`); g.addColorStop(1, 'rgba(239,68,68,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(-8, 0, 48, 0, Math.PI * 2); ctx.fill();
    }

    // Layered silicone output leads and machined electrode tips.
    for (let i = 0; i < 2; i++) {
      roundRect(ctx, 28, roots[i] - 6, 10, 12, 3);
      ctx.fillStyle = '#020617'; ctx.fill();
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
      ctx.beginPath(); ctx.moveTo(34, roots[i]);
      ctx.bezierCurveTo(68, roots[i], tipX[i], HV_TIP_Y + 34, tipX[i], HV_TIP_Y);
      ctx.lineWidth = 8; ctx.strokeStyle = '#450a0a'; ctx.stroke();
      ctx.restore();
      ctx.beginPath(); ctx.moveTo(34, roots[i]);
      ctx.bezierCurveTo(68, roots[i], tipX[i], HV_TIP_Y + 34, tipX[i], HV_TIP_Y);
      ctx.lineWidth = 5.5; ctx.strokeStyle = '#b91c1c'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(34, roots[i] - 1.1);
      ctx.bezierCurveTo(68, roots[i] - 1.1, tipX[i] - 1.1, HV_TIP_Y + 34, tipX[i] - 1.1, HV_TIP_Y);
      ctx.lineWidth = 1.1; ctx.strokeStyle = 'rgba(254,202,202,.65)'; ctx.stroke();

      roundRect(ctx, tipX[i] - 2.4, HV_PIN_TOP - 1, 4.8, 14, 1.7);
      ctx.fillStyle = metalGradient(ctx, tipX[i] - 2.4, HV_PIN_TOP, tipX[i] + 2.4, HV_TIP_Y);
      ctx.fill(); ctx.lineWidth = 0.8; ctx.strokeStyle = '#475569'; ctx.stroke();
      ctx.beginPath(); ctx.arc(tipX[i], HV_TIP_Y, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = '#e2e8f0'; ctx.fill(); ctx.strokeStyle = '#64748b'; ctx.stroke();
    }
    drawText(ctx, 'OUT+', tipX[0], -62, '#fca5a5', 7, 800);
    drawText(ctx, 'OUT−', tipX[1], -62, '#fca5a5', 7, 800);

    if (this.burnt) {
      const soot = ctx.createRadialGradient(-8, 0, 4, -8, 0, 70);
      soot.addColorStop(0, 'rgba(15,23,42,.65)'); soot.addColorStop(1, 'rgba(15,23,42,0)');
      ctx.fillStyle = soot; ctx.beginPath(); ctx.arc(-8, 0, 70, 0, Math.PI * 2); ctx.fill();
      drawText(ctx, 'BURNT OUT', -8, -23, '#fca5a5', 8, 800);
    } else if (this.arcing) {
      this.drawArc(ctx, tipX[0], tipX[1], HV_TIP_Y);
    }
  }
}

const ArduinoUno = createArduinoUnoClass(Component);

const COMPONENT_REGISTRY = {
  // Power & Switches
  battery: Battery,
  psu: DCPowerSupply,
  switch: Switch,
  pushbutton: PushButton,
  spdt: SPDTSwitch,
  'hv-generator': HVGenerator,
  // Passives
  resistor: Resistor,
  'resistor-22': Resistor,
  'resistor-100': Resistor,
  'resistor-220': Resistor,
  'resistor-330': Resistor,
  'resistor-1k': Resistor,
  'resistor-10k': Resistor,
  'resistor-47k': Resistor,
  'resistor-100k': Resistor,
  potentiometer: Potentiometer,
  capacitor: Capacitor,
  'cap-10uf': Capacitor,
  'cap-47uf': Capacitor,
  'cap-100uf': Capacitor,
  'cap-1000uf': Capacitor,
  'ceramic-cap': CeramicCapacitor,
  'cer-10nf': CeramicCapacitor,
  'cer-100nf': CeramicCapacitor,
  'cer-1uf': CeramicCapacitor,
  inductor: Inductor,
  // Diodes & LEDs
  led: LED,
  'led-red': LED,
  'led-blue': LED,
  'led-green': LED,
  'led-yellow': LED,
  'led-white': LED,
  'led-orange': LED,
  'rgb-led': RGBLED,
  diode: Diode,
  zener: ZenerDiode,
  // Transistors & MOSFETs
  npn: NPNTransistor,
  '2n2222': NPN2N2222,
  pnp: PNPTransistor,
  mosfet: NChannelMOSFET,
  pmosfet: PChannelMOSFET,
  // ICs & Timers
  ne555: NE555Timer,
  lm358: LM358OpAmp,
  '74hc00': Logic74HC00,
  cd4511: CD4511Decoder,
  '74ls83': AdderSubtractor74LS83,
  'calc-mcu': PocketCalculatorController,
  'arduino-uno': ArduinoUno,
  cd4017: CD4017Counter,
  // Sensors, Outputs & Thermal
  dcmotor: DCMotor,
  buzzer: ActiveBuzzer,
  ldr: LDRSensor,
  thermistor: NTCThermistor,
  '7seg': SevenSegmentDisplay,
  relay: Relay,
  voltmeter: Voltmeter,
  ammeter: Ammeter,
  heatsink: Heatsink,
};

const RESISTOR_PRESETS = {
  'resistor-22': 22,
  'resistor-100': 100,
  'resistor-220': 220,
  'resistor-330': 330,
  'resistor-1k': 1000,
  'resistor-10k': 10000,
  'resistor-47k': 47000,
  'resistor-100k': 100000,
};

const CAP_PRESETS = {
  'cap-10uf': 10,
  'cap-47uf': 47,
  'cap-100uf': 100,
  'cap-1000uf': 1000,
};

const CERAMIC_PRESETS = {
  'cer-10nf': 0.01,
  'cer-100nf': 0.1,
  'cer-1uf': 1.0,
};

function createComponent(type, x, y) {
  if (Object.prototype.hasOwnProperty.call(RESISTOR_PRESETS, type)) {
    return new Resistor(x, y, RESISTOR_PRESETS[type]);
  }
  if (Object.prototype.hasOwnProperty.call(CAP_PRESETS, type)) {
    return new Capacitor(x, y, CAP_PRESETS[type]);
  }
  if (Object.prototype.hasOwnProperty.call(CERAMIC_PRESETS, type)) {
    return new CeramicCapacitor(x, y, CERAMIC_PRESETS[type]);
  }
  const Cls = COMPONENT_REGISTRY[type];
  if (!Cls) return null;
  const component = new Cls(x, y);
  if (type.startsWith('led-')) {
    component.color = type.slice(4);
  }
  return component;
}

export {
  Component, Battery, DCPowerSupply, Switch, PushButton, SPDTSwitch, HVGenerator,
  Resistor, Potentiometer, Capacitor, CeramicCapacitor, Inductor,
  LED, RGBLED, Diode, ZenerDiode,
  NPNTransistor, NPN2N2222, PNPTransistor, NChannelMOSFET, PChannelMOSFET,
  NE555Timer, LM358OpAmp, Logic74HC00, CD4511Decoder, AdderSubtractor74LS83,
  PocketCalculatorController, CD4017Counter,
  DCMotor, ActiveBuzzer, LDRSensor, NTCThermistor, SevenSegmentDisplay, Relay,
  Voltmeter, Ammeter, Heatsink, ArduinoUno,
  LED_STYLES, COMPONENT_REGISTRY, createComponent, diodeOperatingPoint, mosfetOperatingPoint
};