/* Infinite Zoom & Pan Canvas Workbench, Interaction Controller & Main Loop. */
import {
  GRID_SIZE, MAJOR_EVERY, FONT, COLORS, MIN_ZOOM, MAX_ZOOM,
  snap, clamp, drawText, TERMINAL_HIT_RADIUS, WIRE_HIT_TOLERANCE, HANDLE_HIT_RADIUS, roundRect, tracePath, nextWireColor, LED_GLOW_COMPOSITE
} from './config.js';
import {
  COMPONENT_REGISTRY, createComponent, Switch, PushButton, Potentiometer,
  Component, LED, RGBLED
} from './components.js';
import { Wire } from './wire.js';
import { fx } from './fx.js';
import { Simulator } from './physics.js';
import { initUI } from './ui.js';

class Workbench {
  constructor(canvas, simulator, {
    onSelectionChange = () => {},
    onStatusChange = () => {},
    onViewChange = () => {},
  } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.glowCanvas = document.createElement('canvas');
    this.glowCtx = this.glowCanvas.getContext('2d');
    this.sim = simulator;
    this.onSelectionChange = onSelectionChange;
    this.onStatusChange = onStatusChange;
    this.onViewChange = onViewChange;

    this.width = 0;
    this.height = 0;
    this.dpr = 1;

    // Infinite Canvas Camera Transform
    this.zoom = 1.0;
    this.panX = 0;
    this.panY = 0;

    this.selection = null;
    this.drag = null;
    this.panDrag = null;
    this.wpDrag = null;
    this.knobDrag = null;
    this.pressedButton = null;
    this.spacePressed = false;
    this.draft = null;
    this.hover = null;
    this.pointer = { x: 0, y: 0 };       // world coordinates
    this.screenPointer = { x: 0, y: 0 }; // screen CSS coordinates
    this.lastTs = 0;
    this.lastStatus = '';

    // Touch state
    this.touches = new Map();   // pointerId -> screen point
    this.pinch = null;
    this.gestureLock = false;   // true until every finger lifts after a pinch
    this.pointerType = 'mouse';
    this.bendTap = null;
    this.longPress = null;
    this.draftBar = document.getElementById('draft-bar');
    document.getElementById('btn-draft-undo')?.addEventListener('click', () => this.undoDraft());
    document.getElementById('btn-draft-cancel')?.addEventListener('click', () => { this.draft = null; this.hover = null; });

    this.bindEvents();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    requestAnimationFrame(ts => this.loop(ts));
  }

  resize() {
    const parent = this.canvas.parentElement;
    const oldW = this.width, oldH = this.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = parent.clientWidth;
    this.height = parent.clientHeight;
    // Keep the same spot centred when rotating the phone or opening a panel.
    if (oldW && oldH) {
      this.panX += (this.width - oldW) / 2;
      this.panY += (this.height - oldH) / 2;
    }
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.glowCanvas.width = this.canvas.width;
    this.glowCanvas.height = this.canvas.height;
  }

  /* ---------- Camera Coordinate Conversions ---------- */
  screenToWorld(sx, sy) {
    return {
      x: (sx - this.panX) / this.zoom,
      y: (sy - this.panY) / this.zoom,
    };
  }

  getScreenPoint(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  getWorldPoint(e) {
    const sp = this.getScreenPoint(e);
    return this.screenToWorld(sp.x, sp.y);
  }

  zoomAt(screenX, screenY, factor) {
    const nextZoom = clamp(this.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    if (nextZoom === this.zoom) return;
    const worldBefore = this.screenToWorld(screenX, screenY);
    this.zoom = nextZoom;
    this.panX = screenX - worldBefore.x * this.zoom;
    this.panY = screenY - worldBefore.y * this.zoom;
    this.onViewChange(this.zoom);
  }

  zoomBy(factor) {
    this.zoomAt(this.width / 2, this.height / 2, factor);
  }

  resetView() {
    this.zoom = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.onViewChange(this.zoom);
  }

  /** Zoom and pan so the whole circuit is visible. */
  fitView() {
    if (!this.sim.components.length) { this.resetView(); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x, y) => {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    };
    for (const c of this.sim.components) {
      const b = c.bounds;
      for (const [x, y] of [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]]) {
        const r = c.rotateVector(x, y);
        grow(c.x + r.x, c.y + r.y);
      }
      c.terminals.forEach((_, i) => { const p = c.terminalPos(i); grow(p.x, p.y); });
    }
    for (const w of this.sim.wires) for (const p of w.computePath()) grow(p.x, p.y);

    const compact = this.width < 700 || this.height < 420;
    const pad = compact ? 16 : 48;
    const right = compact ? 56 : 0;   // room for the zoom buttons
    const availW = Math.max(80, this.width - pad * 2 - right);
    // On phones the inspector card floats over the bottom of the canvas.
    const card = document.getElementById('inspector');
    const bottom = card && getComputedStyle(card).position === 'fixed' ? card.offsetHeight : 0;
    const availH = Math.max(80, this.height - pad * 2 - bottom);
    this.zoom = clamp(Math.min(availW / (x1 - x0 || 1), availH / (y1 - y0 || 1)), MIN_ZOOM, 1);
    this.panX = (this.width - right) / 2 - (x0 + x1) / 2 * this.zoom;
    this.panY = (this.height - bottom) / 2 - (y0 + y1) / 2 * this.zoom;
    this.onViewChange(this.zoom);
  }

  undoDraft() {
    if (!this.draft) return;
    if (this.draft.points.length) this.draft.points.pop();
    else { this.draft = null; this.hover = null; }
  }

  /* ---------- Public Actions ---------- */
  addComponent(type, worldX, worldY) {
    const comp = createComponent(type, 0, 0);
    if (!comp) return null;
    const b = comp.bounds;
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    comp.x = snap(worldX - cx);
    comp.y = snap(worldY - cy);
    this.sim.addComponent(comp);
    this.select(comp);
    return comp;
  }

  select(item) {
    this.selection = item;
    this.onSelectionChange(item);
  }

  deleteSelected() {
    const s = this.selection;
    if (!s) return;
    if (s instanceof Wire) this.sim.removeWire(s);
    else this.sim.removeComponent(s);
    this.select(null);
  }

  rotateSelected() {
    if (!(this.selection instanceof Component)) return;
    this.selection.rotate90();
    this.onSelectionChange(this.selection);
  }

  clearAll() {
    this.sim.clear();
    fx.clear();
    this.drag = null; this.panDrag = null; this.wpDrag = null;
    this.knobDrag = null; this.draft = null; this.hover = null;
    this.select(null);
  }

  /* ---------- Hit Testing (World Coordinates) ---------- */
  /** World-space hit radius that stays at least `screenPx` wide on screen. */
  hitRadius(base, screenPx) {
    return this.pointerType === 'touch' ? Math.max(base, screenPx / this.zoom) : base;
  }
  findTerminal(p) {
    const comps = this.sim.components;
    let best = null, bestDist = this.hitRadius(TERMINAL_HIT_RADIUS, 18);
    for (let i = comps.length - 1; i >= 0; i--) {
      comps[i].terminals.forEach((_, index) => {
        const t = comps[i].terminalPos(index);
        const d = Math.hypot(p.x - t.x, p.y - t.y);
        if (d <= bestDist) { best = { comp: comps[i], index }; bestDist = d; }
      });
    }
    // The enlarged finger radius must not steal touches from a component body.
    if (best && bestDist > TERMINAL_HIT_RADIUS && !this.draft && this.findComponent(p)) return null;
    return best;
  }
  findWaypoint(wire, p) {
    const r = this.hitRadius(HANDLE_HIT_RADIUS, 20);
    return wire.waypoints.findIndex(w => Math.hypot(p.x - w.x, p.y - w.y) <= r);
  }
  findComponent(p) {
    const comps = this.sim.components;
    for (let i = comps.length - 1; i >= 0; i--) if (comps[i].containsPoint(p.x, p.y)) return comps[i];
    return null;
  }
  findWire(p) {
    const wires = this.sim.wires;
    for (let i = wires.length - 1; i >= 0; i--) if (wires[i].hitTest(p.x, p.y, this.hitRadius(WIRE_HIT_TOLERANCE, 16))) return wires[i];
    return null;
  }

  /* ---------- Events ---------- */
  bindEvents() {
    const c = this.canvas;
    c.addEventListener('pointerdown', e => this.onPointerDown(e));
    c.addEventListener('pointermove', e => this.onPointerMove(e));
    c.addEventListener('pointerup', e => this.onPointerUp(e));
    c.addEventListener('pointercancel', e => {
      this.touches.delete(e.pointerId);
      if (!this.touches.size) { this.pinch = null; this.gestureLock = false; }
      this.cancelGesture();
    });

    c.addEventListener('dblclick', e => {
      if (this.draft || this.pointerType === 'touch') return;   // touch uses long-press
      const p = this.getWorldPoint(e);
      const wire = this.findWire(p);
      if (wire) { wire.insertWaypoint(p.x, p.y); this.select(wire); }
    });

    c.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (this.pointerType === 'touch') return;
      const p = this.getWorldPoint(e);
      if (this.draft) { this.undoDraft(); return; }
      if (this.selection instanceof Wire) {
        const i = this.findWaypoint(this.selection, p);
        if (i >= 0) this.selection.waypoints.splice(i, 1);
      }
    });

    // Cursor-centered Mouse Wheel Zoom (or Potentiometer knob adjustment)
    c.addEventListener('wheel', e => {
      e.preventDefault();
      const sp = this.getScreenPoint(e);
      const wp = this.screenToWorld(sp.x, sp.y);
      const comp = this.findComponent(wp);
      if (comp instanceof Potentiometer && comp.knobAt(wp.x, wp.y)) {
        comp.adjustPosition(e.deltaY < 0 ? 2 : -2);
        if (this.selection === comp) this.onSelectionChange(comp);
        return;
      }
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.zoomAt(sp.x, sp.y, factor);
    }, { passive: false });

    // Drag & Drop from Store
    c.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    c.addEventListener('drop', e => {
      e.preventDefault();
      const type = e.dataTransfer.getData('text/plain');
      if (!COMPONENT_REGISTRY[type]) return;
      const wp = this.getWorldPoint(e);
      this.addComponent(type, wp.x, wp.y);
    });

    window.addEventListener('keydown', e => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;

      // Keyboard shortcuts press every tactile button assigned to this key.
      if (!e.repeat && e.key) {
        const pressedKey = e.key.toLowerCase();
        for (const component of this.sim.components) {
          if (component instanceof PushButton && component.key && component.key.toLowerCase() === pressedKey) {
            component.keyboardPressed = true;
            component.onPress();
          }
        }
      }

      if (e.code === 'Space') {
        this.spacePressed = true;
        this.canvas.style.cursor = 'grab';
      }
      if (e.key === 'Escape') { this.draft = null; this.drag = null; this.panDrag = null; this.wpDrag = null; this.knobDrag = null; }
      if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSelected(); e.preventDefault(); }
      if (e.key.toLowerCase() === 'r') { this.rotateSelected(); e.preventDefault(); }
    });

    window.addEventListener('keyup', e => {
      if (e.key) {
        const releasedKey = e.key.toLowerCase();
        for (const component of this.sim.components) {
          if (component instanceof PushButton && component.keyboardPressed && component.key.toLowerCase() === releasedKey) {
            component.onRelease();
          }
        }
      }
      if (e.code === 'Space') {
        this.spacePressed = false;
        if (!this.panDrag) this.canvas.style.cursor = 'default';
      }
    });

    window.addEventListener('blur', () => {
      for (const component of this.sim.components) {
        if (component instanceof PushButton && component.keyboardPressed) component.onRelease();
      }
      if (this.pressedButton) {
        this.pressedButton.onRelease();
        this.pressedButton = null;
      }
    });
  }

  clearLongPress() {
    clearTimeout(this.longPress?.timer);
    this.longPress = null;
  }

  cancelGesture() {
    this.clearLongPress();
    this.bendTap = null;
    this.drag = null; this.panDrag = null; this.wpDrag = null; this.knobDrag = null;
    this.hover = null;
    if (this.draft?.fromPress) this.draft = null;
    if (this.pressedButton) { this.pressedButton.onRelease(); this.pressedButton = null; }
  }

  pinchState() {
    const [a, b] = [...this.touches.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }

  /** Long-press on a wire adds a bend; on a bend handle removes it. */
  startLongPress(sp, p) {
    this.clearLongPress();
    this.longPress = {
      x: sp.x, y: sp.y,
      timer: setTimeout(() => {
        this.longPress = null;
        const sel = this.selection;
        if (!(sel instanceof Wire)) return;
        const i = this.findWaypoint(sel, p);
        if (i >= 0) sel.waypoints.splice(i, 1);
        else sel.insertWaypoint(p.x, p.y, this.hitRadius(WIRE_HIT_TOLERANCE + 4, 18));
        this.wpDrag = null;
        navigator.vibrate?.(15);
      }, 500),
    };
  }

  onPointerDown(e) {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointerType = e.pointerType || 'mouse';
    const sp = this.getScreenPoint(e);
    const p = this.screenToWorld(sp.x, sp.y);
    if (this.pointerType === 'touch') {
      if (e.isPrimary) { this.touches.clear(); this.gestureLock = false; this.pinch = null; }
      this.touches.set(e.pointerId, sp);
      if (this.touches.size === 2) {
        this.cancelGesture();
        this.pinch = this.pinchState();
        this.gestureLock = true;
      }
      if (this.gestureLock) return;
    }
    this.screenPointer = sp;
    this.pointer = p;

    // Middle mouse button OR Space + Left Click pans immediately anywhere
    if (e.button === 1 || (e.button === 0 && this.spacePressed)) {
      this.panDrag = { startScreenX: sp.x, startScreenY: sp.y, origPanX: this.panX, origPanY: this.panY, moved: true };
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    if (e.button !== undefined && e.button !== 0) return;

    // Wire drawing mode
    if (this.draft) {
      const t = this.findTerminal(p);
      if (t) {
        if (t.comp !== this.draft.comp) this.finishDraft(t);
        return;
      }
      // The bend is added on release, so a pinch never leaves a stray point.
      this.bendTap = { x: sp.x, y: sp.y, world: p };
      return;
    }

    // 1) Pin starts a wire
    const term = this.findTerminal(p);
    if (term) {
      if (this.pointerType === 'touch') this.select(null);   // make room for the draft bar
      this.draft = {
        comp: term.comp, term: term.index, points: [],
        color: nextWireColor(), fromPress: true,
      };
      return;
    }

    // 2) Waypoint handle on selected wire
    if (this.selection instanceof Wire) {
      const i = this.findWaypoint(this.selection, p);
      if (i >= 0) {
        this.wpDrag = { wire: this.selection, index: i };
        if (this.pointerType === 'touch') this.startLongPress(sp, p);
        return;
      }
    }

    // 3) Component hit
    const comp = this.findComponent(p);
    if (comp) {
      if (comp instanceof Potentiometer && comp.knobAt(p.x, p.y)) {
        this.select(comp);
        comp.setPositionFromPoint(p.x, p.y);
        this.knobDrag = comp;
        return;
      }
      if (comp instanceof PushButton) {
        comp.onPress();
        this.pressedButton = comp;
      }
      const list = this.sim.components;
      list.splice(list.indexOf(comp), 1);
      list.push(comp);
      this.select(comp);
      this.drag = { comp, dx: p.x - comp.x, dy: p.y - comp.y, startX: p.x, startY: p.y, moved: false };
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    // 4) Wire hit
    const wire = this.findWire(p);
    if (wire) {
      this.select(wire);
      if (this.pointerType === 'touch') this.startLongPress(sp, p);
      return;
    }

    // 5) Empty canvas space -> Click-and-Drag Panning
    this.panDrag = {
      startScreenX: sp.x,
      startScreenY: sp.y,
      origPanX: this.panX,
      origPanY: this.panY,
      moved: false,
    };
    this.canvas.style.cursor = 'grabbing';
  }

  onPointerMove(e) {
    const sp = this.getScreenPoint(e);
    if (this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, sp);
      if (this.pinch && this.touches.size >= 2) {
        const next = this.pinchState();
        this.zoomAt(this.pinch.x, this.pinch.y, next.dist / this.pinch.dist);
        this.panX += next.x - this.pinch.x;
        this.panY += next.y - this.pinch.y;
        this.pinch = next;
      }
      if (this.gestureLock) return;
    }
    if (this.longPress) {
      if (Math.hypot(sp.x - this.longPress.x, sp.y - this.longPress.y) < 10) return;
      this.clearLongPress();
    }
    const slop = this.pointerType === 'touch' ? 10 : 4;
    const p = this.screenToWorld(sp.x, sp.y);
    this.screenPointer = sp;
    this.pointer = p;

    if (this.panDrag) {
      const dx = sp.x - this.panDrag.startScreenX;
      const dy = sp.y - this.panDrag.startScreenY;
      if (!this.panDrag.moved && Math.hypot(dx, dy) > slop) this.panDrag.moved = true;
      this.panX = this.panDrag.origPanX + dx;
      this.panY = this.panDrag.origPanY + dy;
      return;
    }

    if (this.knobDrag) {
      this.knobDrag.setPositionFromPoint(p.x, p.y);
      return;
    }

    if (this.wpDrag) {
      this.wpDrag.wire.waypoints[this.wpDrag.index] = { x: snap(p.x), y: snap(p.y) };
      return;
    }

    if (this.drag) {
      const d = this.drag;
      if (!d.moved && Math.hypot(p.x - d.startX, p.y - d.startY) > slop / this.zoom) {
        d.moved = true;
        if (this.pressedButton) { this.pressedButton.onRelease(); this.pressedButton = null; }
      }
      if (d.moved) {
        d.comp.x = snap(p.x - d.dx);
        d.comp.y = snap(p.y - d.dy);
      }
      return;
    }

    this.hover = this.findTerminal(p);
    if (this.spacePressed) { this.canvas.style.cursor = 'grab'; return; }
    if (this.draft || this.hover) { this.canvas.style.cursor = 'crosshair'; return; }
    if (this.selection instanceof Wire && this.findWaypoint(this.selection, p) >= 0) {
      this.canvas.style.cursor = 'move'; return;
    }
    const comp = this.findComponent(p);
    this.canvas.style.cursor = comp
      ? ((comp instanceof Switch || comp instanceof PushButton) ? 'pointer' : 'grab')
      : (this.findWire(p) ? 'pointer' : 'default');
  }

  onPointerUp(e) {
    const p = this.getWorldPoint(e);
    this.clearLongPress();
    if (this.touches.delete(e.pointerId) && this.gestureLock) {
      this.pinch = null;
      if (!this.touches.size) this.gestureLock = false;
      return;
    }
    if (this.bendTap) {
      const sp = this.getScreenPoint(e);
      if (this.draft && Math.hypot(sp.x - this.bendTap.x, sp.y - this.bendTap.y) <= 12) {
        const at = { x: snap(this.bendTap.world.x), y: snap(this.bendTap.world.y) };
        const last = this.draft.points[this.draft.points.length - 1];
        if (!last || last.x !== at.x || last.y !== at.y) this.draft.points.push(at);
      }
      this.bendTap = null;
    }

    if (this.pressedButton) {
      this.pressedButton.onRelease();
      this.pressedButton = null;
    }

    if (this.panDrag) {
      if (!this.panDrag.moved) this.select(null);
      this.panDrag = null;
      this.canvas.style.cursor = this.spacePressed ? 'grab' : 'default';
    }

    if (this.knobDrag) {
      this.knobDrag = null;
      if (this.selection) this.onSelectionChange(this.selection);
    }

    if (this.draft && this.draft.fromPress) {
      const t = this.findTerminal(p);
      if (t && t.comp !== this.draft.comp) this.finishDraft(t);
      else if (this.draft) this.draft.fromPress = false;
    }

    if (this.wpDrag) this.wpDrag = null;

    if (this.drag) {
      const d = this.drag;
      if (!d.moved) {
        d.comp.onClick(p.x, p.y);
        this.onSelectionChange(d.comp);
      }
      this.drag = null;
      this.canvas.style.cursor = 'grab';
    }
    if (this.pointerType === 'touch') this.hover = null;
  }

  finishDraft(target) {
    const d = this.draft;
    if (!d || target.comp === d.comp) return false;
    if (!this.sim.hasWire(d.comp, d.term, target.comp, target.index)) {
      const wire = new Wire(d.comp, d.term, target.comp, target.index, d.points, d.color);
      this.sim.addWire(wire);
      this.select(wire);
    }
    this.draft = null;
    this.hover = null;
    return true;
  }

  /* ---------- Main Loop ---------- */
  loop(ts) {
    const dt = this.lastTs ? clamp((ts - this.lastTs) / 1000, 0, 0.05) : 0.016;
    this.lastTs = ts;
    const time = ts / 1000;

    this.sim.step(dt);
    for (const c of this.sim.components) c.update(dt, time);
    for (const w of this.sim.wires) w.update(dt);
    fx.update(dt);
    fx.sound.hiss(this.sim.components.reduce((m, c) => Math.max(m, c.ventLevel || 0), 0));
    this.render(time);
    if (this.draftBar && this.draftBar.hidden === !!this.draft) this.draftBar.hidden = !this.draft;

    const st = this.sim.status;
    const sig = st.state + st.text;
    if (sig !== this.lastStatus) {
      this.lastStatus = sig;
      this.onStatusChange(st);
    }
    requestAnimationFrame(t => this.loop(t));
  }

  /* ---------- Infinite Canvas Rendering ---------- */
  render(time) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // Apply camera pan & zoom for infinite grid, glows, components, and wires
    ctx.save();
    ctx.translate(this.panX + fx.shakeX, this.panY + fx.shakeY);
    ctx.scale(this.zoom, this.zoom);

    this.drawInfiniteGrid(ctx);

    // Optical additive LED glow pass in world space
    const glow = this.glowCtx;
    glow.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    glow.clearRect(0, 0, this.width, this.height);
    glow.save();
    glow.translate(this.panX, this.panY);
    glow.scale(this.zoom, this.zoom);
    glow.globalCompositeOperation = LED_GLOW_COMPOSITE;
    for (const led of this.sim.components) {
      if (!(led instanceof LED || led instanceof RGBLED)) continue;
      if (led.burnt) continue;
      glow.save();
      glow.translate(led.x, led.y);
      glow.rotate(led.rotation * Math.PI / 180);
      led.drawOpticalGlow(glow);
      glow.restore();
    }
    glow.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.glowCanvas, 0, 0);
    ctx.restore();

    for (const c of this.sim.components) c.draw(ctx, { selected: c === this.selection, time });
    for (const w of this.sim.wires) w.draw(ctx, { selected: w === this.selection, time });

    fx.draw(ctx);
    this.drawHover(ctx);
    this.drawDraftWorld(ctx);
    ctx.restore();

    if (fx.flash > 0) {
      ctx.fillStyle = `rgba(255, 244, 214, ${fx.flash})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // Screen-space HUD overlays
    this.drawBanners(ctx);

    if (this.sim.components.length === 0) this.drawEmptyState(ctx);
  }

  drawInfiniteGrid(ctx) {
    const topLeft = this.screenToWorld(0, 0);
    const botRight = this.screenToWorld(this.width, this.height);

    const startX = Math.floor(topLeft.x / GRID_SIZE) * GRID_SIZE;
    const endX = Math.ceil(botRight.x / GRID_SIZE) * GRID_SIZE;
    const startY = Math.floor(topLeft.y / GRID_SIZE) * GRID_SIZE;
    const endY = Math.ceil(botRight.y / GRID_SIZE) * GRID_SIZE;

    const majorStep = GRID_SIZE * MAJOR_EVERY;
    ctx.lineWidth = 1 / this.zoom;

    // Minor lines (skip when zoomed far out so grid stays crisp)
    if (this.zoom >= 0.45) {
      ctx.beginPath();
      for (let x = startX; x <= endX; x += GRID_SIZE) {
        if (Math.round(x) % majorStep === 0) continue;
        ctx.moveTo(x, startY); ctx.lineTo(x, endY);
      }
      for (let y = startY; y <= endY; y += GRID_SIZE) {
        if (Math.round(y) % majorStep === 0) continue;
        ctx.moveTo(startX, y); ctx.lineTo(endX, y);
      }
      ctx.strokeStyle = COLORS.gridMinor;
      ctx.stroke();
    }

    // Major lines
    const majStartX = Math.floor(topLeft.x / majorStep) * majorStep;
    const majStartY = Math.floor(topLeft.y / majorStep) * majorStep;
    ctx.beginPath();
    for (let x = majStartX; x <= endX; x += majorStep) {
      ctx.moveTo(x, startY); ctx.lineTo(x, endY);
    }
    for (let y = majStartY; y <= endY; y += majorStep) {
      ctx.moveTo(startX, y); ctx.lineTo(endX, y);
    }
    ctx.strokeStyle = COLORS.gridMajor;
    ctx.stroke();
  }

  drawHover(ctx) {
    if (!this.hover) return;
    const p = this.hover.comp.terminalPos(this.hover.index);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = COLORS.selection;
    ctx.stroke();

    const label = this.hover.comp.terminals[this.hover.index].label;
    if (label) {
      drawText(ctx, label, p.x, p.y - 20, '#1e293b', 11, 700);
    }
  }

  drawDraftWorld(ctx) {
    const d = this.draft;
    if (!d) return;
    const a = d.comp.terminalPos(d.term);
    const dirA = d.comp.terminalDir(d.term);
    let b, dirB = null;
    if (this.hover && this.hover.comp !== d.comp) {
      b = this.hover.comp.terminalPos(this.hover.index);
      dirB = this.hover.comp.terminalDir(this.hover.index);
    } else {
      b = { x: snap(this.pointer.x), y: snap(this.pointer.y) };
    }
    const pts = Wire.buildPath(a, dirA, d.points, b, dirB);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    tracePath(ctx, pts);
    ctx.setLineDash([9, 7]);
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = d.color;
    ctx.globalAlpha = 0.85;
    ctx.stroke();
    ctx.restore();

    for (const w of d.points) {
      ctx.beginPath();
      ctx.arc(w.x, w.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = d.color;
      ctx.stroke();
    }
  }

  wrapText(ctx, text, maxWidth, font) {
    ctx.font = font;
    const lines = [''];
    for (const word of text.split(' ')) {
      const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
      if (ctx.measureText(next).width <= maxWidth || !lines[lines.length - 1]) lines[lines.length - 1] = next;
      else lines.push(word);
    }
    return lines;
  }

  drawBanners(ctx) {
    const w = this.sim.warnings[0];
    if (!w) return;
    const narrow = this.width < 700;
    const size = narrow ? 12 : 13;
    const left = narrow ? 8 : 16;
    const space = this.width - left - (narrow ? 66 : 16);   // keep clear of zoom buttons
    const font = `700 ${size}px ${FONT}`;
    const lines = this.wrapText(ctx, `⚠  ${w.text}`, space - 28, font);
    const tw = Math.max(...lines.map(l => ctx.measureText(l).width)) + 32;
    const h = lines.length * (size + 5) + 18;
    const cx = left + space / 2, y = 12;
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
    roundRect(ctx, cx - tw / 2, y, tw, h, 16);
    ctx.fillStyle = w.level === 'danger' ? '#dc2626' : '#f59e0b';
    ctx.fill();
    ctx.restore();
    lines.forEach((line, i) => drawText(ctx, line, cx, y + 9 + (i + 0.5) * (size + 5), '#ffffff', size, 700));
  }

  drawEmptyState(ctx) {
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const blocks = touch
      ? [['Tap the + button to add components', 15, 600], ['Pinch to zoom · drag to move · tap pins to wire', 12.5, 500]]
      : [['Drag components from the store onto the infinite workbench', 16, 600], ['Scroll wheel to zoom  ·  Drag empty space to pan  ·  Click pins to wire', 13, 500]];
    let y = this.height / 2 - 16;
    for (const [text, size, weight] of blocks) {
      for (const line of this.wrapText(ctx, text, this.width - 48, `${weight} ${size}px ${FONT}`)) {
        drawText(ctx, line, this.width / 2, y, 'rgba(100, 116, 139, 0.85)', size, weight);
        y += size + 8;
      }
      y += 6;
    }
  }
}

window.addEventListener('DOMContentLoaded', () => initUI(Workbench));