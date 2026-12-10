import assert from 'node:assert/strict';
import { App } from '../js/ui.js';
import { Simulator } from '../js/physics.js';
const simulator = new Simulator();
const workbench = {
  width: 1280, height: 720, zoom: 1, panX: 0, panY: 0,
  clearAll() { simulator.clear(); },
  resetView() {}, onViewChange() {}, select() {},
};
const app = Object.create(App.prototype);
app.simulator = simulator;
app.workbench = workbench;
app.loadPocketCalculatorDemo();
assert.equal(simulator.components.filter(c => c.type === 'pushbutton').length, 14);
assert.equal(simulator.components.filter(c => c.type === 'resistor' && c.resistance === 10000).length, 14);
assert.equal(simulator.components.filter(c => c.type === 'resistor' && c.resistance === 330).length, 14);
assert.equal(simulator.components.filter(c => c.type === 'cd4511').length, 2);
assert.equal(simulator.components.filter(c => c.type === '7seg').length, 2);
assert.equal(simulator.components.filter(c => c.type === 'calc-mcu').length, 1);
assert.ok(simulator.wires.length > 80);
for (const wire of simulator.wires) {
  assert.ok(wire.fromComp.terminals[wire.fromTerm], `bad from ${wire.id}`);
  assert.ok(wire.toComp.terminals[wire.toTerm], `bad to ${wire.id}`);
  const points = wire.computePath();
  for (let i = 1; i < points.length; i++) {
    const dx = Math.abs(points[i].x - points[i - 1].x);
    const dy = Math.abs(points[i].y - points[i - 1].y);
    assert.ok(dx < 0.01 || dy < 0.01, `wire ${wire.id} contains diagonal segment`);
  }
}
console.log(`PASS: built-in preset loads ${simulator.components.length} components and ${simulator.wires.length} orthogonal wires; endpoint schema valid.`);
