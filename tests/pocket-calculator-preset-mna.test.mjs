import assert from 'node:assert/strict';
import { App } from '../js/ui.js';
import { Simulator } from '../js/physics.js';
const sim = new Simulator();
const wb = { width: 1280, height: 720, zoom: 1, panX: 0, panY: 0,
  clearAll() { sim.clear(); }, resetView() {}, onViewChange() {}, select() {} };
const app = Object.create(App.prototype); app.simulator = sim; app.workbench = wb;
app.loadPocketCalculatorDemo();
const calc = sim.components.find(c => c.type === 'calc-mcu');
const tens = sim.components.filter(c => c.type === 'cd4511')[0];
const ones = sim.components.filter(c => c.type === 'cd4511')[1];
const displays = sim.components.filter(c => c.type === '7seg');
function settle() { for (let i = 0; i < 6; i++) sim.step(0.04); }
function tap(label) {
  const button = sim.components.find(c => c.type === 'pushbutton' && c.label === label);
  assert.ok(button, `key ${label} not found`);
  button.onPress(); settle(); button.onRelease(); settle();
}
settle();
tap('7'); tap('+'); tap('8'); tap('='); settle();
assert.equal(calc.displayValue, 15);
assert.equal(calc.displayText, '15');
assert.equal(tens.lastDigit, 1);
assert.equal(ones.lastDigit, 5);
assert.ok(displays.every(d => d.segCurrents.some(i => i > 0.001)));
tap('C'); settle();
assert.equal(calc.displayText, '00');
assert.equal(tens.lastDigit, 0);
assert.equal(ones.lastDigit, 0);
console.log(`PASS: built-in keypad preset electrically computes 7 + 8 = 15 and C clears both displays; current ${sim.status.text}.`);
