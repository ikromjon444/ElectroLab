/*
 * CircuitLab SPICE-Grade Transient Modified Nodal Analysis (MNA) Solver.
 *
 * Features:
 *  - Pre-allocated Float64Array dense augmented MNA matrix (zero per-frame GC churn).
 *  - Union-Find electrical nets with spatial-hashed physical pin contact detection.
 *  - Exact voltage-source branch-current unknowns for Batteries & DC Power Supplies.
 *  - Backward-Euler Norton companion models for Electrolytic/Ceramic Capacitors & Inductors.
 *  - Damped Newton-Raphson solver for LEDs, RGB LEDs, 7-Segment Displays, 1N4007 & Zener Diodes,
 *    NPN/PNP BJTs (BC547, 2N2222, BC557), N-MOSFET (IRFZ44N), P-MOSFET (IRF9540), NE555, LM358,
 *    74HC00, CD4017, stateful CALC-ALU keypad calculator controller, and Back-EMF DC Motors.
 */

import { clamp, formatAmps, GMIN } from './config.js';
import {
  Battery,
  DCPowerSupply,
  LED,
  Capacitor,
  CeramicCapacitor,
  Inductor,
  diodeOperatingPoint,
  mosfetOperatingPoint,
} from './components.js';

const SOLVER_GMIN = 1e-11;
const OPEN_CIRCUIT_CURRENT = 1e-6;
const MAX_NR_ITERATIONS = 45;
const MAX_NEWTON_VOLTAGE_STEP = 2.5;
const NEWTON_VOLTAGE_TOLERANCE = 5e-4;
const MAX_TRANSIENT_STEP = 1 / 240;
const MAX_FRAME_STEP = 0.05;
const MAX_SUBSTEPS_PER_FRAME = 4;
const STEADY_STATE_VOLTAGE_DELTA = 1e-4;
const STEADY_STATE_CAP_CURRENT = 1e-7;
const STATUS_UPDATE_INTERVAL = 0.1;
const TERMINAL_TOUCH_TOLERANCE = 0.75;

const BJT_VBE_THRESHOLD = 0.65;
const BJT_RBE = 50;
const BJT_REVERSE_LEAKAGE_R = 10e6;
const BJT_VCE_SAT = 0.2;
const BJT_RCE_SAT = 2;
const BJT_BE_SMOOTH_WIDTH = 0.015;
const BJT_MIN_BLEND_CURRENT = 1e-7;

const NONLINEAR_TYPES = new Set([
  'led', 'rgb-led', '7seg',
  'diode', 'zener',
  'npn', '2n2222', 'pnp',
  'mosfet', 'pmosfet',
  'lm358', '74hc00', 'cd4511', '74ls83', 'calc-mcu', 'arduino-uno', 'hv-generator',
]);

function smoothForwardPart(x, width) {
  if (x <= 0) return { value: 0, slope: 0 };
  if (x >= width) return { value: x, slope: 1 };
  const t = x / width;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    value: width * (2 * t2 - t3),
    slope: 4 * t - 3 * t2,
  };
}

function solveBjtOperatingPoint(vbe, vce, component) {
  const beta = clamp(Number(component.beta) || 100, 1, 1000);
  const reverseLeakageG = 1 / BJT_REVERSE_LEAKAGE_R;

  const beForward = smoothForwardPart(vbe - BJT_VBE_THRESHOLD, BJT_BE_SMOOTH_WIDTH);
  const ib = reverseLeakageG * vbe + beForward.value / BJT_RBE;
  const gBE = reverseLeakageG + beForward.slope / BJT_RBE;

  const activeCurrent = Math.max(0, beta * ib);
  const gActiveBE = ib > 0 ? beta * gBE : 0;

  const saturationCurrent = reverseLeakageG * vce + (vce - BJT_VCE_SAT) / BJT_RCE_SAT;
  const gSaturationCE = reverseLeakageG + 1 / BJT_RCE_SAT;

  let ic, gC_BE, gC_CE;
  if (activeCurrent <= 1e-12) {
    ic = reverseLeakageG * vce;
    gC_BE = 0;
    gC_CE = reverseLeakageG;
  } else {
    const difference = activeCurrent - saturationCurrent;
    const root = Math.sqrt(difference * difference + BJT_MIN_BLEND_CURRENT * BJT_MIN_BLEND_CURRENT);
    ic = 0.5 * (activeCurrent + saturationCurrent - root);
    const weightActive = 0.5 * (1 - difference / root);
    const weightSaturation = 0.5 * (1 + difference / root);
    gC_BE = weightActive * gActiveBE;
    gC_CE = weightSaturation * gSaturationCE;
  }

  return {
    ib, ic, gBE, gC_BE, gC_CE,
    beIntercept: ib - gBE * vbe,
    ceIntercept: ic - gC_BE * vbe - gC_CE * vce,
  };
}

class MNA {
  constructor(nodeCount = 1, voltageSourceCount = 0, gmin = SOLVER_GMIN) {
    this.capacity = 0;
    this.A = null;
    this.z = null;
    this.workA = null;
    this.workZ = null;
    this.x = null;
    this.voltages = null;
    this.sourceCurrents = null;
    this.result = { voltages: null, sourceCurrents: null, ok: true, reason: null };
    this.ensureCapacity(Math.max(1, nodeCount - 1 + voltageSourceCount));
    this.reset(nodeCount, voltageSourceCount, gmin);
  }

  ensureCapacity(required) {
    if (required <= this.capacity) return;
    let capacity = Math.max(16, this.capacity || 16);
    while (capacity < required) capacity *= 2;

    this.capacity = capacity;
    this.A = new Float64Array(capacity * capacity);
    this.z = new Float64Array(capacity);
    this.workA = new Float64Array(capacity * capacity);
    this.workZ = new Float64Array(capacity);
    this.x = new Float64Array(capacity);
    this.voltages = new Float64Array(capacity + 1);
    this.sourceCurrents = new Float64Array(capacity);

    this.result.voltages = this.voltages;
    this.result.sourceCurrents = this.sourceCurrents;
  }

  reset(nodeCount, voltageSourceCount = 0, gmin = SOLVER_GMIN) {
    this.nodeCount = Math.max(1, nodeCount | 0);
    this.referenceNode = 0;
    this.nodeUnknowns = this.nodeCount - 1;
    this.voltageSourceCount = Math.max(0, voltageSourceCount | 0);
    this.size = this.nodeUnknowns + this.voltageSourceCount;
    this.gmin = Math.max(0, Number(gmin) || 0);

    this.ensureCapacity(Math.max(1, this.size));
    this.stride = this.capacity;

    for (let row = 0; row < this.size; row++) {
      const offset = row * this.stride;
      this.A.fill(0, offset, offset + this.size);
    }
    this.z.fill(0, 0, this.size);
    this.workZ.fill(0, 0, this.size);
    this.x.fill(0, 0, this.size);
    this.voltages.fill(0, 0, this.nodeCount);
    this.sourceCurrents.fill(0, 0, this.voltageSourceCount);

    for (let node = 1; node < this.nodeCount; node++) {
      const index = node - 1;
      this.A[index * this.stride + index] += this.gmin;
    }

    this.nextVoltageSource = 0;
    this.singular = false;
    this.result.ok = true;
    this.result.reason = null;
  }

  matrixIndex(node) {
    if (!Number.isInteger(node) || node <= 0 || node >= this.nodeCount) return -1;
    return node - 1;
  }

  conductance(a, b, conductance) {
    if (a === b || !Number.isFinite(conductance) || conductance <= 0) return;
    const g = Math.min(conductance, 1e12);
    const ia = this.matrixIndex(a);
    const ib = this.matrixIndex(b);
    const stride = this.stride;

    if (ia >= 0) this.A[ia * stride + ia] += g;
    if (ib >= 0) this.A[ib * stride + ib] += g;
    if (ia >= 0 && ib >= 0) {
      this.A[ia * stride + ib] -= g;
      this.A[ib * stride + ia] -= g;
    }
  }

  inject(node, amps) {
    const index = this.matrixIndex(node);
    if (index >= 0 && Number.isFinite(amps)) this.z[index] += amps;
  }

  voltageSource(p, n, volts, seriesResistance = 0) {
    if (!Number.isFinite(volts)) return -1;
    const slot = this.nextVoltageSource++;
    const k = this.nodeUnknowns + slot;
    const ip = this.matrixIndex(p);
    const ineg = this.matrixIndex(n);
    const r = Math.max(0, Number(seriesResistance) || 0);
    const stride = this.stride;
    const rowOffset = k * stride;

    if (ip >= 0) {
      this.A[ip * stride + k] += 1;
      this.A[rowOffset + ip] += 1;
    }
    if (ineg >= 0) {
      this.A[ineg * stride + k] -= 1;
      this.A[rowOffset + ineg] -= 1;
    }
    this.A[rowOffset + k] -= r;
    this.z[k] += volts;
    return slot;
  }

  controlledCurrent(p, n, controls = [], intercept = 0) {
    if (p === n || !Number.isInteger(p) || !Number.isInteger(n)) return;
    const ip = this.matrixIndex(p);
    const ineg = this.matrixIndex(n);
    const stride = this.stride;

    for (let i = 0; i < controls.length; i++) {
      const term = controls[i];
      const g = Number(term.g);
      if (!Number.isFinite(g) || g === 0) continue;
      const cp = this.matrixIndex(term.p);
      const cn = this.matrixIndex(term.n);
      if (cp < 0 && cn < 0) continue;

      if (ip >= 0) {
        const offset = ip * stride;
        if (cp >= 0) this.A[offset + cp] += g;
        if (cn >= 0) this.A[offset + cn] -= g;
      }
      if (ineg >= 0) {
        const offset = ineg * stride;
        if (cp >= 0) this.A[offset + cp] -= g;
        if (cn >= 0) this.A[offset + cn] += g;
      }
    }

    const i0 = Number.isFinite(intercept) ? intercept : 0;
    this.inject(p, -i0);
    this.inject(n, i0);
  }

  solve() {
    const n = this.size;
    const stride = this.stride;
    const A = this.A;
    const workA = this.workA;
    const z = this.z;
    const workZ = this.workZ;
    const x = this.x;
    const voltages = this.voltages;
    const sourceCurrents = this.sourceCurrents;
    const pivotFloor = 1e-24;

    this.result.voltages = voltages;
    this.result.sourceCurrents = sourceCurrents;
    this.result.ok = true;
    this.result.reason = null;

    voltages.fill(0, 0, this.nodeCount);
    sourceCurrents.fill(0, 0, this.voltageSourceCount);
    if (n === 0) return this.result;

    for (let row = 0; row < n; row++) {
      const offset = row * stride;
      for (let col = 0; col < n; col++) workA[offset + col] = A[offset + col];
      workZ[row] = z[row];
    }

    for (let col = 0; col < n; col++) {
      let pivotRow = col;
      let pivotAbs = Math.abs(workA[col * stride + col]);
      for (let row = col + 1; row < n; row++) {
        const candidate = Math.abs(workA[row * stride + col]);
        if (candidate > pivotAbs) {
          pivotAbs = candidate;
          pivotRow = row;
        }
      }

      if (!Number.isFinite(pivotAbs) || pivotAbs < pivotFloor) {
        this.singular = true;
        this.result.ok = false;
        this.result.reason = `Singular MNA pivot at column ${col}`;
        return this.result;
      }

      if (pivotRow !== col) {
        const aOffset = col * stride;
        const bOffset = pivotRow * stride;
        for (let k = 0; k < n; k++) {
          const temp = workA[aOffset + k];
          workA[aOffset + k] = workA[bOffset + k];
          workA[bOffset + k] = temp;
        }
        const rhsTemp = workZ[col];
        workZ[col] = workZ[pivotRow];
        workZ[pivotRow] = rhsTemp;
      }

      const pivotOffset = col * stride;
      const pivot = workA[pivotOffset + col];
      for (let row = col + 1; row < n; row++) {
        const rowOffset = row * stride;
        const factor = workA[rowOffset + col] / pivot;
        if (!Number.isFinite(factor) || factor === 0) continue;
        workA[rowOffset + col] = 0;
        for (let k = col + 1; k < n; k++) {
          workA[rowOffset + k] -= factor * workA[pivotOffset + k];
        }
        workZ[row] -= factor * workZ[col];
      }
    }

    x.fill(0, 0, n);
    for (let row = n - 1; row >= 0; row--) {
      const rowOffset = row * stride;
      let sum = workZ[row];
      for (let col = row + 1; col < n; col++) {
        sum -= workA[rowOffset + col] * x[col];
      }
      const diagonal = workA[rowOffset + row];
      if (!Number.isFinite(diagonal) || Math.abs(diagonal) < pivotFloor || !Number.isFinite(sum)) {
        this.singular = true;
        this.result.ok = false;
        this.result.reason = `Invalid back-substitution at row ${row}`;
        return this.result;
      }
      x[row] = sum / diagonal;
      if (!Number.isFinite(x[row])) {
        this.singular = true;
        this.result.ok = false;
        this.result.reason = `Non-finite solution at row ${row}`;
        return this.result;
      }
    }

    for (let node = 1; node < this.nodeCount; node++) voltages[node] = x[node - 1];
    for (let slot = 0; slot < this.nextVoltageSource; slot++) sourceCurrents[slot] = x[this.nodeUnknowns + slot];
    return this.result;
  }
}

class Simulator {
  constructor() {
    this.components = [];
    this.wires = [];
    this.warnings = [];
    this.status = { state: 'idle', text: 'Add a power source' };

    this.time = 0;
    this.maxSubstep = MAX_TRANSIENT_STEP;
    this.maxSubstepsPerFrame = MAX_SUBSTEPS_PER_FRAME;

    this.lastSolution = null;
    this.hasLastSolution = false;
    this.solutionCapacity = 0;
    this.previousSolution = new Float64Array(1);
    this.guess = new Float64Array(1);
    this.mna = new MNA(1, 0, SOLVER_GMIN);
    this.terminalInjections = new Map();
    this.statusElapsed = STATUS_UPDATE_INTERVAL;
  }

  addComponent(component) {
    this.components.push(component);
    this.invalidateSolution();
    return component;
  }

  removeComponent(component) {
    this.components = this.components.filter(item => item !== component);
    this.wires = this.wires.filter(wire => wire.fromComp !== component && wire.toComp !== component);
    this.invalidateSolution();
  }

  addWire(wire) {
    this.wires.push(wire);
    this.invalidateSolution();
    return wire;
  }

  removeWire(wire) {
    this.wires = this.wires.filter(item => item !== wire);
    this.invalidateSolution();
  }

  clear() {
    this.components = [];
    this.wires = [];
    this.time = 0;
    this.invalidateSolution();
    this.status = { state: 'idle', text: 'Add a power source' };
  }

  invalidateSolution() {
    this.lastSolution = null;
    this.hasLastSolution = false;
  }

  ensureSolutionCapacity(nodeCount) {
    if (nodeCount <= this.solutionCapacity && this.lastSolution) return;
    let capacity = Math.max(16, this.solutionCapacity || 16);
    while (capacity < nodeCount) capacity *= 2;
    this.solutionCapacity = capacity;
    this.lastSolution = new Float64Array(capacity);
    this.previousSolution = new Float64Array(capacity);
    this.guess = new Float64Array(capacity);
    this.hasLastSolution = false;
  }

  hasWire(compA, termA, compB, termB) {
    return this.wires.some(wire => wire.connectsTo(compA, termA) && wire.connectsTo(compB, termB));
  }

  isPowerSource(comp) {
    return comp instanceof Battery || comp instanceof DCPowerSupply;
  }

  isCapacitiveOrInductive(comp) {
    return comp instanceof Capacitor || comp instanceof CeramicCapacitor || comp instanceof Inductor;
  }

  buildNodeMap() {
    const parent = new Map();
    const rank = new Map();

    const add = key => {
      if (!parent.has(key)) { parent.set(key, key); rank.set(key, 0); }
    };
    const find = key => {
      if (!parent.has(key)) add(key);
      let root = key;
      while (parent.get(root) !== root) root = parent.get(root);
      let cursor = key;
      while (parent.get(cursor) !== cursor) {
        const next = parent.get(cursor);
        parent.set(cursor, root);
        cursor = next;
      }
      return root;
    };
    const union = (a, b) => {
      add(a); add(b);
      let ra = find(a), rb = find(b);
      if (ra === rb) return;
      const rankA = rank.get(ra) || 0, rankB = rank.get(rb) || 0;
      if (rankA < rankB) [ra, rb] = [rb, ra];
      parent.set(rb, ra);
      if (rankA === rankB) rank.set(ra, rankA + 1);
    };

    const terminals = [];
    const terminalContacts = [];

    for (const component of this.components) {
      component.terminals.forEach((_, index) => {
        const key = component.terminalKey(index);
        add(key);
        const pos = component.terminalPos(index);
        terminals.push({ key, x: pos.x, y: pos.y });
      });
    }

    for (const wire of this.wires) union(wire.fromKey, wire.toKey);

    const cellSize = TERMINAL_TOUCH_TOLERANCE;
    const buckets = new Map();
    for (const terminal of terminals) {
      const cx = Math.floor(terminal.x / cellSize);
      const cy = Math.floor(terminal.y / cellSize);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = buckets.get(`${cx + dx},${cy + dy}`);
          if (!bucket) continue;
          for (const other of bucket) {
            if (Math.hypot(terminal.x - other.x, terminal.y - other.y) <= TERMINAL_TOUCH_TOLERANCE) {
              union(terminal.key, other.key);
              terminalContacts.push([other.key, terminal.key]);
            }
          }
        }
      }
      const key = `${cx},${cy}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(terminal);
    }

    // Internal pin unions let multi-pin boards expose shared rails as wireable terminals.
    for (const component of this.components) {
      const shorts = component.internalShorts?.();
      if (!shorts) continue;
      for (const [a, b] of shorts) {
        const ka = component.terminalKey(a), kb = component.terminalKey(b);
        union(ka, kb);
        terminalContacts.push([ka, kb]);
      }
    }

    const firstSource = this.components.find(c => this.isPowerSource(c));
    const board = this.components.find(c => Number.isInteger(c.groundTerminal));
    const groundKey = firstSource ? firstSource.terminalKey(0)
      : board ? board.terminalKey(board.groundTerminal)
      : terminals[0]?.key;
    const groundRoot = groundKey === undefined ? null : find(groundKey);
    const nodeByRoot = new Map();
    if (groundRoot !== null) nodeByRoot.set(groundRoot, 0);

    let nextNode = 1;
    for (const component of this.components) {
      component.nodes = component.terminals.map((_, index) => {
        const root = find(component.terminalKey(index));
        if (!nodeByRoot.has(root)) nodeByRoot.set(root, nextNode++);
        return nodeByRoot.get(root);
      });
    }

    this.terminalContacts = terminalContacts;
    return nextNode;
  }

  seedNonlinearInitialGuess(guess) {
    for (const component of this.components) {
      if (this.isPowerSource(component)) {
        const [neg, pos] = component.nodes;
        if (pos !== 0) guess[pos] = guess[neg] + component.voltage;
      }
    }
    for (const component of this.components) component.seedInitialGuess?.(guess);
  }

  isNonlinearCircuit() {
    return this.components.some(component => NONLINEAR_TYPES.has(component.type));
  }

  step(frameDt) {
    for (const component of this.components) {
      component.iFlow = 0;
      component.vDrop = 0;
      if (this.isPowerSource(component)) component.shorted = false;
      if (this.isCapacitiveOrInductive(component)) component.isDischarging = false;
    }
    for (const wire of this.wires) wire.current = 0;

    if (this.components.length === 0) {
      this.invalidateSolution();
      this.status = { state: 'idle', text: 'Add a power source' };
      return;
    }

    const nodeCount = this.buildNodeMap();
    this._sourceCount = this.components.reduce((acc, c) => acc + (this.isPowerSource(c) ? 1 : 0), 0);
    this.ensureSolutionCapacity(nodeCount);

    // Node numbers follow component order and wiring. When they change (a part is
    // clicked and moved to the top, dragged onto a pin, a wire is added...) the saved
    // solution belongs to a different numbering, so it must not seed the next solve.
    const layout = this.components.map(c => `${c.id}:${c.nodes.join(',')}`).join('|');
    if (layout !== this._layout) {
      this._layout = layout;
      this.hasLastSolution = false;
    }

    const dtTotal = clamp(Number.isFinite(frameDt) ? frameDt : 1 / 60, 1e-4, MAX_FRAME_STEP);
    const substeps = Math.min(this.maxSubstepsPerFrame, Math.max(1, Math.ceil(dtTotal / this.maxSubstep)));
    const h = dtTotal / substeps;

    let solvedAny = false;
    let skippedSubsteps = 0;

    for (let stepIndex = 0; stepIndex < substeps; stepIndex++) {
      const hadPrior = this.hasLastSolution;
      if (hadPrior) {
        for (let node = 0; node < nodeCount; node++) this.previousSolution[node] = this.lastSolution[node];
      }

      const ok = this.solveSubstep(nodeCount, h);
      if (!ok) break;
      solvedAny = true;
      this.time += h;

      if (
        hadPrior &&
        this.maxNodeDelta(this.previousSolution, this.lastSolution, nodeCount) < STEADY_STATE_VOLTAGE_DELTA &&
        this.reactivesAreQuiet()
      ) {
        skippedSubsteps = substeps - stepIndex - 1;
        break;
      }
    }

    if (skippedSubsteps > 0) {
      const skippedDt = skippedSubsteps * h;
      this.time += skippedDt;
      this.advanceSteadyState(skippedDt);
    }

    if (solvedAny) this.assignWireCurrents(this.terminalInjections);

    this.statusElapsed += dtTotal;
    if (this.statusElapsed >= STATUS_UPDATE_INTERVAL) {
      this.statusElapsed %= STATUS_UPDATE_INTERVAL;
      this.updateStatus();
    }
  }

  maxNodeDelta(a, b, nodeCount) {
    let maxDelta = 0;
    for (let node = 0; node < nodeCount; node++) {
      const d = Math.abs(a[node] - b[node]);
      if (d > maxDelta) maxDelta = d;
    }
    return maxDelta;
  }

  reactivesAreQuiet() {
    for (const c of this.components) {
      if (this.isCapacitiveOrInductive(c) && Math.abs(c.iFlow || 0) > STEADY_STATE_CAP_CURRENT) return false;
    }
    return true;
  }

  advanceSteadyState(dt) {
    for (const c of this.components) {
      if (c instanceof LED && !c.burnt) {
        if (c.iFlow > c.maxCurrent) {
          c.stress += dt;
          if (c.stress > 0.45) c.burn();
        } else {
          c.stress = Math.max(0, c.stress - dt * 1.5);
        }
      }
    }
  }

  stampComponent(mna, component, guess, dt) {
    if (this.isPowerSource(component)) {
      component._mnaVoltageSourceSlot = mna.voltageSource(
        component.nodes[1], component.nodes[0], component.voltage, component.internalResistance
      );
      return;
    }
    if (component.type === 'npn') {
      this.stampBjt(mna, component, guess, 'CBE');
      return;
    }
    if (component.type === '2n2222') {
      this.stampBjt(mna, component, guess, 'EBC');
      return;
    }
    if (component.type === 'pnp') {
      this.stampBjt(mna, component, guess, 'PNP');
      return;
    }
    if (component.type === 'led' || component.type === 'diode' || component.type === 'zener') {
      this.stampDiode(mna, component, guess);
      return;
    }
    if (component.type === 'mosfet' || component.type === 'pmosfet') {
      this.stampMosfet(mna, component, guess, component.type === 'pmosfet');
      return;
    }
    component.stamp(mna, guess, dt);
  }

  stampDiode(mna, component, guess) {
    const [anode, cathode] = component.nodes;
    if (component.type === 'led' && component.burnt) {
      mna.conductance(anode, cathode, GMIN);
      return;
    }
    const vd = guess[anode] - guess[cathode];
    const op = component.type === 'led'
      ? diodeOperatingPoint(vd, {
          saturationCurrent: component.saturationCurrent,
          thermalVoltage: component.thermalVoltage,
          seriesResistance: component.seriesResistance,
          threshold: component.forwardVoltage,
        })
      : component.operatingPoint(vd);

    const intercept = op.current - op.conductance * vd;
    mna.conductance(anode, cathode, op.conductance);
    mna.inject(anode, -intercept);
    mna.inject(cathode, intercept);
  }

  stampBjt(mna, component, guess, mode) {
    let collector, base, emitter, beP, beN, ceP, ceN, vbe, vce;
    if (mode === 'CBE') {
      [collector, base, emitter] = component.nodes;
      beP = base; beN = emitter; ceP = collector; ceN = emitter;
      vbe = guess[base] - guess[emitter];
      vce = guess[collector] - guess[emitter];
    } else if (mode === 'EBC') {
      [emitter, base, collector] = component.nodes;
      beP = base; beN = emitter; ceP = collector; ceN = emitter;
      vbe = guess[base] - guess[emitter];
      vce = guess[collector] - guess[emitter];
    } else {
      [emitter, base, collector] = component.nodes;
      beP = emitter; beN = base; ceP = emitter; ceN = collector;
      vbe = guess[emitter] - guess[base];
      vce = guess[emitter] - guess[collector];
    }

    const op = solveBjtOperatingPoint(vbe, vce, component);
    mna.controlledCurrent(beP, beN, [{ p: beP, n: beN, g: op.gBE }], op.beIntercept);
    mna.controlledCurrent(ceP, ceN, [
      { p: beP, n: beN, g: op.gC_BE },
      { p: ceP, n: ceN, g: op.gC_CE },
    ], op.ceIntercept);
  }

  stampMosfet(mna, component, guess, isPChannel) {
    const [gate, drain, source] = component.nodes;
    if (!isPChannel) {
      const vgs = guess[gate] - guess[source];
      const vds = guess[drain] - guess[source];
      const op = mosfetOperatingPoint(vgs, vds, {
        threshold: component.thresholdVoltage, rdsOn: component.rdsOn,
      });
      const intercept = op.current - op.gds * vds - op.gm * vgs;
      mna.controlledCurrent(drain, source, [
        { p: drain, n: source, g: op.gds },
        { p: gate, n: source, g: op.gm },
      ], intercept);
    } else {
      const vsg = guess[source] - guess[gate];
      const vsd = guess[source] - guess[drain];
      const op = mosfetOperatingPoint(vsg, vsd, {
        threshold: component.thresholdVoltage, rdsOn: component.rdsOn,
      });
      const intercept = op.current - op.gds * vsd - op.gm * vsg;
      mna.controlledCurrent(source, drain, [
        { p: source, n: drain, g: op.gds },
        { p: source, n: gate, g: op.gm },
      ], intercept);
    }
  }

  solveSubstep(nodeCount, dt) {
    const components = this.components;
    const sourceCount = this._sourceCount || 0;

    for (const c of components) {
      if (this.isCapacitiveOrInductive(c)) c.timeStep = dt;
    }

    const nonlinear = this.isNonlinearCircuit();
    const maxIterations = nonlinear ? MAX_NR_ITERATIONS : 1;
    const damping = 0.72;
    let finalResult = null;
    let converged = false;

    // Start from the previous solution; if Newton cannot converge from there, retry from a
    // clean seeded guess instead of accepting a wrong answer (which could trip the MCU fault model).
    for (let attempt = 0; attempt < 2 && !converged; attempt++) {
    if (attempt === 0 && this.hasLastSolution) {
      for (let node = 0; node < nodeCount; node++) this.guess[node] = this.lastSolution[node];
    } else {
      this.guess.fill(0, 0, nodeCount);
      this.seedNonlinearInitialGuess(this.guess);
    }
    finalResult = null;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      this.mna.reset(nodeCount, sourceCount, SOLVER_GMIN);
      for (const component of components) this.stampComponent(this.mna, component, this.guess, dt);

      const solved = this.mna.solve();
      if (!solved.ok) return false;
      finalResult = solved;

      let maxDelta = 0;
      const solvedV = solved.voltages;
      for (let node = 0; node < nodeCount; node++) {
        const nextV = solvedV[node];
        if (!Number.isFinite(nextV)) return false;
        const delta = Math.abs(nextV - this.guess[node]);
        if (delta > maxDelta) maxDelta = delta;
      }

      if (!nonlinear || maxDelta <= NEWTON_VOLTAGE_TOLERANCE) { converged = true; break; }

      for (let node = 1; node < nodeCount; node++) {
        const correction = clamp(solvedV[node] - this.guess[node], -MAX_NEWTON_VOLTAGE_STEP, MAX_NEWTON_VOLTAGE_STEP);
        this.guess[node] += damping * correction;
      }
    }
    if (!nonlinear) break;
    }

    if (!finalResult) return false;

    const voltageVector = finalResult.voltages;
    for (let node = 0; node < nodeCount; node++) this.lastSolution[node] = voltageVector[node];
    this.hasLastSolution = true;

    const terminalInjection = this.terminalInjections;
    terminalInjection.clear();
    const addTerminalInjection = (component, terminal, amps) => {
      const key = component.terminalKey(terminal);
      terminalInjection.set(key, (terminalInjection.get(key) || 0) + amps);
    };

    for (const component of components) {
      if (component.type === 'npn') {
        const [c, b, e] = component.nodes;
        const op = solveBjtOperatingPoint(voltageVector[b] - voltageVector[e], voltageVector[c] - voltageVector[e], component);
        component.vDrop = voltageVector[c] - voltageVector[e];
        component.iFlow = op.ic;
        addTerminalInjection(component, 0, -op.ic);
        addTerminalInjection(component, 1, -op.ib);
        addTerminalInjection(component, 2, op.ic + op.ib);
        continue;
      }
      if (component.type === '2n2222') {
        const [e, b, c] = component.nodes;
        const op = solveBjtOperatingPoint(voltageVector[b] - voltageVector[e], voltageVector[c] - voltageVector[e], component);
        component.vDrop = voltageVector[c] - voltageVector[e];
        component.iFlow = op.ic;
        addTerminalInjection(component, 0, op.ic + op.ib);
        addTerminalInjection(component, 1, -op.ib);
        addTerminalInjection(component, 2, -op.ic);
        continue;
      }
      if (component.type === 'pnp') {
        const [e, b, c] = component.nodes;
        const op = solveBjtOperatingPoint(voltageVector[e] - voltageVector[b], voltageVector[e] - voltageVector[c], component);
        component.vDrop = voltageVector[e] - voltageVector[c];
        component.iFlow = op.ic;
        addTerminalInjection(component, 0, -(op.ic + op.ib));
        addTerminalInjection(component, 1, op.ib);
        addTerminalInjection(component, 2, op.ic);
        continue;
      }

      if (this.isPowerSource(component)) {
        const slot = component._mnaVoltageSourceSlot;
        if (slot >= 0 && Number.isFinite(finalResult.sourceCurrents[slot])) {
          component.iFlow = -finalResult.sourceCurrents[slot];
        }
      }

      component.readResult(voltageVector, (terminal, amps) => addTerminalInjection(component, terminal, amps));
    }

    for (const component of components) {
      if (this.isCapacitiveOrInductive(component)) {
        const absorbedPower = component.vDrop * component.iFlow;
        component.isDischarging = absorbedPower < -1e-9 && Math.abs(component.iFlow) >= OPEN_CIRCUIT_CURRENT;
        component.commitStep();
      }
      if (component instanceof LED && !component.burnt) {
        if (component.iFlow > component.maxCurrent) {
          component.stress += dt;
          if (component.stress > 0.45) component.burn();
        } else {
          component.stress = Math.max(0, component.stress - dt * 1.5);
        }
      }
      if (this.isPowerSource(component) && component.iFlow > 2.5) {
        component.shorted = true;
      }
    }

    return true;
  }

  assignWireCurrents(terminalInjections) {
    const adjacency = new Map();
    const add = (key, edge) => {
      if (!adjacency.has(key)) adjacency.set(key, []);
      adjacency.get(key).push(edge);
    };

    for (const wire of this.wires) {
      add(wire.fromKey, { wire, other: wire.toKey, fromSide: true });
      add(wire.toKey, { wire, other: wire.fromKey, fromSide: false });
    }
    for (const [a, b] of this.terminalContacts || []) {
      add(a, { wire: null, other: b, fromSide: true });
      add(b, { wire: null, other: a, fromSide: false });
    }

    const seen = new Set();
    for (const start of adjacency.keys()) {
      if (seen.has(start)) continue;
      const order = [start];
      const parentEdge = new Map();
      seen.add(start);

      for (let i = 0; i < order.length; i++) {
        const node = order[i];
        for (const edge of adjacency.get(node) || []) {
          if (seen.has(edge.other)) continue;
          seen.add(edge.other);
          parentEdge.set(edge.other, { wire: edge.wire, parent: node, sign: edge.fromSide ? -1 : 1 });
          order.push(edge.other);
        }
      }

      const subtotal = new Map(order.map(key => [key, terminalInjections.get(key) || 0]));
      for (let i = order.length - 1; i >= 1; i--) {
        const node = order[i];
        const edge = parentEdge.get(node);
        if (!edge) continue;
        const current = subtotal.get(node) || 0;
        if (edge.wire) edge.wire.current += edge.sign * current;
        subtotal.set(edge.parent, (subtotal.get(edge.parent) || 0) + current);
      }
    }

    for (const wire of this.wires) {
      if (!Number.isFinite(wire.current)) wire.current = 0;
    }
  }

  updateStatus() {
    const sources = this.components.filter(c => this.isPowerSource(c));
    const leds = this.components.filter(c => c instanceof LED);
    const reactives = this.components.filter(c => this.isCapacitiveOrInductive(c));

    this.warnings = [];

    for (const component of this.components) {
      const warning = component.getWarnings?.();
      if (warning) this.warnings.push(warning);
    }

    const caps = this.components.filter(c => c.ratedVoltage !== undefined);
    if (caps.some(c => c.exploded)) {
      this.warnings.push({ level: 'danger', text: 'Capacitor exploded! Select it and press Replace.' });
    }
    const failing = caps.find(c => !c.exploded && c.fault);
    if (failing) {
      this.warnings.unshift({ level: 'warn', text: `Capacitor overheating: ${failing.fault}!` });
    }

    if (leds.some(led => led.burnt)) {
      this.warnings.push({
        level: 'danger',
        text: 'LED burned out! Add a series resistor, then replace the LED.',
      });
    }
    if (leds.some(led => !led.burnt && led.stress > 0)) {
      this.warnings.push({
        level: 'warn',
        text: 'Over-current! LED is overheating — add a series resistor.',
      });
    }
    const shorted = sources.find(s => s.shorted);
    if (shorted) {
      this.warnings.push({
        level: 'danger',
        text: `High supply current: ${formatAmps(shorted.iFlow)}. Check for a short circuit.`,
      });
    }

    if (this.warnings.length) {
      const top = this.warnings[0];
      const text = top.text.startsWith('Arduino ATmega328P burned') ? 'Arduino MCU burned out'
        : top.text.startsWith('Arduino Uno overheating') ? 'Arduino overheating'
        : top.text.startsWith('Arduino USB') ? 'Arduino USB fuse tripped'
        : top.text.startsWith('LED burned') ? 'LED burned out'
        : top.text.startsWith('Over-current') ? 'Over-current warning'
        : top.text.startsWith('Capacitor exploded') ? 'Capacitor exploded'
        : top.text.startsWith('Capacitor over') ? 'Capacitor overheating'
        : 'Short circuit warning';
      this.status = { state: top.level, text };
      return;
    }

    const totalCurrent = sources.reduce((sum, s) => sum + Math.abs(s.iFlow || 0), 0);
    if (totalCurrent >= OPEN_CIRCUIT_CURRENT) {
      this.status = { state: 'closed', text: `Circuit closed – ${formatAmps(totalCurrent)}` };
      return;
    }
    const usbBoard = this.components.find(c => c.type === 'arduino-uno' && c.powered && !c.burnt);
    if (usbBoard) {
      this.status = { state: 'closed', text: `Arduino Uno powered · ${usbBoard.railVoltage.toFixed(2)}V rail` };
      return;
    }

    if (reactives.some(r => r.isDischarging)) {
      this.status = { state: 'closed', text: 'Reactive discharge active' };
      return;
    }

    if (sources.length === 0) {
      this.status = { state: 'idle', text: 'Add a power source' };
      return;
    }

    this.status = { state: 'open', text: 'Open circuit' };
  }
}

export { MNA, Simulator };