/* CircuitLab wire model, routing, hit-testing and current animation. */
import {
  STUB, WIRE_HIT_TOLERANCE, HANDLE_HIT_RADIUS, DOT_SPACING, CURRENT_EPS,
  WIRE_COLORS, COLORS, snap, nextWireColor, closestOnSegment, shade, tracePath,
  roundRect, metalGradient, formatAmps
} from './config.js';

let nextWireId = 1;

class Wire {
  constructor(fromComp, fromTerm, toComp, toTerm, waypoints = [], color = nextWireColor()) {
    this.id = nextWireId++;
    this.fromComp = fromComp;
    this.fromTerm = fromTerm;
    this.toComp = toComp;
    this.toTerm = toTerm;
    this.waypoints = waypoints.map(p => ({ x: p.x, y: p.y }));
    this.color = color;
    this.current = 0;
    this.active = false;
    this.phase = 0;
  }

  get displayName() { return 'Wire'; }
  get fromKey() { return this.fromComp.terminalKey(this.fromTerm); }
  get toKey() { return this.toComp.terminalKey(this.toTerm); }

  connectsTo(comp, term) {
    return (this.fromComp === comp && this.fromTerm === term) ||
           (this.toComp === comp && this.toTerm === term);
  }

  getProperties() {
    return [{ key: 'color', label: 'Colour', type: 'select',
      options: WIRE_COLORS.map(c => ({ value: c.value, label: c.label })) }];
  }
  getReadout() {
    return this.active ? `Carrying ${formatAmps(this.current)}` : 'No current';
  }

  static buildPath(a, dirA, wps, b, dirB) {
    const pts = [];
    const push = (x, y, wp = -1) => {
      const l = pts[pts.length - 1];
      if (l && Math.abs(l.x - x) < 0.5 && Math.abs(l.y - y) < 0.5) {
        if (wp >= 0) l.wp = wp;
        return;
      }
      pts.push({ x, y, wp });
    };

    push(a.x, a.y);
    const a1 = { x: a.x + dirA.x * STUB, y: a.y + dirA.y * STUB };
    push(a1.x, a1.y);
    wps.forEach((w, i) => push(w.x, w.y, i));
    const b1 = dirB ? { x: b.x + dirB.x * STUB, y: b.y + dirB.y * STUB } : { x: b.x, y: b.y };

    if (wps.length === 0) {
      const vertA = dirA.x === 0;
      if (!dirB) {
        if (vertA) push(a1.x, b1.y); else push(b1.x, a1.y);
      } else {
        const vertB = dirB.x === 0;
        if (vertA && vertB) {
          const my = snap((a1.y + b1.y) / 2);
          push(a1.x, my); push(b1.x, my);
        } else if (!vertA && !vertB) {
          const mx = snap((a1.x + b1.x) / 2);
          push(mx, a1.y); push(mx, b1.y);
        } else if (vertA) push(a1.x, b1.y);
        else push(b1.x, a1.y);
      }
    }
    if (dirB) push(b1.x, b1.y);
    push(b.x, b.y);
    return pts;
  }

  computePath() {
    return Wire.buildPath(
      this.fromComp.terminalPos(this.fromTerm), this.fromComp.terminalDir(this.fromTerm),
      this.waypoints,
      this.toComp.terminalPos(this.toTerm), this.toComp.terminalDir(this.toTerm));
  }

  hitTest(px, py, tol = WIRE_HIT_TOLERANCE) {
    const pts = this.computePath();
    for (let i = 0; i < pts.length - 1; i++) {
      if (closestOnSegment(px, py, pts[i], pts[i + 1]).dist <= tol) return true;
    }
    return false;
  }

  waypointAt(px, py) {
    for (let i = this.waypoints.length - 1; i >= 0; i--) {
      const w = this.waypoints[i];
      if (Math.hypot(px - w.x, py - w.y) <= HANDLE_HIT_RADIUS) return i;
    }
    return -1;
  }

  insertWaypoint(px, py, tol = WIRE_HIT_TOLERANCE + 4) {
    let pts = this.computePath();
    if (this.waypoints.length === 0 && pts.length > 4) {
      this.waypoints = pts.slice(2, pts.length - 2).map(p => ({ x: p.x, y: p.y }));
      pts = this.computePath();
    }
    let best = null, bestSeg = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const c = closestOnSegment(px, py, pts[i], pts[i + 1]);
      if (!best || c.dist < best.dist) { best = c; bestSeg = i; }
    }
    if (!best || best.dist > tol) return false;
    let idx = 0;
    for (let k = 0; k <= bestSeg; k++) if (pts[k].wp >= 0) idx = pts[k].wp + 1;
    this.waypoints.splice(idx, 0, { x: snap(best.x), y: snap(best.y) });
    return true;
  }

  update(dt) {
    const mag = Math.abs(this.current);
    this.active = mag >= CURRENT_EPS;
    if (!this.active) return;
    const speed = Math.min(160, 40 + 1200 * mag);
    this.phase += Math.sign(this.current) * speed * dt;
    this.phase = ((this.phase % DOT_SPACING) + DOT_SPACING) % DOT_SPACING;
  }

  draw(ctx, { selected = false } = {}) {
    const pts = this.computePath();
    const n = pts.length;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);

    if (selected) {
      tracePath(ctx, pts); ctx.lineWidth = 15;
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.22)'; ctx.stroke();
    }
    if (this.active) {
      tracePath(ctx, pts); ctx.lineWidth = 13;
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.26)'; ctx.stroke();
    }

    ctx.save();
    ctx.translate(0, 3);
    tracePath(ctx, pts); ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)'; ctx.stroke();
    ctx.restore();

    tracePath(ctx, pts); ctx.lineWidth = 7;
    ctx.strokeStyle = shade(this.color, -0.35); ctx.stroke();
    tracePath(ctx, pts); ctx.lineWidth = 4.6;
    ctx.strokeStyle = this.color; ctx.stroke();
    ctx.save();
    ctx.translate(-0.8, -0.8);
    tracePath(ctx, pts); ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)'; ctx.stroke();
    ctx.restore();

    if (this.active) this.drawCurrent(ctx, pts);

    this.drawFerrule(ctx, pts[1], pts[0]);
    this.drawFerrule(ctx, pts[n - 2], pts[n - 1]);

    if (selected) {
      for (const w of this.waypoints) {
        ctx.beginPath();
        ctx.arc(w.x, w.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = COLORS.selection;
        ctx.stroke();
      }
    }
  }

  drawFerrule(ctx, from, end) {
    const ang = Math.atan2(end.y - from.y, end.x - from.x);
    ctx.save();
    ctx.translate(end.x, end.y);
    ctx.rotate(ang);
    roundRect(ctx, -13, -4.4, 13, 8.8, 2.5);
    ctx.fillStyle = metalGradient(ctx, 0, -4.4, 0, 4.4);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();
    ctx.restore();
  }

  drawCurrent(ctx, pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    const total = cum[cum.length - 1];
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.shadowColor = 'rgba(251, 191, 36, 0.9)';
    ctx.shadowBlur = 6;
    for (let s = this.phase; s < total; s += DOT_SPACING) {
      let i = 1;
      while (i < cum.length - 1 && cum[i] < s) i++;
      const seg = cum[i] - cum[i - 1] || 1;
      const t = (s - cum[i - 1]) / seg;
      const x = pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t;
      const y = pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t;
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }
}

export { Wire };