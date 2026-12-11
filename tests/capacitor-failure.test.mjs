import assert from 'node:assert/strict';
import { Battery, Capacitor, CeramicCapacitor } from '../js/components.js';
import { Simulator } from '../js/physics.js';
import { Wire } from '../js/wire.js';

const simulator = new Simulator();
const tiny = new Capacitor(0, 0, 1);
const small = new Capacitor(0, 0, 10);
const medium = new Capacitor(0, 0, 100);
const mediumLarge = new Capacitor(0, 0, 470);
const large = new Capacitor(0, 0, 1000);
const massive = new Capacitor(0, 0, 10000);
assert.equal(tiny.failure, null);
assert.equal(tiny.ratedVoltage, 25);
assert.equal(small.serializeProps().maxRippleCurrent, 0.2);

const duration = cap => {
  const model = new Simulator();
  model.addComponent(cap);
  cap.vDrop = -9;
  model.updateCapacitorFailures(1 / 240);
  assert.equal(cap.failure?.reason, 'reverse-polarity');
  const buildDuration = cap.failure.duration;
  while (cap.failure.stage === 'buildup') model.updateCapacitorFailures(1 / 120);
  return { buildDuration, exploded: cap.exploded, revision: cap.failureRevision };
};

assert.equal(duration(tiny).buildDuration, 0.3);
assert.equal(duration(small).buildDuration, 0.3);
assert.equal(duration(medium).buildDuration, 1.2);
assert.equal(duration(mediumLarge).buildDuration, 1.2);
assert.equal(duration(large).buildDuration, 2.5);
assert.equal(duration(massive).buildDuration, 4.0);
assert.equal(large.exploded, true);
assert.equal(large.failure.stage, 'exploded');
assert.equal(large.failureRevision, 2);

// Reverse-polarity progression also advances while the transient solver is in its steady-state shortcut.
const reverseSim = new Simulator();
const reverseBattery = new Battery(0, 0);
reverseBattery.voltage = 9;
const reverseCap = new Capacitor(200, 0, 1000);
reverseSim.addComponent(reverseBattery);
reverseSim.addComponent(reverseCap);
reverseSim.addWire(new Wire(reverseBattery, 1, reverseCap, 1));
reverseSim.addWire(new Wire(reverseBattery, 0, reverseCap, 0));
for (let i = 0; i < 190; i++) reverseSim.step(1 / 60);
assert.equal(reverseCap.failure?.reason, 'reverse-polarity');
assert.equal(reverseCap.exploded, true);

// Over-voltage and excessive-current paths are separate from reverse-polarity detection.
const overVoltageSim = new Simulator();
const overVoltageCap = new Capacitor(0, 0, 47);
overVoltageSim.addComponent(overVoltageCap);
overVoltageCap.vDrop = 31;
overVoltageSim.updateCapacitorFailures(1 / 240);
assert.equal(overVoltageCap.failure.reason, 'overvoltage');

const overCurrentSim = new Simulator();
const overCurrentCap = new Capacitor(0, 0, 1000);
overCurrentSim.addComponent(overCurrentCap);
overCurrentCap.vDrop = 9;
overCurrentCap.iFlow = 0.8;
overCurrentSim.updateCapacitorFailures(1 / 240);
assert.equal(overCurrentCap.failure.reason, 'overcurrent');

// End-to-end MNA path: a 1,000 µF electrolytic sees excessive inrush current
// when connected directly to the simulator's 9 V battery model.
const electricalSim = new Simulator();
const battery = new Battery(0, 0);
battery.voltage = 9;
const electricalCap = new Capacitor(200, 0, 1000);
electricalSim.addComponent(battery);
electricalSim.addComponent(electricalCap);
electricalSim.addWire(new Wire(battery, 1, electricalCap, 0));
electricalSim.addWire(new Wire(battery, 0, electricalCap, 1));
electricalSim.step(1 / 60);
assert.equal(electricalCap.failure?.reason, 'overcurrent');

// Ceramic capacitors are non-polarized, but still respond to over-voltage/current.
const ceramicSim = new Simulator();
const ceramic = new CeramicCapacitor(0, 0, 1);
ceramicSim.addComponent(ceramic);
ceramic.vDrop = -9;
ceramicSim.updateCapacitorFailures(1 / 240);
assert.equal(ceramic.failure, null);
ceramic.vDrop = 60;
ceramicSim.updateCapacitorFailures(1 / 240);
assert.equal(ceramic.failure.reason, 'overvoltage');

// Damaged state survives the existing props serialization path.
const restored = new Capacitor(0, 0, 1000);
restored.deserializeProps(large.serializeProps());
assert.equal(restored.exploded, true);
assert.equal(restored.failure.stage, 'exploded');
assert.equal(restored.failure.reason, 'reverse-polarity');

// An exploded model is electrically open and no longer stamps a capacitor branch.
let stamps = 0;
large.stamp({ conductance() { stamps++; }, inject() { stamps++; } }, new Float64Array(1));
assert.equal(stamps, 0);
large.vDrop = 0;
large.readResult(new Float64Array(1), () => { throw new Error('failed cap must not inject current'); });
assert.equal(large.iFlow, 0);

console.log('PASS: logarithmic buildup timing, all capacitor fault triggers, ceramic polarity handling, failed-open state, and damaged-state serialization.');
