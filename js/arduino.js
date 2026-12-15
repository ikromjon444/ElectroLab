/*
 * Arduino Uno R3 board component.
 * The class is created through a factory so components.js can supply its base
 * Component class without a circular ESM dependency.
 * Electrical behaviour is a simulation model, not a hardware safety rating.
 */
import { clamp, roundRect, drawText, metalGradient } from './config.js';
import { fx } from './fx.js';

const TOP_PINS = [
  'SCL', 'SDA', 'AREF', 'GND',
  'D13', 'D12', 'D11~', 'D10~', 'D9~', 'D8', 'D7', 'D6~', 'D5~', 'D4', 'D3~', 'D2', 'TX·D1', 'RX·D0',
];
const BOTTOM_PINS = [
  'IOREF', 'RESET', '3.3V', '5V', 'GND', 'GND', 'VIN',
  'A0', 'A1', 'A2', 'A3', 'A4', 'A5',
];
const DIGITAL_TERMINAL = [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4];
const ANALOG_TERMINAL = [25, 26, 27, 28, 29, 30];
const IO_TERMINALS = [...DIGITAL_TERMINAL, ...ANALOG_TERMINAL, 0, 1, 2, 19, 20];
const MODES = new Set(['INPUT', 'INPUT_PULLUP', 'OUTPUT']);
const PWM_PINS = new Set([3, 5, 6, 9, 10, 11]);
const UPLOAD_SECONDS = 0.7;
const SERIAL_LIMIT = 12000;
const STATEMENTS_PER_STEP = 1500;
const GOLD = '#d7a84a';
const SILK = '#ffffff';
const PCB = { base: '#00878F', edge: '#006D75', light: '#00A3AC' };

// Silkscreen text only. TOP_PINS / BOTTOM_PINS still define electrical pin names.
const TOP_SILK = [
  'SCL', 'SDA', 'AREF', 'GND',
  '13', '12', '~11', '~10', '~9', '8', '7', '~6', '~5', '4', '~3', '2', 'TX►1', 'RX◄0',
];
const BOTTOM_SILK = BOTTOM_PINS.map(label => label === '3.3V' ? '3V3' : label);

// Visual layout in board-local coordinates; also used by hitboxes and effects.
const ATMEGA = { x: 36, y: 50 };
const RESET_BTN = { x: -173, y: -97 };
const USB_Y = -37;
const RESET_HIT = { x0: -190, y0: -114, x1: -156, y1: -68 };
const USB_HIT = { x0: -278, y0: -66, x1: -148, y1: -8 };
const inRect = (p, r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;

/** Board outline with the stepped right-hand edge. */
const OUTLINE = [
  [-190, -166], [166, -166], [176, -156], [176, -116], [190, -102],
  [190, 106], [176, 120], [176, 156], [166, 166], [-190, 166],
];
function boardPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(-190, 0);
  OUTLINE.forEach(([x, y], i) => {
    const next = OUTLINE[(i + 1) % OUTLINE.length];
    ctx.arcTo(x, y, next[0], next[1], 5);
  });
  ctx.closePath();
}

function box(ctx, x, y, w, h, r, fill, stroke, lineWidth = 1) {
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function dot(ctx, x, y, r, fill) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
}

function silkLine(ctx, points, width = 1.6) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = SILK; ctx.lineWidth = width; ctx.stroke();
}

/* ====================== Arduino C++ subset compiler ======================
 * The sketch is compiled to a tree of JavaScript closures (no eval), so code
 * arriving through a shared link can only reach the board API below.
 * Statements are generators: delay() yields without blocking the UI.
 */
export const DEFAULT_SKETCH = `// Blink: the on-board "L" LED is wired to pin 13
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

export const SKETCH_EXAMPLES = {
  'Blink': DEFAULT_SKETCH,
  'Button + LED': `// Wire a push button between D2 and GND.
// INPUT_PULLUP means the pin reads LOW while the button is pressed.
const int BUTTON = 2;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    digitalWrite(LED_BUILTIN, HIGH);
  } else {
    digitalWrite(LED_BUILTIN, LOW);
  }
}
`,
  'Potentiometer Analog Read': `// Potentiometer ends to 5V and GND, wiper to A0.
void setup() {
  Serial.begin(9600);
}

void loop() {
  int raw = analogRead(A0);
  float volts = raw * 5.0 / 1023.0;
  Serial.print("A0 = ");
  Serial.print(raw);
  Serial.print("  ->  ");
  Serial.print(volts);
  Serial.println(" V");
  delay(500);
}
`,
  'PWM Fade': `// LED + 220 ohm resistor from D9 (PWM) to GND.
const int LED = 9;
int level = 0;
int step = 5;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  analogWrite(LED, level);
  level = level + step;
  if (level <= 0 || level >= 255) {
    step = -step;
  }
  delay(30);
}
`,
  'Serial Hello': `unsigned long count = 0;

void setup() {
  Serial.begin(9600);
  Serial.println("Hello from CircuitLab!");
}

void loop() {
  count++;
  Serial.print("Tick ");
  Serial.print(count);
  Serial.print(" at ms ");
  Serial.println(millis());
  delay(1000);
}
`,
};

export class SketchError extends Error {
  constructor(line, message) { super(message); this.line = line; }
}
const fail = (line, message) => { throw new SketchError(line, message); };

const PUNCT = ['<<=', '>>=', '++', '--', '&&', '||', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=',
  '&=', '|=', '^=', '<<', '>>', '+', '-', '*', '/', '%', '=', '<', '>', '!', '~', '&', '|', '^',
  '?', ':', ';', ',', '.', '(', ')', '{', '}', '[', ']'];
const ESCAPES = Object.assign(Object.create(null), { n: '\n', t: '\t', r: '\r', 0: '\0', '\\': '\\', '"': '"', "'": "'" });

function tokenize(source, firstLine = 1) {
  const out = [];
  const macros = new Map();
  let i = 0, line = firstLine;
  const sticky = re => { re.lastIndex = i; return re.exec(source); };
  const push = (type, value, extra) => out.push({ type, value, line, ...extra });
  while (i < source.length) {
    const c = source[i];
    let m;
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (source.startsWith('//', i)) { while (i < source.length && source[i] !== '\n') i++; continue; }
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) fail(line, 'unterminated /* comment');
      line += source.slice(i, end).split('\n').length - 1;
      i = end + 2; continue;
    }
    if (c === '#') {
      let end = source.indexOf('\n', i);
      if (end < 0) end = source.length;
      const text = source.slice(i, end).replace(/\/\/.*$|\/\*.*?\*\//g, '');
      const def = /^#\s*define\s+([A-Za-z_]\w*)(\()?\s*(.*?)\s*$/.exec(text);
      if (!def) fail(line, /^#\s*include/.test(text) ? '#include libraries are not supported in this simulator' : 'only #define is supported');
      if (def[2]) fail(line, 'function-like #define is not supported');
      if (def[3].endsWith(';')) fail(line, `#define ${def[1]} must not end with ';'`);
      macros.set(def[1], tokenize(def[3], line).filter(t => t.type !== 'eof'));
      i = end; continue;
    }
    if ((m = sticky(/(0[xX][0-9a-fA-F]+|0[bB][01]+|(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)([uUlLfF]*)/y))) {
      const body = m[1], suffix = m[4].toLowerCase();
      const isFloat = !/^0[xXbB]/.test(body) && (/[.eE]/.test(body) || suffix.includes('f'));
      push('num', Number(body), { float: isFloat, suffix });
      i += m[0].length;
      if (/\w/.test(source[i] || '')) fail(line, `invalid number "${m[0]}${source[i]}"`);
      continue;
    }
    if ((m = sticky(/[A-Za-z_]\w*/y))) { push('id', m[0]); i += m[0].length; continue; }
    if (c === '"' || c === "'") {
      let text = '';
      for (i++; source[i] !== c; i++) {
        if (i >= source.length || source[i] === '\n') fail(line, `missing closing ${c}`);
        if (source[i] === '\\') text += ESCAPES[source[++i]] ?? source[i];
        else text += source[i];
      }
      i++;
      if (c === "'" && text.length !== 1) fail(line, 'a char literal holds exactly one character');
      push(c === '"' ? 'str' : 'chr', text);
      continue;
    }
    const p = PUNCT.find(op => source.startsWith(op, i));
    if (!p) fail(line, `unexpected character "${c}"`);
    push('punct', p); i += p.length;
  }
  // Object-like macro expansion, keeping the line number of the point of use.
  const expanded = [];
  const expand = (token, seen) => {
    const body = token.type === 'id' && !seen.has(token.value) && macros.get(token.value);
    if (!body) { expanded.push(token); if (expanded.length > 20000) fail(token.line, 'sketch is too large'); return; }
    const next = new Set(seen).add(token.value);
    body.forEach(t => expand({ ...t, line: token.line }, next));
  };
  out.forEach(t => expand(t, new Set()));
  expanded.push({ type: 'eof', value: 'end of sketch', line });
  return expanded;
}

const TYPE_WORDS = new Set(['void', 'bool', 'boolean', 'char', 'byte', 'int', 'long', 'short', 'float', 'double',
  'unsigned', 'signed', 'const', 'static', 'volatile', 'word', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t']);
const NAMED_TYPES = Object.assign(Object.create(null), { void: 'void', bool: 'bool', boolean: 'bool', char: 'char', byte: 'byte', int: 'int', short: 'int',
  long: 'long', float: 'float', double: 'float', word: 'uint', uint8_t: 'byte', int8_t: 'char', uint16_t: 'uint',
  int16_t: 'int', uint32_t: 'ulong', int32_t: 'long' });
const CONVERT = Object.assign(Object.create(null), {
  void: () => 0,
  bool: v => (v ? 1 : 0),
  char: v => (v << 24) >> 24,
  byte: v => v & 0xff,
  int: v => (v << 16) >> 16,
  uint: v => v & 0xffff,
  long: v => v | 0,
  ulong: v => v >>> 0,
  float: v => Math.fround(v),
  string: v => v,
});
const CONSTANTS = Object.assign(Object.create(null), {
  HIGH: ['int', 1], LOW: ['int', 0], INPUT: ['int', 0], OUTPUT: ['int', 1], INPUT_PULLUP: ['int', 2],
  LED_BUILTIN: ['int', 13], true: ['bool', 1], false: ['bool', 0], PI: ['float', Math.PI],
  A0: ['int', 14], A1: ['int', 15], A2: ['int', 16], A3: ['int', 17], A4: ['int', 18], A5: ['int', 19],
  DEC: ['int', 10], HEX: ['int', 16], OCT: ['int', 8], BIN: ['int', 2],
});
// name: [minArgs, maxArgs, returnType]
const BUILTINS = Object.assign(Object.create(null), {
  pinMode: [2, 2, 'void'], digitalWrite: [2, 2, 'void'], digitalRead: [1, 1, 'int'],
  analogRead: [1, 1, 'int'], analogWrite: [2, 2, 'void'], delay: [1, 1, 'void'], delayMicroseconds: [1, 1, 'void'],
  millis: [0, 0, 'ulong'], micros: [0, 0, 'ulong'], map: [5, 5, 'long'], constrain: [3, 3, null],
  min: [2, 2, null], max: [2, 2, null], abs: [1, 1, null], sqrt: [1, 1, 'float'], pow: [2, 2, 'float'],
  random: [1, 2, 'long'], randomSeed: [1, 1, 'void'],
  'Serial.begin': [1, 1, 'void'], 'Serial.print': [1, 2, 'void'], 'Serial.println': [0, 2, 'void'],
});
const PRECEDENCE = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
const OPERATORS = Object.assign(Object.create(null), {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b,
  '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b),
  '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b), '&': (a, b) => a & b, '|': (a, b) => a | b,
  '^': (a, b) => a ^ b, '<<': (a, b) => a << b, '>>': (a, b) => a >> b,
});
const COMPARE = new Set(['==', '!=', '<', '>', '<=', '>=']);
const INTEGER_ONLY = new Set(['%', '&', '|', '^', '<<', '>>']);

function promote(a, b) {
  for (const t of ['float', 'ulong', 'long', 'uint']) if (a === t || b === t) return t;
  return 'int';
}

function combine(op, a, b, line) {
  if (a.t === 'string' || b.t === 'string') fail(line, `operator '${op}' cannot be used on text`);
  if (a.t === 'void' || b.t === 'void') fail(line, 'a void function has no value');
  const wide = op === '<<' || op === '>>' ? promote(a.t, 'int') : promote(a.t, b.t);
  if (INTEGER_ONLY.has(op) && (a.t === 'float' || b.t === 'float')) fail(line, `operator '${op}' needs whole numbers`);
  const cast = CONVERT[wide];
  const t = COMPARE.has(op) ? 'bool' : wide;
  const is32 = wide === 'long' || wide === 'ulong';
  const apply = (x, y) => {
    if (op !== '<<' && op !== '>>') { x = cast(x); y = cast(y); }
    if ((op === '/' || op === '%') && y === 0 && wide !== 'float') fail(line, 'division by zero');
    if (op === '*' && is32) return cast(Math.imul(x, y));
    if (op === '>>' && (wide === 'ulong' || wide === 'uint')) return x >>> y;
    const r = OPERATORS[op](x, y);
    if (COMPARE.has(op)) return r;
    return cast(wide === 'float' ? r : Math.trunc(r));
  };
  return {
    t,
    k: a.k !== undefined && b.k !== undefined && !((op === '/' || op === '%') && !b.k) ? apply(a.k, b.k) : undefined,
    *f(env) { return apply(yield* a.f(env), yield* b.f(env)); },
  };
}

const literal = (t, value) => ({ t, k: value, *f() { return value; } });

/** Compile source into { instantiate(io) } or throw SketchError. */
export function compileSketch(source) {
  if (source.length > 30000) fail(1, 'sketch is too large (30 000 character limit)');
  const tokens = tokenize(source);
  let pos = 0, nesting = 0;
  const peek = (n = 0) => tokens[Math.min(pos + n, tokens.length - 1)];
  const next = () => tokens[Math.min(pos++, tokens.length - 1)];
  const is = (value, n = 0) => (peek(n).type === 'punct' || peek(n).type === 'id') && peek(n).value === value;
  const accept = value => (is(value) ? next() : null);
  const expect = value => {
    if (is(value)) return next();
    // A missing ';' or ')' belongs to the line of the last token before it.
    const line = [';', ')', ']'].includes(value) && pos > 0 ? tokens[pos - 1].line : peek().line;
    return fail(line, `expected '${value}' ${value === ';' ? 'after' : 'but found'} '${value === ';' ? tokens[pos - 1]?.value : peek().value}'`);
  };
  const identifier = () => {
    const t = next();
    if (t.type !== 'id' || TYPE_WORDS.has(t.value)) fail(t.line, `expected a name but found '${t.value}'`);
    return t;
  };
  const startsType = (n = 0) => peek(n).type === 'id' && TYPE_WORDS.has(peek(n).value);

  const functions = new Map();
  let globalCount = 0;
  const globals = new Map();
  let scopes = [globals];
  let fn = null; // { type, locals }
  let loopDepth = 0;

  function parseType() {
    let isConst = false, isStatic = false, unsigned = false, signed = false, base = null;
    const line = peek().line;
    while (startsType()) {
      const word = next().value;
      if (word === 'const') isConst = true;
      else if (word === 'static') isStatic = true;
      else if (word === 'unsigned') unsigned = true;
      else if (word === 'signed') signed = true;
      else if (word === 'volatile') continue;
      else if (base === 'long' && word === 'int') continue;
      else if (base) fail(line, `'${word}' cannot follow '${base}'`);
      else base = NAMED_TYPES[word];
    }
    if (!base && (unsigned || signed)) base = 'int';
    if (!base) fail(line, 'missing a type name');
    if (unsigned) base = { int: 'uint', long: 'ulong', char: 'byte' }[base] || base;
    return { type: base, isConst, isStatic };
  }

  const lookup = name => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
    return null;
  };

  function declare(nameToken, info) {
    const scope = scopes[scopes.length - 1];
    const name = nameToken.value;
    if (scope.has(name)) fail(nameToken.line, `'${name}' is already declared`);
    if (name in CONSTANTS || name in BUILTINS || name === 'Serial' || (scope === globals && functions.has(name))) {
      fail(nameToken.line, `'${name}' is a reserved name`);
    }
    const global = !fn || info.isStatic;
    const symbol = { ...info, global, slot: global ? globalCount++ : fn.locals++ };
    scope.set(name, symbol);
    return symbol;
  }

  const store = (env, s) => (s.global ? env.g : env.l);

  function reference(token) {
    const name = token.value;
    const s = lookup(name);
    if (!s) {
      if (Object.hasOwn(CONSTANTS, name)) return literal(...CONSTANTS[name]);
      fail(token.line, `'${name}' was not declared in this scope`);
    }
    if (s.size !== undefined) {
      if (!is('[')) fail(token.line, `'${name}' is an array and needs an index`);
      next();
      const index = expression();
      expect(']');
      const at = function* (env) {
        const i = yield* index.f(env);
        if (!Number.isInteger(i) || i < 0 || i >= s.size) fail(token.line, `index ${i} is outside array '${name}' (size ${s.size})`);
        return i;
      };
      return {
        t: s.type,
        lv: s.isConst ? null : function* (env) {
          const i = yield* at(env);
          const array = store(env, s)[s.slot];
          return { get: () => array[i], set: v => (array[i] = CONVERT[s.type](v)) };
        },
        name,
        *f(env) { const i = yield* at(env); return store(env, s)[s.slot][i]; },
      };
    }
    return {
      t: s.type,
      name,
      k: s.k,
      lv: s.isConst ? null : function* (env) {
        const frame = store(env, s);
        return { get: () => frame[s.slot], set: v => (frame[s.slot] = CONVERT[s.type](v)) };
      },
      *f(env) { return store(env, s)[s.slot]; },
    };
  }

  function assignable(node, line) {
    if (!node.lv) fail(line, node.name ? `cannot change read-only value '${node.name}'` : 'the left side cannot be assigned to');
    return node;
  }

  function step(target, delta, prefix, line) {
    assignable(target, line);
    return {
      t: target.t,
      *f(env) {
        const ref = yield* target.lv(env);
        const old = ref.get();
        const now = ref.set(old + delta);
        return prefix ? now : old;
      },
    };
  }

  function callArguments() {
    expect('(');
    const args = [];
    if (!accept(')')) {
      do args.push(expression()); while (accept(','));
      expect(')');
    }
    return args;
  }

  function call(token, name) {
    const args = callArguments();
    const count = (min, max) => {
      if (args.length < min || args.length > max) {
        fail(token.line, `'${name}' expects ${min === max ? min : `${min} to ${max}`} argument(s), got ${args.length}`);
      }
    };
    const user = functions.get(name);
    if (user) {
      count(user.params, user.params);
      return {
        t: user.type,
        *f(env) {
          const values = [];
          for (const a of args) values.push(yield* a.f(env));
          if (env.depth >= 40) fail(token.line, `'${name}' recursed too deeply`);
          const local = [];
          user.paramTypes.forEach((t, i) => { local[i] = CONVERT[t](values[i]); });
          const result = yield* user.body({ g: env.g, l: local, io: env.io, depth: env.depth + 1 });
          return result?.kind === 'return' ? CONVERT[user.type](result.value) : 0;
        },
      };
    }
    if (!Object.hasOwn(BUILTINS, name)) fail(token.line, `'${name}' is not a supported function`);
    const [min, max, type] = BUILTINS[name];
    count(min, max);
    if (args.some(a => a.t === 'void')) fail(token.line, 'a void function has no value');
    if (args.some(a => a.t === 'string') && !name.startsWith('Serial.print')) fail(token.line, `'${name}' needs a number, not text`);
    const t = type || args.map(a => a.t).reduce(promote, 'int');
    const types = args.map(a => a.t);
    return {
      t,
      *f(env) {
        const v = [];
        for (const a of args) v.push(yield* a.f(env));
        return CONVERT[t](yield* env.io.call(name, v, types, token.line));
      },
    };
  }

  function primary() {
    const t = next();
    if (t.type === 'num') {
      if (t.float) return literal('float', t.value);
      const u = t.suffix.includes('u'), l = t.suffix.includes('l');
      const type = u ? (l || t.value > 0xffff ? 'ulong' : 'uint') : (l || t.value > 0x7fff ? 'long' : 'int');
      return literal(type, CONVERT[type](t.value));
    }
    if (t.type === 'chr') return literal('char', t.value.charCodeAt(0));
    if (t.type === 'str') {
      let text = t.value;
      while (peek().type === 'str') text += next().value;
      return literal('string', text);
    }
    if (t.type === 'punct' && t.value === '(') {
      const inner = expression();
      expect(')');
      return inner;
    }
    if (t.type === 'id') {
      if (NAMED_TYPES[t.value] && is('(')) { // functional cast: int(x)
        next();
        const inner = expression();
        expect(')');
        return cast(NAMED_TYPES[t.value], inner);
      }
      if (t.value === 'F' && is('(')) { next(); const inner = expression(); expect(')'); return inner; }
      if (t.value === 'Serial') {
        if (!accept('.')) fail(t.line, "expected '.' after Serial");
        const method = identifier().value;
        if (!Object.hasOwn(BUILTINS, `Serial.${method}`)) fail(t.line, `Serial.${method}() is not supported`);
        return call(t, `Serial.${method}`);
      }
      if (is('(')) return call(t, t.value);
      if (!TYPE_WORDS.has(t.value)) return reference(t);
    }
    return fail(t.line, `unexpected '${t.value}'`);
  }

  const cast = (type, a) => ({
    t: type,
    k: a.k === undefined ? undefined : CONVERT[type](type === 'float' ? a.k : Math.trunc(a.k)),
    *f(env) { const v = yield* a.f(env); return CONVERT[type](type === 'float' || type === 'bool' ? v : Math.trunc(v)); },
  });

  function postfix() {
    let node = primary();
    while (is('++') || is('--')) {
      const op = next();
      node = step(node, op.value === '++' ? 1 : -1, false, op.line);
    }
    return node;
  }

  function unary() {
    const t = peek();
    if (++nesting > 200) fail(t.line, 'expression is nested too deeply');
    let node;
    if (is('++') || is('--')) { next(); node = step(unary(), t.value === '++' ? 1 : -1, true, t.line); }
    else if (is('-') || is('+') || is('!') || is('~')) {
      next();
      const a = unary();
      if (a.t === 'string' || a.t === 'void') fail(t.line, `operator '${t.value}' needs a number`);
      const type = t.value === '!' ? 'bool' : promote(a.t, 'int');
      const op = { '-': v => CONVERT[type](-v), '+': v => v, '!': v => +!v, '~': v => CONVERT[type](~v) }[t.value];
      node = { t: type, k: a.k === undefined ? undefined : op(a.k), *f(env) { return op(yield* a.f(env)); } };
    } else if (is('(') && startsType(1)) {
      next();
      const { type } = parseType();
      expect(')');
      node = cast(type, unary());
    } else node = postfix();
    nesting--;
    return node;
  }

  function binary(level) {
    if (level === PRECEDENCE.length) return unary();
    let left = binary(level + 1);
    let chain = 0;
    while (peek().type === 'punct' && PRECEDENCE[level].includes(peek().value)) {
      const op = next();
      if (++chain > 200) fail(op.line, 'expression is too long');
      const right = binary(level + 1);
      if (op.value === '&&' || op.value === '||') {
        const a = left, and = op.value === '&&';
        left = { t: 'bool', *f(env) {
          const x = !!(yield* a.f(env));
          if (x !== and) return +x;
          return +!!(yield* right.f(env));
        } };
      } else left = combine(op.value, left, right, op.line);
    }
    return left;
  }

  function expression() {
    let node = binary(0);
    if (accept('?')) {
      const test = node, a = expression();
      expect(':');
      const b = expression();
      return { t: a.t === b.t ? a.t : promote(a.t, b.t), *f(env) { return (yield* test.f(env)) ? yield* a.f(env) : yield* b.f(env); } };
    }
    const t = peek();
    if (t.type === 'punct' && (t.value === '=' || /^([-+*/%&|^]|<<|>>)=$/.test(t.value))) {
      next();
      const target = assignable(node, t.line);
      const value = expression();
      if (value.t === 'string' || value.t === 'void') fail(t.line, 'only a number can be stored in a variable');
      const op = t.value.slice(0, -1);
      const math = op ? combine(op, { t: target.t, *f(env) { return env.hold; } }, { t: value.t, *f(env) { return env.rhs; } }, t.line) : null;
      return {
        t: target.t,
        *f(env) {
          const v = yield* value.f(env);
          const ref = yield* target.lv(env);
          if (!math) return ref.set(value.t === 'float' && target.t !== 'float' ? Math.trunc(v) : v);
          env.hold = ref.get(); env.rhs = v;
          const r = yield* math.f(env);
          return ref.set(target.t === 'float' ? r : Math.trunc(r));
        },
      };
    }
    return node;
  }

  /* ---- statements: each yields; a returned object signals break/continue/return ---- */
  function declaration() {
    const { type, isConst, isStatic } = parseType();
    if (type === 'void') fail(peek().line, "a variable cannot be 'void'");
    const inits = [];
    do {
      const name = identifier();
      let size, list = null, init = null;
      if (accept('[')) {
        if (!is(']')) {
          const n = expression();
          if (n.k === undefined || n.k < 1 || n.k > 256) fail(name.line, 'array size must be a constant from 1 to 256');
          size = n.k;
        }
        expect(']');
        if (accept('=')) {
          expect('{');
          list = [];
          while (!accept('}')) { list.push(expression()); if (!accept(',')) { expect('}'); break; } }
          if (size !== undefined && list.length > size) fail(name.line, 'too many values for this array');
          size ??= list.length;
        }
        if (!size || size > 256) fail(name.line, 'array needs a size from 1 to 256');
      } else if (accept('=')) {
        init = expression();
        if (init.t === 'string' || init.t === 'void') fail(name.line, 'only a number can be stored in a variable (String is not supported)');
      } else if (isConst) fail(name.line, `const '${name.value}' needs a value`);
      const fixed = (v, from) => CONVERT[type](from === 'float' && type !== 'float' ? Math.trunc(v) : v);
      const k = isConst && init?.k !== undefined ? fixed(init.k, init.t) : undefined;
      const s = declare(name, { type, isConst, isStatic, size, k });
      inits.push(function* (env) {
        const frame = store(env, s);
        if (s.isStatic && frame[s.slot] !== undefined) return;
        if (size !== undefined) {
          const array = new Array(size).fill(0);
          for (let i = 0; i < (list?.length || 0); i++) array[i] = fixed(yield* list[i].f(env), list[i].t);
          frame[s.slot] = array;
        } else frame[s.slot] = init ? fixed(yield* init.f(env), init.t) : 0;
      });
    } while (accept(','));
    expect(';');
    return function* (env) { for (const i of inits) yield* i(env); };
  }

  const condition = () => {
    expect('(');
    const c = expression();
    if (c.t === 'void' || c.t === 'string') fail(peek().line, 'the condition must be a number or comparison');
    expect(')');
    return c;
  };

  function* tick(env) { if (--env.io.budget <= 0) yield { budget: true }; }

  function scoped(parse) {
    scopes.push(new Map());
    const result = parse();
    scopes.pop();
    return result;
  }

  function block() {
    expect('{');
    return scoped(() => {
      const list = [];
      while (!accept('}')) {
        if (peek().type === 'eof') fail(peek().line, "missing '}' at the end of the sketch");
        list.push(statement());
      }
      return function* (env) {
        for (const s of list) {
          const signal = yield* s(env);
          if (signal) return signal;
        }
      };
    });
  }

  function loopBody() {
    loopDepth++;
    const body = scoped(statement);
    loopDepth--;
    return body;
  }

  const makeLoop = (test, body, update, testFirst) => function* (env) {
    let first = !testFirst;
    for (;;) {
      yield* tick(env);
      if (!first && test && !(yield* test.f(env))) return;
      first = false;
      const signal = yield* body(env);
      if (signal?.kind === 'break') return;
      if (signal?.kind === 'return') return signal;
      if (update) yield* update.f(env);
    }
  };

  function statement() {
    const t = peek();
    if (++nesting > 200) fail(t.line, 'code is nested too deeply');
    const s = statementBody(t);
    nesting--;
    return s;
  }

  function statementBody(t) {
    if (is('{')) return block();
    if (startsType() && !is('(', 1)) return declaration();
    if (accept(';')) return function* () {};
    if (accept('if')) {
      const test = condition();
      const yes = scoped(statement);
      const no = accept('else') ? scoped(statement) : null;
      return function* (env) {
        yield* tick(env);
        if (yield* test.f(env)) return yield* yes(env);
        if (no) return yield* no(env);
      };
    }
    if (accept('while')) { const test = condition(); return makeLoop(test, loopBody(), null, true); }
    if (accept('do')) {
      const body = loopBody();
      expect('while');
      const test = condition();
      expect(';');
      return makeLoop(test, body, null, false);
    }
    if (accept('for')) {
      expect('(');
      return scoped(() => {
        let init = null;
        if (startsType()) init = declaration();
        else if (!accept(';')) {
          const e = expression();
          expect(';');
          init = function* (env) { yield* e.f(env); };
        }
        const test = is(';') ? null : expression();
        expect(';');
        const update = is(')') ? null : expression();
        expect(')');
        const loop = makeLoop(test, loopBody(), update, true);
        return function* (env) {
          if (init) yield* init(env);
          return yield* loop(env);
        };
      });
    }
    if (is('break') || is('continue')) {
      const kind = next().value;
      if (!loopDepth) fail(t.line, `'${kind}' is only valid inside a loop`);
      expect(';');
      return function* () { return { kind }; };
    }
    if (accept('return')) {
      const value = is(';') ? null : expression();
      expect(';');
      if (value && fn.type === 'void') fail(t.line, 'a void function cannot return a value');
      return function* (env) { return { kind: 'return', value: value ? yield* value.f(env) : 0 }; };
    }
    if (is('else')) fail(t.line, "'else' without a matching 'if'");
    if (is('switch') || is('class') || is('struct') || is('String')) fail(t.line, `'${t.value}' is not supported in this simulator`);
    const e = expression();
    expect(';');
    return function* (env) { yield* tick(env); yield* e.f(env); };
  }

  // First pass: collect function signatures so they may be called before definition.
  for (let i = 0, depth = 0; i < tokens.length - 2; i++) {
    const v = tokens[i].type === 'punct' ? tokens[i].value : null;
    if (v === '{') depth++;
    else if (v === '}') depth--;
    if (depth || tokens[i].type !== 'id' || !TYPE_WORDS.has(tokens[i].value)) continue;
    const save = i;
    pos = i;
    while (startsType()) next();
    if (peek().type === 'id' && is('(', 1)) {
      const name = next().value;
      next();
      const paramTypes = [];
      while (!is(')') && peek().type !== 'eof') {
        if (startsType()) {
          const { type } = parseType();
          if (type !== 'void') paramTypes.push(type);
        } else next();
      }
      if (functions.has(name)) fail(tokens[save].line, `function '${name}' is defined twice`);
      if (name in BUILTINS || name in CONSTANTS) fail(tokens[save].line, `'${name}' is a reserved name`);
      let j = save;
      while (tokens[j].type === 'id' && TYPE_WORDS.has(tokens[j].value)) j++;
      pos = save;
      const { type } = parseType();
      functions.set(name, { type, params: paramTypes.length, paramTypes, body: null });
      pos = save;
      i = j;
    }
  }

  pos = 0;
  const globalInits = [];
  while (peek().type !== 'eof') {
    if (accept(';')) continue;
    if (!startsType()) fail(peek().line, `'${peek().value}' must be inside a function`);
    let n = 0;
    while (startsType(n)) n++;
    if (!is('(', n + 1)) { globalInits.push(declaration()); continue; }
    const { type } = parseType();
    const name = identifier();
    const info = functions.get(name.value);
    expect('(');
    fn = { type, locals: 0 };
    scoped(() => {
      if (!(is('void') && is(')', 1))) {
        while (!is(')')) {
          const p = parseType();
          declare(identifier(), { type: p.type, isConst: p.isConst });
          if (!accept(',')) break;
        }
      } else next();
      expect(')');
      info.body = block();
    });
    fn = null;
  }
  for (const required of ['setup', 'loop']) {
    const f = functions.get(required);
    if (!f) fail(peek().line, `missing 'void ${required}()' function`);
    if (f.params) fail(1, `'${required}()' takes no arguments`);
  }

  return {
    /** Create a fresh, resumable run of the program bound to a board. */
    *instantiate(io) {
      const g = [];
      const env = () => ({ g, l: [], io, depth: 0 });
      for (const init of globalInits) yield* init(env());
      yield* functions.get('setup').body(env());
      for (;;) {
        yield* functions.get('loop').body(env());
        if (--io.budget <= 0) yield { budget: true };
      }
    },
  };
}

/* ============================ Board component ============================ */
function limitedNorton(mna, node, ground, target, resistance, limit, guessVoltage) {
  if (node === ground) return 0;
  const r = Math.max(0.02, resistance);
  const raw = (target - guessVoltage) / r;
  const current = clamp(raw, -limit, limit);
  const saturated = Math.abs(raw) > limit;
  const g = saturated ? 1e-7 : 1 / r;
  mna.conductance(node, ground, g);
  // Newton-linearised current-limited Norton source.
  const equivalentCurrent = current + g * guessVoltage;
  mna.inject(node, equivalentCurrent);
  mna.inject(ground, -equivalentCurrent);
  return current;
}

export function createArduinoUnoClass(Component) {
  return class ArduinoUno extends Component {
    constructor(x, y) {
      super('arduino-uno', x, y);
      this.bounds = { x0: -278, y0: -174, x1: 205, y1: 174 };
      this.terminals = [];
      this.pinNames = [...TOP_PINS.map(label => label.replace('~', '').replace('TX·', '').replace('RX·', '')), ...BOTTOM_PINS];
      this.pinLabels = this.pinNames.slice();

      TOP_PINS.forEach((label, i) => {
        const px = -155 + i * (310 / (TOP_PINS.length - 1));
        this.terminals.push({ x: px, y: -153, dx: 0, dy: -1, label });
      });
      BOTTOM_PINS.forEach((label, i) => {
        const px = -145 + i * (290 / (BOTTOM_PINS.length - 1));
        this.terminals.push({ x: px, y: 153, dx: 0, dy: 1, label });
      });

      this.groundTerminal = 3;
      this._usbPlugged = true; // Powered by default so the built-in Blink test is visible immediately.
      this.usbFuseTripped = false;
      this.usbFuseStress = 0;
      this.sketch = DEFAULT_SKETCH;         // editor contents
      this.uploadedSketch = DEFAULT_SKETCH; // program in flash
      this.serialText = '';
      this.serialVersion = 0;
      this.runtimeError = null;
      this.uploadTimer = 0;
      this.resetHeld = 0;
      this.pinModes = Array(14).fill('INPUT');
      this.outputLevels = Array(14).fill(false);
      this.pwmDuty = Array(14).fill(null);  // 0..1 while analogWrite PWM is active
      this._program = null;
      this._run = null;
      this.pinVoltages = Array(31).fill(0);
      this.analogValues = Array(6).fill(0);
      this.railVoltage = 0;
      this.regulatorVoltage = 0;
      this.vinVoltage = 0;
      this.usbCurrent = 0;
      this.vinCurrent = 0;
      this.powered = false;
      this.heat = 0;
      this.fault = null;
      this.burnt = false;
      this.smokeElapsed = 0;
      this.txPulse = 0;
      this.rxPulse = 0;
      this._lastDigital = Array(14).fill(false);
      this._lastFaultSample = null;
      this._driveCurrents = Array(14).fill(0);
      this._usbModelCurrent = 0;
      this._vinModelCurrent = 0;
      this._regulatorActive = false;
      this._hardUsbShort = false;
      this._lastStampSignature = null;
    }

    get displayName() { return 'Arduino Uno R3 · ATmega328P'; }
    get usbPlugged() { return this._usbPlugged !== false; }
    set usbPlugged(value) {
      const wasPlugged = this._usbPlugged !== false;
      this._usbPlugged = !!value;
      if (wasPlugged && !this._usbPlugged && this.usbFuseTripped !== undefined) {
        this.usbFuseTripped = false;
        this.usbFuseStress = 0;
      }
    }
    internalShorts() {
      // Both GND header pins share the board ground; IOREF is the regulated 5V reference.
      return [[3, 22], [22, 23], [18, 21]];
    }

    seedInitialGuess(guess) {
      const n = this.nodes;
      const groundV = guess[n[22]] || 0;
      const vin = (guess[n[24]] || 0) - groundV;
      const railGuess = (guess[n[21]] || 0) - groundV;
      const railsPowered = (this.usbPlugged && !this.usbFuseTripped) || (vin >= 7 && vin <= 12) || railGuess > 4.25;
      if (railsPowered) guess[n[21]] = groundV + (railGuess > 4.25 ? railGuess : 5);
      if (railsPowered) guess[n[20]] = groundV + 3.3;
      if (!this.burnt) {
        for (let d = 0; d < 14; d++) {
          if (this.pinModes[d] === 'OUTPUT' && railsPowered) {
            guess[n[DIGITAL_TERMINAL[d]]] = groundV + this.driveFraction(d) * (guess[n[21]] - groundV);
          } else if (this.pinModes[d] === 'INPUT_PULLUP' && railsPowered) {
            guess[n[DIGITAL_TERMINAL[d]]] = guess[n[21]] || groundV;
          }
        }
      }
    }

    getProperties() {
      return [
        { key: 'usbPlugged', label: 'USB 5V cable plugged', type: 'checkbox' },
        { type: 'button', label: '↻ Press RESET', action: board => board.resetMCU() },
        { type: 'button', label: 'Replace ATmega328P', action: board => board.replaceChip() },
      ];
    }

    getReadout() {
      const a = this.analogValues.map((v, i) => `A${i} ${v.toFixed(2)}V`).join(' · ');
      const supply = `5V ${this.railVoltage.toFixed(2)}V · VIN ${this.vinVoltage.toFixed(2)}V`;
      if (this.burnt) return `ATmega328P BURNT · ${this.fault || 'MCU failure'} · ${supply}`;
      if (this.fault) return `OVERHEATING · ${this.fault} · ${supply}`;
      if (this.runtimeError) return `SKETCH STOPPED · line ${this.runtimeError.line}: ${this.runtimeError.message} · ${supply}`;
      return `${this.powered ? 'Powered' : 'Unpowered'} · ${supply} · USB ${this.usbCurrent.toFixed(3)}A · ${a}`;
    }

    getWarnings() {
      if (this.burnt) return { level: 'danger', text: `Arduino ATmega328P burned out: ${this.fault || 'electrical fault'}. Replace the MCU after removing the simulated fault.` };
      if (this.fault && this.heat > 0.08) return { level: 'warn', text: `Arduino Uno overheating: ${this.fault}.` };
      if (this.usbFuseTripped) return { level: 'warn', text: 'Arduino USB 500mA resettable fuse tripped; unplug USB and clear the simulated short.' };
      if (this.runtimeError) return { level: 'warn', text: `Arduino sketch stopped at line ${this.runtimeError.line}: ${this.runtimeError.message}.` };
      return null;
    }

    serializeProps() {
      return {
        usbPlugged: this.usbPlugged,
        usbFuseTripped: this.usbFuseTripped,
        sketch: this.sketch,
        uploadedSketch: this.uploadedSketch,
        burnt: this.burnt,
        fault: this.fault,
      };
    }

    deserializeProps(data = {}) {
      this.usbPlugged = data.usbPlugged !== false;
      this.usbFuseTripped = !!data.usbFuseTripped;
      let fallback = DEFAULT_SKETCH;
      // Circuits saved before the code editor could hold D13 at a manual level.
      if (data.blinkEnabled === false) {
        const level = data.outputLevels?.[13] ? 'HIGH' : 'LOW';
        fallback = `void setup() {\n  pinMode(13, OUTPUT);\n  digitalWrite(13, ${level});\n}\n\nvoid loop() {\n}\n`;
      }
      this.uploadedSketch = typeof data.uploadedSketch === 'string' ? data.uploadedSketch : fallback;
      this.sketch = typeof data.sketch === 'string' ? data.sketch : this.uploadedSketch;
      this._program = null;
      this.stopSketch();
      this.burnt = !!data.burnt;
      this.fault = this.burnt ? (data.fault || 'stored chip failure') : null;
    }

    /* ---------- Sketch runner ---------- */
    /** Returns { ok } or { ok: false, line, message }. */
    verifySketch(source = this.sketch) {
      try {
        return { ok: true, program: compileSketch(source) };
      } catch (error) {
        if (error instanceof SketchError) return { ok: false, line: error.line, message: error.message };
        return { ok: false, line: 1, message: 'the sketch is too complex to compile' };
      }
    }

    uploadSketch(source = this.sketch) {
      this.sketch = source;
      const result = this.verifySketch(source);
      if (!result.ok) return result;
      if (this.burnt) return { ok: false, message: 'ATmega328P is burnt out. Replace the chip first.' };
      if (!this.usbPlugged || this.usbFuseTripped) return { ok: false, message: 'Board not found. Plug in the USB cable first.' };
      this.uploadedSketch = source;
      this._program = result.program;
      this.stopSketch();
      this.clearSerial();
      this.uploadTimer = UPLOAD_SECONDS;
      return result;
    }

    clearSerial() {
      this.serialText = '';
      this.serialVersion++;
    }

    /** Return the MCU to its power-on state: every pin a floating input. */
    stopSketch() {
      this._run = null;
      this.runtimeError = null;
      this.pinModes.fill('INPUT');
      this.outputLevels.fill(false);
      this.pwmDuty.fill(null);
    }

    driveFraction(d) {
      return this.pwmDuty[d] ?? (this.outputLevels[d] ? 1 : 0);
    }

    startSketch() {
      if (!this._program) {
        const result = this.verifySketch(this.uploadedSketch);
        if (!result.ok) { this.runtimeError = result; return; }
        this._program = result.program;
      }
      const io = { budget: 0, call: (...args) => this.boardCall(...args) };
      this._run = { io, thread: this._program.instantiate(io), clock: 0, now: 0, wake: 0, baud: 0, seed: 1 };
    }

    runSketch(dt) {
      if (this.runtimeError) return;
      if (!this._run) this.startSketch();
      const run = this._run;
      if (!run) return;
      run.clock += dt * 1000;
      run.io.budget = STATEMENTS_PER_STEP;
      try {
        // Several short delays may expire inside one simulation step.
        for (let resumes = 0; resumes < 64; resumes++) {
          if (run.wake > run.clock + 1e-6) break;
          if (run.wake <= run.now) run.now = run.clock;
          else run.now = run.wake;
          const { value, done } = run.thread.next();
          if (done) break;
          if (value.budget) break;
          if (value.sync) break;
          run.wake = run.now + value.delay;
        }
      } catch (error) {
        this.runtimeError = error instanceof SketchError
          ? { line: error.line, message: error.message }
          : { line: 1, message: 'the sketch crashed' };
        this._run = null;
      }
    }

    writeSerial(text) {
      this.serialText = (this.serialText + text).slice(-SERIAL_LIMIT);
      this.serialVersion++;
      this.txPulse = 0.09;
    }

    /** Arduino core functions. A generator so that delay() can suspend. */
    *boardCall(name, v, types, line) {
      const run = this._run;
      const digitalPin = p => {
        if (!Number.isInteger(p) || p < 0 || p > 13) fail(line, `${name}(): pin ${p} is not supported (use 0 to 13)`);
        return p;
      };
      switch (name) {
        case 'pinMode': {
          const pin = digitalPin(v[0]);
          const mode = ['INPUT', 'OUTPUT', 'INPUT_PULLUP'][v[1]];
          if (!mode) fail(line, 'pinMode(): use INPUT, OUTPUT or INPUT_PULLUP');
          this.pinModes[pin] = mode;
          this.pwmDuty[pin] = null;
          if (mode === 'INPUT_PULLUP') yield { sync: true }; // let the pull-up settle
          return 0;
        }
        case 'digitalWrite': {
          const pin = digitalPin(v[0]);
          this.pwmDuty[pin] = null;
          this.outputLevels[pin] = !!v[1];
          // As on the AVR, writing to an input switches its pull-up.
          if (this.pinModes[pin] !== 'OUTPUT') this.pinModes[pin] = v[1] ? 'INPUT_PULLUP' : 'INPUT';
          return 0;
        }
        case 'digitalRead': {
          if (v[0] >= 14 && v[0] <= 19) return +(this.analogValues[v[0] - 14] >= 2.5);
          const pin = digitalPin(v[0]);
          if (this.pinModes[pin] === 'OUTPUT') return +(this.driveFraction(pin) >= 0.5);
          return +this.digitalRead(pin);
        }
        case 'analogRead': {
          const channel = v[0] >= 14 ? v[0] - 14 : v[0];
          if (!Number.isInteger(channel) || channel < 0 || channel > 5) fail(line, 'analogRead(): use A0 to A5');
          return this.analogRead(channel);
        }
        case 'analogWrite': {
          const pin = digitalPin(v[0]);
          const value = clamp(Math.trunc(v[1]), 0, 255);
          this.pinModes[pin] = 'OUTPUT';
          if (PWM_PINS.has(pin) && value > 0 && value < 255) {
            this.pwmDuty[pin] = value / 255;
            this.outputLevels[pin] = value >= 128;
          } else {
            this.pwmDuty[pin] = null;
            this.outputLevels[pin] = value >= 128;
          }
          return 0;
        }
        case 'delay': yield { delay: Math.max(0, v[0]) }; return 0;
        case 'delayMicroseconds': yield { delay: Math.max(0, v[0]) / 1000 }; return 0;
        case 'millis': return Math.floor(run.now);
        case 'micros': return Math.floor(run.now * 1000);
        case 'map':
          if (v[2] === v[1]) fail(line, 'map(): the input range is empty');
          return Math.trunc((v[0] - v[1]) * (v[4] - v[3]) / (v[2] - v[1])) + v[3];
        case 'constrain': return clamp(v[0], v[1], v[2]);
        case 'min': return Math.min(v[0], v[1]);
        case 'max': return Math.max(v[0], v[1]);
        case 'abs': return Math.abs(v[0]);
        case 'sqrt': return Math.sqrt(v[0]);
        case 'pow': return Math.pow(v[0], v[1]);
        case 'randomSeed': run.seed = v[0] >>> 0 || 1; return 0;
        case 'random': {
          const [low, high] = v.length === 2 ? v : [0, v[0]];
          run.seed = (Math.imul(run.seed, 1664525) + 1013904223) >>> 0;
          return high > low ? low + Math.floor(run.seed / 4294967296 * (high - low)) : low;
        }
        case 'Serial.begin': run.baud = v[0]; return 0;
        default: { // Serial.print / Serial.println
          if (!run.baud) return 0; // as on hardware, nothing is sent before begin()
          if (run.baud !== 9600) fail(line, 'the Serial Monitor runs at 9600 baud: use Serial.begin(9600)');
          let text = '';
          if (v.length) {
            const [value, format] = v;
            if (types[0] === 'string') text = value;
            else if (types[0] === 'char' && format === undefined) text = String.fromCharCode(value & 0xff);
            else if (types[0] === 'float') text = value.toFixed(clamp(format ?? 2, 0, 7));
            else text = [2, 8, 16].includes(format) ? (value >>> 0).toString(format).toUpperCase() : String(value);
          }
          this.writeSerial(name === 'Serial.println' ? `${text}\n` : text);
          // Printing takes real time on a 9600 baud link (about 1 ms per character).
          yield { delay: (text.length + (name === 'Serial.println' ? 1 : 0)) * 1.04 };
          return 0;
        }
      }
    }

    setPinMode(pin, mode) {
      const index = Number(pin);
      const normalized = String(mode || '').toUpperCase();
      if (!Number.isInteger(index) || index < 0 || index > 13 || !MODES.has(normalized)) return false;
      this.pinModes[index] = normalized;
      return true;
    }

    digitalWrite(pin, value) {
      const index = Number(pin);
      if (!Number.isInteger(index) || index < 0 || index > 13) return false;
      this.outputLevels[index] = !!value;
      this.pwmDuty[index] = null;
      return true;
    }

    digitalRead(pin) {
      const index = Number(pin);
      if (!Number.isInteger(index) || index < 0 || index > 13) return false;
      return this.pinVoltages[DIGITAL_TERMINAL[index]] >= 2.5;
    }

    analogRead(channel) {
      const index = Number(channel);
      if (!Number.isInteger(index) || index < 0 || index > 5) return 0;
      return Math.round(clamp(this.analogValues[index] / 5 * 1023, 0, 1023));
    }

    resetMCU() {
      this.stopSketch();
      this.clearSerial();
      this.resetHeld = 0.12;
      if (!this.burnt) this.fault = null;
    }

    replaceChip() {
      this.burnt = false;
      this.fault = null;
      this.heat = 0;
      this.stopSketch();
      this.clearSerial();
    }

    /** True where a click operates the board itself (RESET button or USB). */
    isHotspot(local) { return inRect(local, RESET_HIT) || inRect(local, USB_HIT); }

    onClick(worldX, worldY) {
      if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
      const p = this.toLocalPoint(worldX, worldY);
      // The reset tact switch and USB Type-B cable plug are independent hotspots.
      if (inRect(p, RESET_HIT)) {
        this.resetMCU();
      } else if (inRect(p, USB_HIT)) {
        this.usbPlugged = !this.usbPlugged;
        if (!this.usbPlugged) {
          this.usbFuseTripped = false;
          this.usbFuseStress = 0;
        }
      }
    }

    stamp(mna, guess) {
      const n = this.nodes;
      const signature = `${this.usbPlugged}|${this.usbFuseTripped}|${this.burnt}|${this.pinModes.join(',')}|${this.outputLevels.join(',')}|${this.pwmDuty.join(',')}`;
      if (signature !== this._lastStampSignature) {
        this.seedInitialGuess(guess);
        this._lastStampSignature = signature;
      }
      const gnd = n[22];
      const groundGuess = guess[gnd] || 0;
      this._hardUsbShort = n[21] === gnd && this.usbPlugged && !this.usbFuseTripped;
      const n5 = n[21];
      const n33 = n[20];
      const nVin = n[24];
      const v5 = (guess[n5] || 0) - groundGuess;
      const vin = (guess[nVin] || 0) - groundGuess;
      const externallyPowered = v5 > 4.25;
      const vinRegulated = vin >= 7 && vin <= 12;
      // The board's power circuitry remains alive if only the ATmega328P fails.
      this._regulatorActive = this.usbPlugged && !this.usbFuseTripped || vinRegulated || externallyPowered;

      // Board idle load and the RESET pull-up / active-low reset switch.
      mna.conductance(n5, gnd, 1 / 250);
      mna.conductance(n[19], n5, 1 / 30000);
      if (this.resetHeld > 0) mna.conductance(n[19], gnd, 1 / 100);

      // USB and VIN both feed the shared 5V rail. The MCU fault does not destroy the regulator.
      if (this.usbPlugged && !this.usbFuseTripped) {
        this._usbModelCurrent = limitedNorton(mna, n5, gnd, 5, 0.12, 0.5, v5);
        this._vinModelCurrent = 0;
      } else if (vinRegulated) {
        const predictedOutput = clamp((5 - v5) / 1.0, 0, 0.45);
        const inputDraw = predictedOutput * 5 / Math.max(7, vin * 0.86);
        mna.inject(nVin, -inputDraw);
        mna.inject(gnd, inputDraw);
        this._vinModelCurrent = inputDraw;
        this._usbModelCurrent = 0;
        limitedNorton(mna, n5, gnd, 5, 1.0, 0.45, v5);
      } else {
        this._usbModelCurrent = 0;
        this._vinModelCurrent = 0;
      }

      const railAvailable = this._regulatorActive || externallyPowered;
      if (railAvailable) limitedNorton(mna, n33, gnd, 3.3, 5.0, 0.05, (guess[n33] || 0) - groundGuess);
      mna.conductance(n33, gnd, 1 / 1200);

      // The ATmega GPIO drivers are disconnected when the board is unpowered or the MCU is burnt.
      if (!this.burnt && railAvailable) {
        for (let d = 0; d < 14; d++) {
          const term = DIGITAL_TERMINAL[d];
          const node = n[term];
          const mode = this.pinModes[d];
          if (mode === 'INPUT_PULLUP') mna.conductance(node, n5, 1 / 30000);
          if (mode === 'OUTPUT') {
            const duty = this.pwmDuty[d];
            if (duty !== null) {
              // PWM is modelled by its time-averaged voltage: duty × 5V rail.
              const target = duty * ((guess[n5] || 0) - groundGuess);
              limitedNorton(mna, node, gnd, target, 30, 0.04, (guess[node] || 0) - groundGuess);
            } else if (this.outputLevels[d]) {
              limitedNorton(mna, node, n5, 0, 30, 0.04, (guess[node] || 0) - (guess[n5] || 0));
            } else {
              limitedNorton(mna, node, gnd, 0, 30, 0.04, (guess[node] || 0) - groundGuess);
            }
          }
        }
      }
    }

    readResult(v, inject) {
      const boardGround = v[this.nodes[22]] || 0;
      for (let i = 0; i < 31; i++) this.pinVoltages[i] = (v[this.nodes[i]] || 0) - boardGround;
      this.railVoltage = this.pinVoltages[21];
      this.regulatorVoltage = this.pinVoltages[20];
      this.vinVoltage = this.pinVoltages[24];
      this.powered = this.railVoltage > 4.15;

      // Current delivered by the shared 5V rail source (positive = source to rail).
      let railSourceCurrent = 0;
      if (this.usbPlugged && !this.usbFuseTripped) {
        railSourceCurrent = clamp((5 - this.railVoltage) / 0.12, -0.5, 0.5);
        this.usbCurrent = Math.max(0, railSourceCurrent);
        this.vinCurrent = 0;
      } else if (this.vinVoltage >= 7 && this.vinVoltage <= 12) {
        railSourceCurrent = clamp((5 - this.railVoltage) / 1.0, -0.45, 0.45);
        this.usbCurrent = 0;
        this.vinCurrent = Math.max(0, railSourceCurrent) * 5 / Math.max(7, this.vinVoltage * 0.86);
      } else {
        this.usbCurrent = 0;
        this.vinCurrent = 0;
      }

      // Report the on-board supply and load currents at the actual wireable rail terminals.
      inject(21, railSourceCurrent);
      inject(22, -railSourceCurrent);
      const idleCurrent = this.railVoltage / 250;
      inject(21, -idleCurrent);
      inject(22, idleCurrent);

      // 3.3V regulator output and its internal load.
      const regulatorCurrent = this._regulatorActive
        ? clamp((3.3 - this.regulatorVoltage) / 5, -0.05, 0.05) : 0;
      this.regulatorCurrent = regulatorCurrent;
      inject(20, regulatorCurrent);
      inject(22, -regulatorCurrent);

      // RESET is pulled up to 5V and is briefly grounded while the reset switch is pressed.
      const resetPullup = (this.railVoltage - this.pinVoltages[19]) / 30000;
      inject(21, -resetPullup);
      inject(19, resetPullup);
      if (this.resetHeld > 0) {
        const resetCurrent = this.pinVoltages[19] / 100;
        inject(19, -resetCurrent);
        inject(22, resetCurrent);
      }

      for (let i = 0; i < 6; i++) this.analogValues[i] = this.pinVoltages[ANALOG_TERMINAL[i]];
      this._driveCurrents.fill(0);
      if (!this.burnt && this.powered) {
        for (let d = 0; d < 14; d++) {
          const term = DIGITAL_TERMINAL[d];
          if (this.pinModes[d] === 'INPUT_PULLUP') {
            const pullupCurrent = (this.railVoltage - this.pinVoltages[term]) / 30000;
            inject(21, -pullupCurrent);
            inject(term, pullupCurrent);
          }
          if (this.pinModes[d] !== 'OUTPUT') continue;
          const duty = this.driveFraction(d);
          const target = duty * this.railVoltage;
          const current = clamp((target - this.pinVoltages[term]) / 30, -0.04, 0.04);
          this._driveCurrents[d] = current;
          // High-side output current comes from 5V; low-side current returns to board GND.
          inject(term, current);
          inject(21, -current * duty);
          inject(22, -current * (1 - duty));
          if (d === 0 && Math.abs(current) > 0.0005) this.rxPulse = 0.09;
          if (d === 1 && Math.abs(current) > 0.0005) this.txPulse = 0.09;
        }
      }

      // USB fuse model: the source is current-limited to 500mA, then opens after a sustained overload.
      if (this.usbPlugged && !this.usbFuseTripped && this.usbCurrent >= 0.499) this.usbFuseStress += 1 / 240;
      else this.usbFuseStress = Math.max(0, this.usbFuseStress - 1 / 120);
      if (this.usbFuseStress >= 0.14) {
        this.usbFuseTripped = true;
        this.usbFuseStress = 0;
      }

      if (this.burnt) return;
      let fault = null;
      if (this.vinVoltage > 15.0) fault = 'VIN over-voltage (>15V)';
      else if (this.vinVoltage < -0.5) fault = 'VIN reverse polarity';
      else if (this.railVoltage > 5.5) fault = '5V rail over-voltage (>5.5V)';
      else {
        for (const terminal of IO_TERMINALS) {
          const voltage = this.pinVoltages[terminal];
          if (voltage > 5.5 || voltage < -0.5) {
            fault = `${this.pinNames[terminal]} I/O over-voltage`;
            break;
          }
        }
      }
      if (!fault) {
        const overdriven = this._driveCurrents.findIndex(current => Math.abs(current) >= 0.0395);
        if (overdriven >= 0) fault = `D${overdriven} output current limit (>40mA)`;
      }
      this._lastFaultSample = fault;
    }

    update(dt) {
      this.txPulse = Math.max(0, this.txPulse - dt);
      this.rxPulse = Math.max(0, this.rxPulse - dt);

      if (this.resetHeld > 0) {
        this.resetHeld = Math.max(0, this.resetHeld - dt);
      } else if (this.burnt || !this.powered) {
        // Losing power restarts the program from setup(), like real hardware.
        if (this._run || this.runtimeError) this.stopSketch();
        this.uploadTimer = 0;
      } else if (this.uploadTimer > 0) {
        this.uploadTimer = Math.max(0, this.uploadTimer - dt);
        const phase = Math.floor(this.uploadTimer * 14) % 2;
        this.txPulse = phase ? 0.03 : 0;
        this.rxPulse = phase ? 0 : 0.03;
      } else {
        this.runSketch(dt);
      }

      if (this.burnt) {
        this.heat = Math.max(0.85, this.heat);
        if (Math.random() < dt * 2.5) fx.smoke(this.x + ATMEGA.x, this.y + ATMEGA.y, { size: 7, dark: 0.85, spread: 12, rise: 42 });
        return;
      }

      this.fault = this._lastFaultSample;
      if (this.fault) {
        const rate = this.fault.includes('current limit') ? 1.9 : 1.25;
        this.heat = Math.min(1, this.heat + dt * rate);
        this.smokeElapsed += dt;
        fx.sound.sizzle?.(this.heat, dt);
        if (this.smokeElapsed >= 0.16) {
          this.smokeElapsed = 0;
          fx.smoke(this.x + ATMEGA.x, this.y + ATMEGA.y, { size: 4 + 8 * this.heat, dark: 0.2 + 0.55 * this.heat, spread: 18, rise: 48 });
          if (this.heat > 0.62 && Math.random() < 0.45) fx.spark(this.x + ATMEGA.x, this.y + ATMEGA.y, 130);
        }
        if (this.heat >= 1) this.burnChip();
      } else {
        this.heat = Math.max(0, this.heat - dt * 0.22);
      }
    }

    burnChip() {
      if (this.burnt) return;
      this.burnt = true;
      this.fault = this._lastFaultSample || this.fault || 'electrical overstress';
      this.heat = 1;
      fx.sound.pop?.(0.42);
      fx.explode(this.x + ATMEGA.x, this.y + ATMEGA.y, 0.22, false);
    }

    drawBody(ctx, time) {
      ctx.save();
      this.drawBoard(ctx);
      this.drawHeader(ctx, true);
      this.drawHeader(ctx, false);
      this.drawGroupLabels(ctx);

      // Top-left: RESET, ICSP2, USB interface.
      this.drawResetButton(ctx);
      this.drawIcsp(ctx, -134, -86, false);
      drawText(ctx, 'ICSP2', -134, -67, SILK, 8, 700);
      this.drawUsb(ctx);
      this.drawUsbChip(ctx, -110, -34);
      this.drawCrystal(ctx, -106, 2);

      // Centre: status LEDs, logo and model badge.
      const mcuAlive = !this.burnt;
      const d13 = this.pinModes[13] === 'OUTPUT' ? this.outputLevels[13] : this.pinVoltages[DIGITAL_TERMINAL[13]] >= 2.5;
      this.drawLed(ctx, -47, -61, '#ffd21f', 'L', this.powered && d13 && mcuAlive);
      this.drawLed(ctx, -47, -40, '#ffb31a', 'TX', this.txPulse > 0 && mcuAlive);
      this.drawLed(ctx, -47, -25, '#ffb31a', 'RX', this.rxPulse > 0 && mcuAlive);
      this.drawLogo(ctx, 28, -54);
      this.drawLed(ctx, 137, -54, '#3dff7a', 'ON', this.powered, true);

      // Bottom-left: power input and regulation.
      this.drawBarrelJack(ctx);
      this.drawRegulator(ctx, -171, 31);
      this.drawElectrolytic(ctx, -130, 66, 14);
      this.drawElectrolytic(ctx, -98, 66, 14);

      // Bottom-centre and far right: MCU and ICSP.
      this.drawAtmega(ctx, ATMEGA.x, ATMEGA.y);
      this.drawIcsp(ctx, 164, 16, true);
      drawText(ctx, 'ICSP', 163, -15, SILK, 8, 700);
      drawText(ctx, '1', 147, -6, SILK, 9, 800);

      this.drawDamage(ctx);
      ctx.restore();
    }

    drawBoard(ctx) {
      ctx.save();
      ctx.shadowColor = 'rgba(2, 6, 23, 0.34)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 8;
      boardPath(ctx);
      ctx.fillStyle = PCB.base; ctx.fill();
      ctx.restore();

      // Inner highlight, clipped so that it stays inside the dark border.
      ctx.save();
      boardPath(ctx); ctx.clip();
      boardPath(ctx); ctx.strokeStyle = PCB.light; ctx.lineWidth = 7; ctx.stroke();

      // Faint copper routing.
      ctx.globalAlpha = 0.5; ctx.strokeStyle = PCB.light; ctx.lineWidth = 1.4;
      for (const [a, b, c] of [
        [[-90, -34], [-72, -34], [-60, -22]], [[-90, -22], [-76, -8], [-30, -8]],
        [[124, -22], [146, 0], [154, 6]], [[124, -12], [138, 2], [154, 20]],
        [[-148, 34], [-118, 34], [-108, 46]], [[-92, -4], [-80, 8], [-80, 38]],
      ]) {
        ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.stroke();
        dot(ctx, c[0], c[1], 2, PCB.light);
      }
      ctx.restore();

      boardPath(ctx);
      ctx.strokeStyle = PCB.edge; ctx.lineWidth = 2.4; ctx.stroke();

      // Four white-ringed mounting holes.
      for (const [x, y] of [[-176, -151], [-174, 150], [172, -80], [172, 80]]) {
        dot(ctx, x, y, 9.5, SILK);
        dot(ctx, x, y, 7, GOLD);
        dot(ctx, x, y, 4.8, '#0b2a30');
      }
    }

    drawHeader(ctx, top) {
      const count = top ? TOP_PINS.length : BOTTOM_PINS.length;
      const labels = top ? TOP_SILK : BOTTOM_SILK;
      const start = top ? -155 : -145;
      const step = top ? 310 / 17 : 290 / 12;
      const y = top ? -153 : 153;
      // Two separate female sockets per edge, as on the real board.
      const split = top ? 10 : 7;
      for (const [from, to] of [[0, split], [split, count]]) {
        const x0 = start + from * step - step / 2 + 0.8;
        const width = (to - from) * step - 1.6;
        box(ctx, x0, y - 9, width, 18, 1.5, '#111316', '#000000', 1);
        silkLine(ctx, [[x0 + 2, y - 7.6], [x0 + width - 2, y - 7.6]], 0.35);
      }
      for (let i = 0; i < count; i++) {
        const x = start + i * step;
        box(ctx, x - 4.6, y - 4.6, 9.2, 9.2, 1, '#2b3036', '#4b535c', 0.8);
        box(ctx, x - 2.4, y - 2.4, 4.8, 4.8, 0.5, '#000000');
        dot(ctx, x, y, 1.1, GOLD);

        ctx.save();
        ctx.translate(x, top ? y + 13 : y - 13);
        ctx.rotate(-Math.PI / 2);
        drawText(ctx, labels[i], 0, 0.5, SILK, 10.5, 700, top ? 'right' : 'left');
        ctx.restore();
      }
    }

    drawGroupLabels(ctx) {
      const topX = i => -155 + i * (310 / 17);
      const botX = i => -145 + i * (290 / 12);

      silkLine(ctx, [[topX(4) - 7, -106], [topX(4) - 7, -102], [topX(17) + 7, -102], [topX(17) + 7, -106]]);
      drawText(ctx, 'DIGITAL (PWM=~)', (topX(4) + topX(17)) / 2, -92, SILK, 10, 800);

      for (const [from, to, text] of [[0, 6, 'POWER'], [7, 12, 'ANALOG IN']]) {
        const x0 = botX(from) - 9, x1 = botX(to) + 9;
        silkLine(ctx, [[x0, 101], [x0, 97], [x1, 97], [x1, 101]]);
        drawText(ctx, text, (x0 + x1) / 2, 88, SILK, 10, 800);
      }
    }

    drawResetButton(ctx) {
      const { x, y } = RESET_BTN;
      const pressed = this.resetHeld > 0;
      // Solder tabs, silver frame, white face and red round cap.
      for (const [dx, dy] of [[-17, -10], [13, -10], [-17, 6], [13, 6]]) {
        box(ctx, x + dx, y + dy, 4, 4, 0.5, '#cbd5e1');
      }
      box(ctx, x - 14, y - 14, 28, 28, 3, metalGradient(ctx, x - 14, y - 14, x + 14, y + 14), '#64748b', 1);
      box(ctx, x - 10.5, y - 10.5, 21, 21, 2, '#f8fafc', '#94a3b8', 0.7);
      dot(ctx, x, y, 7.6, '#7f1d1d');
      dot(ctx, x, y, pressed ? 5.4 : 6.6, pressed ? '#b91c1c' : '#e52521');
      if (!pressed) dot(ctx, x - 2, y - 2.2, 1.8, 'rgba(255,255,255,0.55)');
      drawText(ctx, 'RESET', x, y + 22, SILK, 9, 800);
    }

    drawUsb(ctx) {
      const y = USB_Y;
      ctx.save();
      // Silver Type-B shell overhanging the left edge.
      box(ctx, -200, y - 26, 54, 52, 3, metalGradient(ctx, -200, y - 26, -146, y + 26), '#64748b', 1.4);
      box(ctx, -188, y - 18, 34, 36, 2, 'rgba(255,255,255,0.28)', '#94a3b8', 0.9);
      for (const dy of [-22, 19]) box(ctx, -184, y + dy, 16, 3, 1, '#94a3b8');
      drawText(ctx, 'USB', -171, y, '#475569', 9, 800);

      // Cable and Type-B plug. Unplugging pulls the plug clear of the socket.
      const shift = this.usbPlugged ? 0 : -24;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-272, y); ctx.lineTo(-238 + shift, y);
      ctx.strokeStyle = '#111827'; ctx.lineWidth = 12; ctx.stroke();
      ctx.strokeStyle = '#374151'; ctx.lineWidth = 6; ctx.stroke();
      if (!this.usbPlugged) {
        box(ctx, -228, y - 10, 16, 20, 2, metalGradient(ctx, -228, y - 10, -212, y + 10), '#64748b', 1);
        drawText(ctx, 'UNPLUGGED', -236, y - 24, '#b45309', 8, 800);
      }
      box(ctx, -240 + shift, y - 15, 40, 30, 5, '#1f2937', '#64748b', 1.2);
      for (let i = 0; i < 3; i++) box(ctx, -234 + shift + i * 6, y - 9, 2.5, 18, 1, '#374151');
      ctx.restore();
    }

    drawUsbChip(ctx, x, y) {
      for (let i = 0; i < 6; i++) {
        const o = -13 + i * 5;
        box(ctx, x + o, y - 20, 2.4, 40, 0.5, '#cbd5e1');
        box(ctx, x - 20, y + o, 40, 2.4, 0.5, '#cbd5e1');
      }
      box(ctx, x - 16, y - 16, 32, 32, 2, '#14181d', '#475569', 0.8);
      dot(ctx, x - 10, y - 10, 1.8, '#64748b');
      drawText(ctx, '16U2', x, y + 1, '#cbd5e1', 8, 700);
    }

    drawCrystal(ctx, x, y) {
      box(ctx, x - 20, y - 8, 40, 16, 8, metalGradient(ctx, x - 20, y - 8, x + 20, y + 8), '#64748b', 1);
      drawText(ctx, '16.000', x, y + 0.5, '#334155', 7.5, 800);
    }

    drawIcsp(ctx, x, y, vertical) {
      const cols = vertical ? 2 : 3, rows = vertical ? 3 : 2, pitch = 11;
      const w = cols * pitch + 2, h = rows * pitch + 2;
      box(ctx, x - w / 2, y - h / 2, w, h, 1.5, '#15181c', SILK, 0.8);
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const px = x - w / 2 + 1 + pitch * (c + 0.5);
          const py = y - h / 2 + 1 + pitch * (r + 0.5);
          box(ctx, px - 3, py - 3, 6, 6, 0.6, GOLD);
          dot(ctx, px, py, 1.3, '#fff1c2');
        }
      }
      // Pin 1 triangle.
      if (vertical) {
        ctx.beginPath();
        ctx.moveTo(x - w / 2 - 2, y - pitch);
        ctx.lineTo(x - w / 2 - 7, y - pitch - 3.5);
        ctx.lineTo(x - w / 2 - 7, y - pitch + 3.5);
        ctx.closePath();
        ctx.fillStyle = SILK; ctx.fill();
      }
    }

    drawLogo(ctx, x, y) {
      // Infinity mark: two joined loops with minus and plus.
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = SILK; ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + 10, y - 17, x + 38, y - 22, x + 38, y);
      ctx.bezierCurveTo(x + 38, y + 22, x + 10, y + 17, x, y);
      ctx.bezierCurveTo(x - 10, y - 17, x - 38, y - 22, x - 38, y);
      ctx.bezierCurveTo(x - 38, y + 22, x - 10, y + 17, x, y);
      ctx.stroke();
      silkLine(ctx, [[x - 25, y], [x - 13, y]], 3);
      silkLine(ctx, [[x + 13, y], [x + 25, y]], 3);
      silkLine(ctx, [[x + 19, y - 6], [x + 19, y + 6]], 3);
      ctx.restore();

      drawText(ctx, 'Arduino', x - 3, y + 34, SILK, 24, 800);
      drawText(ctx, '™', x + 46, y + 27, SILK, 8, 700);

      // White model badge.
      box(ctx, x + 45, y - 11, 46, 22, 7, SILK);
      drawText(ctx, 'UNO', x + 68, y + 1, PCB.edge, 15, 900);
    }

    drawLed(ctx, x, y, color, label, lit, labelRight = false) {
      ctx.save();
      box(ctx, x - 8, y - 4.5, 16, 9, 1, '#d1d5db', '#64748b', 0.6);
      if (lit) { ctx.shadowColor = color; ctx.shadowBlur = 16; }
      box(ctx, x - 5, y - 3.5, 10, 7, 1, lit ? color : '#8a8567');
      if (lit) {
        box(ctx, x - 5, y - 3.5, 10, 7, 1, color);
        dot(ctx, x, y, 2, '#ffffff');
      }
      ctx.restore();
      drawText(ctx, label, x + (labelRight ? 13 : -13), y + 0.5, SILK, 9, 800, labelRight ? 'left' : 'right');
    }

    drawBarrelJack(ctx) {
      ctx.save();
      box(ctx, -204, 60, 48, 56, 5, '#121417', '#4b5563', 1.4);
      box(ctx, -204, 60, 14, 56, 4, '#24282e', '#4b5563', 1);
      const barrel = ctx.createLinearGradient(0, 68, 0, 108);
      barrel.addColorStop(0, '#0b0d10'); barrel.addColorStop(0.4, '#3f4650'); barrel.addColorStop(1, '#0b0d10');
      box(ctx, -188, 68, 26, 40, 3, barrel);
      for (const x of [-182, -174]) box(ctx, x, 68, 2, 40, 1, '#050607');
      ctx.restore();
    }

    drawRegulator(ctx, x, y) {
      // Heat tab on top, three leads underneath.
      box(ctx, x - 11, y - 21, 22, 9, 1, metalGradient(ctx, x - 11, y - 21, x + 11, y - 12), '#64748b', 0.8);
      for (const dx of [-10, 0, 10]) box(ctx, x + dx - 2.5, y + 10, 5, 11, 0.8, '#d1d5db');
      box(ctx, x - 17, y - 13, 34, 25, 2, '#14171b', '#4b5563', 1);
      drawText(ctx, 'AMS1117', x, y - 4, '#e5e7eb', 6.5, 700);
      drawText(ctx, '5.0', x, y + 5, '#9ca3af', 6.5, 700);
    }

    drawElectrolytic(ctx, x, y, r) {
      box(ctx, x - r - 1.5, y - r - 1.5, r * 2 + 3, r * 2 + 3, 4, '#15181c');
      dot(ctx, x, y, r, metalGradient(ctx, x - r, y - r, x + r, y + r));
      ctx.beginPath(); ctx.arc(x, y, r, Math.PI * 0.68, Math.PI * 1.32);
      ctx.closePath(); ctx.fillStyle = '#1f2937'; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, r - 3, 0, Math.PI * 2);
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 0.7; ctx.stroke();
      drawText(ctx, '47', x + 2, y - 3, '#1f2937', 8, 800);
      drawText(ctx, '25V', x + 2, y + 5, '#374151', 6, 700);
    }

    drawAtmega(ctx, x, y) {
      ctx.save();
      ctx.translate(x, y);
      // DIP-28: 14 legs along each long side.
      for (let i = 0; i < 14; i++) {
        const px = -87.75 + i * 13.5;
        box(ctx, px - 3, -27, 6, 54, 0.8, '#d1d5db', '#6b7280', 0.6);
      }
      box(ctx, -98, -20, 196, 40, 3, this.burnt ? '#1d1718' : '#171a1f', '#050607', 1.4);
      silkLine(ctx, [[-95, -17.5], [95, -17.5]], 0.3);
      ctx.beginPath(); ctx.arc(-98, 0, 6, -Math.PI / 2, Math.PI / 2);
      ctx.fillStyle = '#05070a'; ctx.fill();
      dot(ctx, -84, 11, 2.6, '#4b5563');
      drawText(ctx, 'ATMEL', 0, -8, '#aab4c0', 8, 700);
      drawText(ctx, 'ATMEGA328P-PU', 0, 6, '#f1f5f9', 11, 800);
      if (this.burnt || this.heat > 0.45) {
        ctx.strokeStyle = `rgba(248,113,113,${this.burnt ? 0.95 : this.heat})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(-52, -19); ctx.lineTo(-40, -5); ctx.lineTo(-50, 5); ctx.lineTo(-34, 19); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(56, -19); ctx.lineTo(44, -3); ctx.lineTo(60, 17); ctx.stroke();
      }
      ctx.restore();
    }

    drawDamage(ctx) {
      const { x, y } = ATMEGA;
      // Failure glow and warning badge, centred on the microcontroller.
      if (this.heat > 0.04 || this.burnt) {
        const alpha = Math.min(0.7, this.heat * 0.75);
        const glow = ctx.createRadialGradient(x, y, 5, x, y, 92);
        glow.addColorStop(0, `rgba(239,68,68,${alpha})`);
        glow.addColorStop(1, 'rgba(239,68,68,0)');
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 92, 0, Math.PI * 2); ctx.fill();
      }
      if (this.burnt) {
        ctx.save();
        ctx.translate(x, y); ctx.rotate(-0.1);
        box(ctx, -52, -18, 104, 36, 4, '#3f1015', '#f87171', 2);
        drawText(ctx, 'ATMEGA328P', 0, -6, '#fecaca', 10, 900);
        drawText(ctx, 'BURNED OUT', 0, 8, '#fca5a5', 9, 900);
        ctx.restore();
      } else if (this.fault) {
        box(ctx, x - 80, y + 14, 160, 18, 4, '#7f1d1d', '#fecaca', 0.8);
        drawText(ctx, 'OVERCURRENT / OVERVOLTAGE', x, y + 23.5, '#fee2e2', 8, 900);
      }
    }
  };
}
