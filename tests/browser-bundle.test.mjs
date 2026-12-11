import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.bundle.js', import.meta.url), 'utf8');
const listeners = [];
const context = vm.createContext({
  window: { addEventListener: (name, callback) => listeners.push({ name, callback }) },
  document: {},
  console,
  Math,
  Map,
  Set,
  Float64Array,
  Uint8Array,
  Array,
  Object,
  Number,
  String,
  Boolean,
  Date,
  JSON,
  Promise,
  Error,
});

assert.doesNotMatch(source, /^\s*(?:import|export)\s/m, 'browser bundle must not contain ESM declarations');
assert.doesNotMatch(source, /from\s+['"]\.\//, 'browser bundle must not rely on relative module imports');
vm.runInContext(source, context, { filename: 'app.bundle.js' });
assert.ok(listeners.some(listener => listener.name === 'DOMContentLoaded'), 'bundle registers the app startup callback');
console.log('PASS: self-contained classic-script browser bundle evaluates without ESM imports.');
