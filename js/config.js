/* CircuitLab shared configuration and Canvas helpers. */
const GRID_SIZE = 20;
const MAJOR_EVERY = 5;
const STUB = 20;                    // straight lead-out length of every wire
const TERMINAL_HIT_RADIUS = 12;
const WIRE_HIT_TOLERANCE = 8;
const HANDLE_HIT_RADIUS = 10;
const DOT_SPACING = 24;
const GMIN = 1e-12;                 // minimum shunt conductance to ground (S)
const CURRENT_EPS = 1e-4;           // below this (0.1 mA) a wire counts as idle
const NEWTON_MAX_STEP = 0.25;
const NEWTON_MAX_ITERATIONS = 60;
const FONT = '"Inter","Segoe UI",system-ui,-apple-system,sans-serif';
const LED_GLOW_COMPOSITE = 'screen';

const MIN_ZOOM = 0.08;
const MAX_ZOOM = 3.0;

// Digital IC model parameters. Logic inputs are evaluated relative to the IC supply.
const CMOS_LOGIC_THRESHOLD_RATIO = 0.5;
const TTL_LOGIC_THRESHOLD = 2.0;
const LOGIC_OUTPUT_RESISTANCE = 25;
const CALCULATOR_KEY_THRESHOLD = 2.5;
const CALCULATOR_MIN_SUPPLY = 4.0;
const SEVEN_SEGMENT_DIGITS = Object.freeze([
  'abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg',
  'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'
]);

const COLORS = {
  bg: '#F8FAFC',
  gridMinor: 'rgba(148, 163, 184, 0.20)',
  gridMajor: 'rgba(100, 116, 139, 0.30)',
  selection: '#2563eb',
  text: '#0f172a',
  textDim: '#64748b',
};

const WIRE_COLORS = [
  { value: '#e11d48', label: 'Red' },
  { value: '#2563eb', label: 'Blue' },
  { value: '#16a34a', label: 'Green' },
  { value: '#f59e0b', label: 'Orange' },
  { value: '#7c3aed', label: 'Purple' },
  { value: '#0d9488', label: 'Teal' },
  { value: '#db2777', label: 'Pink' },
  { value: '#475569', label: 'Gray' },
];
let wireColorCursor = 0;
const nextWireColor = () => WIRE_COLORS[wireColorCursor++ % WIRE_COLORS.length].value;

/* ------------------------------ Helpers --------------------------------- */
const snap = (v, step = GRID_SIZE) => Math.round(v / step) * step;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function closestOnSegment(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - a.x) * dx + (py - a.y) * dy) / l2;
  t = clamp(t, 0, 1);
  const x = a.x + t * dx, y = a.y + t * dy;
  return { x, y, t, dist: Math.hypot(px - x, py - y) };
}

/** Mix a #rrggbb colour with white (amt > 0) or black (amt < 0). */
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const target = amt < 0 ? 0 : 255, p = Math.abs(amt);
  r = Math.round((target - r) * p + r);
  g = Math.round((target - g) * p + g);
  b = Math.round((target - b) * p + b);
  return `rgb(${r},${g},${b})`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function strokeLine(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawText(ctx, text, x, y, color, size = 11, weight = 600, align = 'center') {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function metalGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, '#f8fafc');
  g.addColorStop(0.35, '#cbd5e1');
  g.addColorStop(0.65, '#94a3b8');
  g.addColorStop(1, '#e2e8f0');
  return g;
}

/** Thin metallic component lead. */
function drawLead(ctx, x1, y1, x2, y2) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 4.4;
  strokeLine(ctx, x1, y1, x2, y2);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2.6;
  strokeLine(ctx, x1, y1, x2, y2);
}

function hexagonPath(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** Polyline with rounded corners. */
function tracePath(ctx, pts, radius = 9) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], prev = pts[i - 1], next = pts[i + 1];
    const r = Math.min(radius,
      Math.hypot(p.x - prev.x, p.y - prev.y) / 2,
      Math.hypot(next.x - p.x, next.y - p.y) / 2);
    ctx.arcTo(p.x, p.y, next.x, next.y, r);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

function formatOhms(r) {
  if (r >= 1e6) return `${+(r / 1e6).toFixed(2)} MΩ`;
  if (r >= 1e3) return `${+(r / 1e3).toFixed(2)} kΩ`;
  return `${+r.toFixed(2)} Ω`;
}
function formatAmps(i) {
  const a = Math.abs(i);
  if (a >= 1) return `${a.toFixed(2)} A`;
  if (a >= CURRENT_EPS) return `${(a * 1000).toFixed(1)} mA`;
  return '0 mA';
}
const formatVolts = v => `${v.toFixed(2)} V`;
const formatSignedVolts = v => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} V`;
const formatSignedAmps = i => {
  const sign = i < 0 ? '−' : '+';
  const a = Math.abs(i);
  if (a >= 1) return `${sign}${a.toFixed(2)} A`;
  if (a >= CURRENT_EPS) return `${sign}${(a * 1000).toFixed(1)} mA`;
  return '0.0 mA';
};

function formatFarads(uF) {
  if (uF >= 1) return `${+uF.toFixed(2)} µF`;
  const nF = uF * 1000;
  if (nF >= 1) return `${+nF.toFixed(1)} nF`;
  return `${+(nF * 1000).toFixed(0)} pF`;
}

function formatHenries(mH) {
  if (mH >= 1000) return `${+(mH / 1000).toFixed(2)} H`;
  if (mH >= 1) return `${+mH.toFixed(1)} mH`;
  return `${+(mH * 1000).toFixed(0)} µH`;
}

/** Resistor colour code: 2 digits + multiplier + gold tolerance. */
const BAND_COLORS = ['#111827', '#7c3f1d', '#dc2626', '#f97316', '#facc15',
                     '#16a34a', '#2563eb', '#7c3aed', '#6b7280', '#f8fafc'];
function resistorBands(value) {
  let e = Math.floor(Math.log10(Math.max(1, value))) - 1;
  let digits = Math.round(value / Math.pow(10, e));
  if (digits >= 100) { digits = Math.round(digits / 10); e += 1; }
  const d1 = clamp(Math.floor(digits / 10), 0, 9);
  const d2 = clamp(digits % 10, 0, 9);
  let mult;
  if (e >= 0 && e <= 9) mult = BAND_COLORS[e];
  else mult = e === -1 ? '#d4a73a' : '#c0c0c0';
  return [BAND_COLORS[d1], BAND_COLORS[d2], mult, '#d4a73a'];
}

export {
  GRID_SIZE, MAJOR_EVERY, STUB, TERMINAL_HIT_RADIUS, WIRE_HIT_TOLERANCE,
  HANDLE_HIT_RADIUS, DOT_SPACING, GMIN, CURRENT_EPS, NEWTON_MAX_STEP,
  NEWTON_MAX_ITERATIONS, FONT, MIN_ZOOM, MAX_ZOOM,
  CMOS_LOGIC_THRESHOLD_RATIO, TTL_LOGIC_THRESHOLD, LOGIC_OUTPUT_RESISTANCE,
  CALCULATOR_KEY_THRESHOLD, CALCULATOR_MIN_SUPPLY,
  SEVEN_SEGMENT_DIGITS,
  COLORS, WIRE_COLORS, nextWireColor, LED_GLOW_COMPOSITE,
  snap, clamp, closestOnSegment, shade, roundRect, strokeLine, drawText,
  metalGradient, drawLead, hexagonPath, tracePath,
  formatOhms, formatAmps, formatVolts, formatSignedVolts, formatSignedAmps,
  formatFarads, formatHenries, BAND_COLORS, resistorBands
};