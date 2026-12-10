import assert from 'node:assert/strict';
import {
  Battery, Switch, Resistor, PushButton,
  AdderSubtractor74LS83, CD4511Decoder, SevenSegmentDisplay,
  COMPONENT_REGISTRY, createComponent,
} from '../js/components.js';
import { Simulator } from '../js/physics.js';
import { Wire } from '../js/wire.js';

// Exhaustively verify the modeled 4-bit ALU result and carry/borrow state.
const alu = new AdderSubtractor74LS83(0, 0);
alu.nodes = Array.from({ length: 16 }, (_, i) => i + 1);
for (let subtract = 0; subtract <= 1; subtract++) {
  for (let A = 0; A < 16; A++) {
    for (let B = 0; B < 16; B++) {
      const v = new Float64Array(32);
      v[alu.nodes[4]] = 5;
      const set = (terminal, bit) => { v[alu.nodes[terminal]] = bit ? 5 : 0; };
      set(14, A & 1); set(7, A >> 1 & 1); set(2, A >> 2 & 1); set(0, A >> 3 & 1);
      set(13, B & 1); set(6, B >> 1 & 1); set(3, B >> 2 & 1); set(8, B >> 3 & 1);
      set(11, subtract);
      const raw = subtract ? A + ((~B) & 0x0f) + 1 : A + B;
      const result = alu.evaluate(v);
      assert.equal(result.result, raw & 0x0f);
      assert.equal(result.carry, (raw >> 4) & 1);
    }
  }
}

// Verify the CD4511 segment map for BCD 0 through 9.
const decoder = new CD4511Decoder(0, 0);
decoder.nodes = Array.from({ length: 16 }, (_, i) => i + 1);
const digits = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
for (let digit = 0; digit <= 9; digit++) {
  const v = new Float64Array(32);
  v[decoder.nodes[8]] = 5;
  const set = (terminal, bit) => { v[decoder.nodes[terminal]] = bit ? 5 : 0; };
  set(5, digit >> 3 & 1); set(1, digit >> 2 & 1); set(0, digit >> 1 & 1); set(6, digit & 1);
  set(4, 0); set(3, 1); set(2, 1); // LE transparent, BI/LT inactive
  const state = decoder.getSegmentState(decoder.readInputs(v));
  assert.deepEqual(state.segments, ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(s => digits[digit].includes(s) ? 1 : 0));
}

// Check new factory IDs and editable button/switch serialization.
for (const type of ['cd4511', '74ls83', 'pushbutton']) assert.ok(COMPONENT_REGISTRY[type]);
const button = createComponent('pushbutton', 0, 0);
button.label = '='; button.key = 'Enter';
const restoredButton = createComponent('pushbutton', 0, 0);
restoredButton.deserializeProps(button.serializeProps());
assert.equal(restoredButton.label, '=');
assert.equal(restoredButton.key, 'Enter');
button.onPress(); assert.equal(button.pressed, true);
button.onRelease(); assert.equal(button.pressed, false);
const switch1 = new Switch(0, 0); switch1.label = 'A0';
const switch2 = new Switch(0, 0); switch2.deserializeProps(switch1.serializeProps());
assert.equal(switch2.label, 'A0');

// Full MNA integration: A=5, B=3, ADD mode -> 8 on the 7-segment display.
const sim = new Simulator();
const add = c => sim.addComponent(c);
const wire = (a, ta, b, tb) => sim.addWire(new Wire(a, ta, b, tb, [], '#2563eb'));
const battery = add(new Battery(0, 1000)); battery.voltage = 5;
const liveALU = add(new AdderSubtractor74LS83(500, 400));
const liveDecoder = add(new CD4511Decoder(1000, 400));
const display = add(new SevenSegmentDisplay(1500, 400));
const aBits = [0, 1, 0, 1]; // A3..A0 = 0101
const bBits = [0, 0, 1, 1]; // B3..B0 = 0011
for (let bit = 0; bit < 4; bit++) {
  for (const bank of ['A', 'B']) {
    const on = (bank === 'A' ? aBits : bBits)[bit];
    const x = bank === 'A' ? 100 : 250;
    const sw = add(new Switch(x, 200 + bit * 100)); sw.closed = Boolean(on);
    const pull = add(new Resistor(x + 200, 200 + bit * 100, 10000));
    wire(battery, 1, sw, 0); wire(sw, 1, pull, 0); wire(pull, 1, battery, 0);
    wire(sw, 1, liveALU, (bank === 'A' ? [0, 2, 7, 14] : [8, 3, 6, 13])[bit]);
  }
}
const subSwitch = add(new Switch(350, 700));
const subPull = add(new Resistor(550, 700, 10000));
wire(battery, 1, subSwitch, 0); wire(subSwitch, 1, subPull, 0); wire(subPull, 1, battery, 0);
wire(subSwitch, 1, liveALU, 11);
wire(battery, 1, liveALU, 4); wire(battery, 0, liveALU, 12);
wire(battery, 1, liveDecoder, 8); wire(battery, 0, liveDecoder, 7);
wire(battery, 1, liveDecoder, 3); wire(battery, 1, liveDecoder, 2); wire(battery, 0, liveDecoder, 4);
for (let bit = 0; bit < 4; bit++) wire(liveALU, [15, 5, 1, 9][bit], liveDecoder, [6, 0, 1, 5][bit]);
wire(battery, 0, display, 7);
for (let segment = 0; segment < 7; segment++) {
  const resistor = add(new Resistor(1250, 250 + segment * 50, 330));
  wire(liveDecoder, [11, 12, 13, 14, 15, 9, 10][segment], resistor, 0);
  wire(resistor, 1, display, segment);
}
for (let frame = 0; frame < 120; frame++) sim.step(1 / 60);
assert.equal(liveALU.lastResult, 8);
assert.equal(liveDecoder.lastDigit, 8);
assert.ok(Array.from(display.segCurrents).every(current => current > 0.001));

console.log('PASS: 512 ALU cases; 10 CD4511 patterns; button/switch serialization; full MNA 5 + 3 = 8 display.');
