import assert from 'node:assert/strict';
import {
  Battery, PushButton, Resistor, PocketCalculatorController,
  CD4511Decoder, SevenSegmentDisplay, COMPONENT_REGISTRY, createComponent,
} from '../js/components.js';
import { Simulator } from '../js/physics.js';
import { Wire } from '../js/wire.js';

assert.ok(COMPONENT_REGISTRY['calc-mcu']);
const factoryChip = createComponent('calc-mcu', 10, 20);
assert.equal(factoryChip.terminals.length, 24);
assert.equal(factoryChip.terminals[0].label, '1:KEY0');
assert.equal(factoryChip.terminals[9].label, '10:KEY9');
assert.equal(factoryChip.terminals[10].label, '11:ADD');
assert.equal(factoryChip.terminals[11].label, '12:SUB');
assert.equal(factoryChip.terminals[12].label, '24:ONES D3');
assert.equal(factoryChip.terminals[20].label, '16:GND');
assert.equal(factoryChip.terminals[21].label, '15:VCC');
assert.equal(factoryChip.terminals[22].label, '14:CLR');
assert.equal(factoryChip.terminals[23].label, '13:EQ');

// Verify stateful key-edge semantics, 2-digit entry, math and clear.
const chip = new PocketCalculatorController(0, 0);
chip.nodes = Array.from({ length: 24 }, (_, i) => i + 1);
const voltage = new Float64Array(40);
voltage[chip.nodes[21]] = 5;
voltage[chip.nodes[20]] = 0;
const logicalInputTerminals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 23, 22];
const pulse = index => {
  voltage[chip.nodes[logicalInputTerminals[index]]] = 5;
  chip.readResult(voltage, () => {});
  // Holding a key high must not repeat its action.
  chip.readResult(voltage, () => {});
  voltage[chip.nodes[logicalInputTerminals[index]]] = 0;
  chip.readResult(voltage, () => {});
};
pulse(7); pulse(10); pulse(8); pulse(12);
assert.equal(chip.displayValue, 15);
assert.equal(chip.displayText, '15');
assert.deepEqual(chip.bcdOutputs(), [1, 0, 0, 0, 1, 0, 1, 0]);
pulse(13);
assert.equal(chip.displayText, '00');
assert.equal(chip.pendingOperator, null);

// End-to-end MNA: 7 + 8 = 15, shown as separate tens and ones digits.
const sim = new Simulator();
const add = c => sim.addComponent(c);
const pt = (x, y) => ({ x, y });
const wire = (a, ta, b, tb, points = []) => sim.addWire(new Wire(a, ta, b, tb, points, '#2563eb'));
const stub = (component, terminal) => { const p = component.terminalPos(terminal), d = component.terminalDir(terminal); return pt(p.x + d.x * 20, p.y + d.y * 20); };
const battery = add(new Battery(0, 1800));
battery.voltage = 5;
const calc = add(new PocketCalculatorController(1100, 650));
const tensDecoder = add(new CD4511Decoder(1800, 500));
const onesDecoder = add(new CD4511Decoder(1800, 1000));
const tensDisplay = add(new SevenSegmentDisplay(2500, 500));
const onesDisplay = add(new SevenSegmentDisplay(2500, 1000));
wire(battery, 1, calc, 21); wire(battery, 0, calc, 20);

const buttonMap = new Map();
const inputTerminal = input => input <= 11 ? input : (input === 12 ? 23 : 22);
function addKey(input, keycap) {
  const y = 200 + input * 90;
  const button = add(new PushButton(260, y));
  button.label = keycap;
  const pullDown = add(new Resistor(500, y, 10000));
  wire(battery, 1, button, 0);
  wire(button, 1, pullDown, 0);
  wire(pullDown, 0, calc, inputTerminal(input));
  wire(pullDown, 1, battery, 0);
  buttonMap.set(input, button);
}
for (const [input, label] of [[7, '7'], [8, '8'], [10, '+'], [12, '='], [13, 'C']]) addKey(input, label);

for (const decoder of [tensDecoder, onesDecoder]) {
  wire(battery, 1, decoder, 8); // VCC
  wire(battery, 0, decoder, 7); // GND
  wire(battery, 1, decoder, 2); // LT inactive
  wire(battery, 1, decoder, 3); // BI inactive
  wire(battery, 0, decoder, 4); // LE low = transparent
}
const decoderInputs = [6, 0, 1, 5];
const tensOutputs = [19, 18, 17, 16];
const onesOutputs = [15, 14, 13, 12];
for (let bit = 0; bit < 4; bit++) {
  wire(calc, tensOutputs[bit], tensDecoder, decoderInputs[bit]);
  wire(calc, onesOutputs[bit], onesDecoder, decoderInputs[bit]);
}
wire(battery, 0, tensDisplay, 7);
wire(battery, 0, onesDisplay, 7);
const decOutputs = [11, 12, 13, 14, 15, 9, 10];
for (const [pairIndex, pair] of [[tensDecoder, tensDisplay], [onesDecoder, onesDisplay]].entries()) {
  const [decoder, display] = pair;
  for (let segment = 0; segment < 7; segment++) {
    const resistorY = 250 + pairIndex * 650 + segment * 50;
    const resistor = add(new Resistor(2200, resistorY, 330));
    wire(decoder, decOutputs[segment], resistor, 0);
    const sourceStub = stub(resistor, 1);
    const targetStub = stub(display, segment);
    const laneX = 2300 + segment * 20;
    wire(resistor, 1, display, segment,
      [sourceStub, pt(laneX, sourceStub.y), pt(laneX, targetStub.y), targetStub]);
  }
}

function settle(seconds = 0.05) {
  for (let i = 0; i < 5; i++) sim.step(seconds);
}
function tap(input) {
  const button = buttonMap.get(input);
  assert.ok(button, `missing key ${input}`);
  button.onPress(); settle(); button.onRelease(); settle();
}
settle(0.05);
tap(7); tap(10); tap(8); tap(12);
assert.equal(calc.displayText, '15');
assert.equal(tensDecoder.lastDigit, 1);
assert.equal(onesDecoder.lastDigit, 5);
assert.ok(tensDisplay.segCurrents[1] > 0.001 && tensDisplay.segCurrents[2] > 0.001);
assert.ok(onesDisplay.segCurrents[0] > 0.001 && onesDisplay.segCurrents[2] > 0.001);
tap(13);
settle(0.05);
assert.equal(calc.displayText, '00');
assert.equal(tensDecoder.lastDigit, 0);
assert.equal(onesDecoder.lastDigit, 0);

// Negative subtraction and oversized addition are clamped to the 00..99 range.
const edge = new PocketCalculatorController(0, 0);
edge.displayValue = 20; edge.entryText = '20'; edge.chooseOperator('-');
edge.entryText = '45'; edge.awaitingSecondOperand = false; edge.calculateResult();
assert.equal(edge.displayValue, 0);
edge.displayValue = 99; edge.entryText = '99'; edge.chooseOperator('+');
edge.entryText = '99'; edge.awaitingSecondOperand = false; edge.calculateResult();
assert.equal(edge.displayValue, 99);

console.log('PASS: 24-pin CALC-MCU; edge-triggered keypad; 7 + 8 = 15 via MNA; dual CD4511 displays; clear and clamp behavior.');
