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

const DEFAULT_ARDUINO_SKETCH = `void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH);
  delay(1000);
  digitalWrite(13, LOW);
  delay(1000);
}`;

const ARDUINO_TYPES = new Set([
  'void', 'bool', 'boolean', 'byte', 'char', 'short', 'int', 'long', 'float', 'double',
  'unsigned', 'signed', 'uint8_t', 'uint16_t', 'uint32_t', 'int8_t', 'int16_t', 'int32_t',
  'size_t', 'word', 'long long', 'unsigned long', 'signed long', 'unsigned int', 'signed int'
]);
const ARDUINO_CONSTANTS = {
  HIGH: 1, LOW: 0, INPUT: 'INPUT', OUTPUT: 'OUTPUT', INPUT_PULLUP: 'INPUT_PULLUP',
  LED_BUILTIN: 13, A0: 0, A1: 1, A2: 2, A3: 3, A4: 4, A5: 5,
  DEC: 10, HEX: 16, OCT: 8, BIN: 2, true: true, false: false
};

class ArduinoSketchError extends Error {
  constructor(message, line = 1) {
    super(message);
    this.name = 'ArduinoSketchError';
    this.line = Math.max(1, Number(line) || 1);
  }
}

class ArduinoSketchLexer {
  constructor(source) {
    this.macros = new Map();
    this.source = this.preprocess(String(source ?? ''));
  }

  preprocess(source) {
    const kept = [];
    const lines = source.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const define = line.match(/^\s*#\s*define\s+([A-Za-z_]\w*)\s+(.+?)\s*$/);
      if (define && !define[1].includes('(')) {
        this.macros.set(define[1], define[2].replace(/\/\/.*$/, '').trim());
        kept.push('');
      } else if (/^\s*#\s*(include|pragma|ifndef|ifdef|endif|else|elif|undef)\b/.test(line) || /^\s*#\s*$/.test(line)) {
        kept.push('');
      } else {
        kept.push(line);
      }
    }
    return kept.join('\n');
  }

  tokenize() {
    const tokens = [];
    const s = this.source;
    let i = 0, line = 1;
    const push = (type, value, tokenLine = line) => tokens.push({ type, value, line: tokenLine });
    while (i < s.length) {
      const ch = s[i];
      if (ch === '\n') { line++; i++; continue; }
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '/' && s[i + 1] === '/') {
        while (i < s.length && s[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && s[i + 1] === '*') {
        i += 2;
        while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) {
          if (s[i] === '\n') line++;
          i++;
        }
        i = Math.min(s.length, i + 2);
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch, startLine = line;
        let value = '';
        i++;
        while (i < s.length && s[i] !== quote) {
          if (s[i] === '\\' && i + 1 < s.length) {
            const next = s[i + 1];
            const escapes = { n: '\n', r: '\r', t: '\t', '0': '\0', '\\': '\\', '"': '"', "'": "'" };
            value += Object.prototype.hasOwnProperty.call(escapes, next) ? escapes[next] : next;
            i += 2;
          } else {
            if (s[i] === '\n') line++;
            value += s[i++];
          }
        }
        if (s[i] !== quote) throw new ArduinoSketchError('Unterminated string literal', startLine);
        i++;
        push(quote === '"' ? 'string' : 'char', value, startLine);
        continue;
      }
      const rest = s.slice(i);
      const number = rest.match(/^(?:0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[fFuUlL]*/);
      if (number) {
        const raw = number[0];
        push('number', raw.replace(/[fFuUlL]+$/, ''));
        i += raw.length;
        continue;
      }
      const ident = rest.match(/^[A-Za-z_]\w*/);
      if (ident) {
        const name = ident[0];
        const macro = this.macros.get(name);
        if (macro !== undefined) {
          const replacement = new ArduinoSketchLexer(macro);
          replacement.macros = this.macros;
          const expanded = replacement.tokenize().filter(t => t.type !== 'eof');
          for (const token of expanded) push(token.type, token.value, line);
        } else {
          push('id', name);
        }
        i += name.length;
        continue;
      }
      const op = ['++', '--', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '->'].find(v => s.startsWith(v, i));
      if (op) { push('op', op); i += op.length; continue; }
      if ('{}()[];,.?:+-*/%<>=!~&|^'.includes(ch)) { push('op', ch); i++; continue; }
      throw new ArduinoSketchError(`Unexpected character “${ch}”`, line);
    }
    tokens.push({ type: 'eof', value: '<eof>', line });
    return tokens;
  }
}

class ArduinoSketchParser {
  constructor(source) {
    this.tokens = new ArduinoSketchLexer(source).tokenize();
    this.pos = 0;
  }
  peek(offset = 0) { return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]; }
  is(value) { return this.peek().value === value; }
  take() { return this.tokens[this.pos++]; }
  expect(value, message = `Expected “${value}”`) {
    if (!this.is(value)) throw new ArduinoSketchError(message, this.peek().line);
    return this.take();
  }
  expectId(message = 'Expected an identifier') {
    if (this.peek().type !== 'id') throw new ArduinoSketchError(message, this.peek().line);
    return this.take();
  }
  isTypeStart() {
    let offset = 0;
    while (['const', 'volatile', 'unsigned', 'signed'].includes(this.peek(offset).value)) offset++;
    if (this.peek(offset).value === 'long' && this.peek(offset + 1).value === 'long') offset++;
    return ARDUINO_TYPES.has(this.peek(offset).value);
  }
  parseType() {
    const qualifiers = [];
    while (['const', 'volatile', 'unsigned', 'signed'].includes(this.peek().value)) qualifiers.push(this.take().value);
    let base = this.expectId('Expected a variable type').value;
    if (base === 'long' && this.is('long')) base += ` ${this.take().value}`;
    if (!ARDUINO_TYPES.has(base)) throw new ArduinoSketchError(`Unsupported type “${base}”`, this.peek(-1)?.line || this.peek().line);
    if (['unsigned', 'signed'].includes(qualifiers[qualifiers.length - 1]) && ['int', 'char', 'short', 'long'].includes(base)) base = `${qualifiers.pop()} ${base}`;
    return { type: base, constant: qualifiers.includes('const') };
  }
  parseProgram() {
    const globals = [];
    const functions = new Map();
    while (this.peek().type !== 'eof') {
      const start = this.peek();
      const typeInfo = this.parseType();
      const name = this.expectId('Expected a global variable or function name');
      if (this.is('(')) {
        this.take();
        const params = [];
        while (!this.is(')')) {
          if (this.peek().type === 'eof') throw new ArduinoSketchError('Expected “)” after parameters', this.peek().line);
          const paramType = this.parseType();
          const paramName = this.peek().type === 'id' ? this.take().value : `arg${params.length}`;
          params.push({ name: paramName, type: paramType.type });
          if (!this.is(',')) break;
          this.take();
        }
        this.expect(')');
        if (typeInfo.type !== 'void' && !['int', 'long', 'float', 'double', 'bool', 'boolean'].includes(typeInfo.type)) {
          throw new ArduinoSketchError(`Unsupported return type “${typeInfo.type}”`, start.line);
        }
        const body = this.parseBlock();
        if (functions.has(name.value)) throw new ArduinoSketchError(`Duplicate function “${name.value}”`, name.line);
        functions.set(name.value, { name: name.value, returnType: typeInfo.type, params, body, line: start.line });
      } else {
        const first = { name: name.value, init: this.is('=') ? (this.take(), this.parseExpression()) : null, constant: typeInfo.constant, line: name.line };
        globals.push({ type: typeInfo.type, declarations: [first], line: start.line });
        while (this.is(',')) {
          this.take();
          const next = this.expectId('Expected a variable name');
          const init = this.is('=') ? (this.take(), this.parseExpression()) : null;
          globals[globals.length - 1].declarations.push({ name: next.value, init, constant: typeInfo.constant, line: next.line });
        }
        this.expect(';', 'Expected “;” after global declaration');
      }
    }
    if (!functions.has('setup')) throw new ArduinoSketchError('Missing required void setup() function', 1);
    if (!functions.has('loop')) throw new ArduinoSketchError('Missing required void loop() function', 1);
    if (functions.get('setup').returnType !== 'void' || functions.get('loop').returnType !== 'void') {
      throw new ArduinoSketchError('setup() and loop() must both return void', 1);
    }
    if (functions.get('setup').params.length || functions.get('loop').params.length) {
      throw new ArduinoSketchError('setup() and loop() must not have parameters', 1);
    }
    return { globals, functions };
  }
  parseBlock() {
    const line = this.expect('{').line;
    const body = [];
    while (!this.is('}')) {
      if (this.peek().type === 'eof') throw new ArduinoSketchError('Unclosed code block', line);
      body.push(this.parseStatement());
    }
    this.take();
    return { kind: 'block', body, line };
  }
  parseVariableDeclaration(consumeSemicolon = true) {
    const start = this.peek();
    const typeInfo = this.parseType();
    const declarations = [];
    do {
      const name = this.expectId('Expected a variable name');
      const init = this.is('=') ? (this.take(), this.parseExpression()) : null;
      declarations.push({ name: name.value, init, constant: typeInfo.constant, line: name.line });
      if (!this.is(',')) break;
      this.take();
    } while (true);
    if (consumeSemicolon) this.expect(';', 'Expected “;” after variable declaration');
    return { kind: 'vars', type: typeInfo.type, declarations, line: start.line };
  }
  parseStatement() {
    const token = this.peek();
    if (this.is('{')) return this.parseBlock();
    if (this.is(';')) { this.take(); return { kind: 'empty', line: token.line }; }
    if (this.is('if')) {
      this.take(); this.expect('('); const test = this.parseExpression(); this.expect(')');
      const consequent = this.parseStatement();
      const alternate = this.is('else') ? (this.take(), this.parseStatement()) : null;
      return { kind: 'if', test, consequent, alternate, line: token.line };
    }
    if (this.is('while')) {
      this.take(); this.expect('('); const test = this.parseExpression(); this.expect(')');
      return { kind: 'while', test, body: this.parseStatement(), line: token.line };
    }
    if (this.is('for')) {
      this.take(); this.expect('(');
      let init = null;
      if (!this.is(';')) init = this.isTypeStart() ? this.parseVariableDeclaration(false) : this.parseExpression();
      this.expect(';', 'Expected first “;” in for loop');
      const test = this.is(';') ? null : this.parseExpression();
      this.expect(';', 'Expected second “;” in for loop');
      const update = this.is(')') ? null : this.parseExpression();
      this.expect(')');
      return { kind: 'for', init, test, update, body: this.parseStatement(), line: token.line };
    }
    if (this.is('break') || this.is('continue')) {
      const kind = this.take().value; this.expect(';'); return { kind, line: token.line };
    }
    if (this.is('return')) {
      this.take(); const value = this.is(';') ? null : this.parseExpression(); this.expect(';');
      return { kind: 'return', value, line: token.line };
    }
    if (this.isTypeStart()) return this.parseVariableDeclaration(true);
    const expression = this.parseExpression();
    this.expect(';', 'Expected “;” after expression');
    return { kind: 'expr', expression, line: token.line };
  }
  parseExpression(min = 1) {
    let left = this.parseUnary();
    while (true) {
      const op = this.peek().value;
      if (op === '?' && min <= 2) {
        this.take(); const consequent = this.parseExpression(); this.expect(':');
        const alternate = this.parseExpression(2);
        left = { kind: 'conditional', test: left, consequent, alternate, line: left.line };
        continue;
      }
      const precedence = this.precedence(op);
      if (precedence < min) break;
      this.take();
      const rightAssociative = ['=', '+=', '-=', '*=', '/=', '%='].includes(op);
      const right = this.parseExpression(precedence + (rightAssociative ? 0 : 1));
      left = { kind: rightAssociative ? 'assign' : 'binary', op, left, right, line: left.line };
    }
    return left;
  }
  precedence(op) {
    return ({ '=': 1, '+=': 1, '-=': 1, '*=': 1, '/=': 1, '%=': 1,
      '||': 3, '&&': 4, '|': 5, '^': 6, '&': 7, '==': 8, '!=': 8,
      '<': 9, '>': 9, '<=': 9, '>=': 9, '<<': 10, '>>': 10,
      '+': 11, '-': 11, '*': 12, '/': 12, '%': 12 })[op] ?? 0;
  }
  parseUnary() {
    const token = this.peek();
    if (['!', '~', '+', '-', '++', '--'].includes(token.value)) {
      this.take(); return { kind: 'unary', op: token.value, value: this.parseUnary(), line: token.line };
    }
    let value;
    if (this.is('(')) {
      this.take(); value = this.parseExpression(); this.expect(')');
    } else if (token.type === 'number') {
      this.take(); const n = token.value.startsWith('0x') || token.value.startsWith('0X') ? parseInt(token.value, 16) : Number(token.value);
      value = { kind: 'literal', value: n, line: token.line };
    } else if (token.type === 'string' || token.type === 'char') {
      this.take(); value = { kind: 'literal', value: token.value, line: token.line };
    } else if (token.type === 'id') {
      this.take(); value = { kind: 'identifier', name: token.value, line: token.line };
    } else {
      throw new ArduinoSketchError(`Unexpected token “${token.value}” in expression`, token.line);
    }
    while (true) {
      if (this.is('(')) {
        const line = this.take().line, args = [];
        while (!this.is(')')) {
          args.push(this.parseExpression());
          if (!this.is(',')) break;
          this.take();
        }
        this.expect(')'); value = { kind: 'call', callee: value, args, line }; continue;
      }
      if (this.is('.')) {
        this.take(); const property = this.expectId('Expected a member name');
        value = { kind: 'member', object: value, property: property.value, line: property.line }; continue;
      }
      if (this.is('++') || this.is('--')) {
        const op = this.take(); value = { kind: 'postfix', op: op.value, value, line: op.line }; continue;
      }
      break;
    }
    return value;
  }
}

class ArduinoSketchEnvironment {
  constructor(parent = null) { this.parent = parent; this.values = new Map(); this.constants = new Set(); }
  define(name, value, constant = false) { this.values.set(name, value); if (constant) this.constants.add(name); }
  has(name) { return this.values.has(name) || !!this.parent?.has(name); }
  get(name, line = 1) {
    if (this.values.has(name)) return this.values.get(name);
    if (this.parent) return this.parent.get(name, line);
    throw new ArduinoSketchError(`“${name}” was not declared in this scope`, line);
  }
  set(name, value, line = 1) {
    if (this.values.has(name)) {
      if (this.constants.has(name)) throw new ArduinoSketchError(`Cannot assign to const variable “${name}”`, line);
      this.values.set(name, value); return value;
    }
    if (this.parent?.has(name)) return this.parent.set(name, value, line);
    throw new ArduinoSketchError(`“${name}” was not declared in this scope`, line);
  }
}

class ArduinoSketchBreak extends Error {}
class ArduinoSketchContinue extends Error {}
class ArduinoSketchReturn extends Error { constructor(value) { super(); this.value = value; } }

class ArduinoSketchRunner {
  constructor(board, program) {
    this.board = board;
    this.program = program;
    this.simulationTime = 0;
    this.startTime = 0;
    this.waitUntil = 0;
    this.phase = 'setup';
    this.error = null;
    this.globalEnv = new ArduinoSketchEnvironment();
    for (const [name, value] of Object.entries(ARDUINO_CONSTANTS)) this.globalEnv.define(name, value, true);
    this.globalEnv.define('Serial', { serial: true }, true);
    try {
      for (const declaration of program.globals) this.declareVariables(declaration, this.globalEnv);
      this.generator = this.invokeFunction('setup');
    } catch (error) {
      this.error = this.normalizeError(error, 1);
      this.generator = null;
    }
  }
  normalizeError(error, line = 1) {
    return error instanceof ArduinoSketchError ? error : new ArduinoSketchError(error?.message || String(error), line);
  }
  declareVariables(node, env) {
    for (const item of node.declarations) {
      const value = item.init ? this.evaluate(item.init, env) : 0;
      env.define(item.name, value, item.constant);
    }
  }
  *invokeFunction(name) {
    const fn = this.program.functions.get(name);
    if (!fn) throw new ArduinoSketchError(`Function “${name}” is not defined`, 1);
    const env = new ArduinoSketchEnvironment(this.globalEnv);
    try { yield* this.executeStatement(fn.body, env); }
    catch (signal) { if (!(signal instanceof ArduinoSketchReturn)) throw signal; }
  }
  *executeStatement(node, parentEnv) {
    yield node.line || 1;
    switch (node.kind) {
      case 'empty': return;
      case 'block': {
        const env = new ArduinoSketchEnvironment(parentEnv);
        for (const child of node.body) yield* this.executeStatement(child, env);
        return;
      }
      case 'vars': this.declareVariables(node, parentEnv); return;
      case 'expr': this.evaluate(node.expression, parentEnv); return;
      case 'if':
        if (this.truthy(this.evaluate(node.test, parentEnv))) yield* this.executeStatement(node.consequent, parentEnv);
        else if (node.alternate) yield* this.executeStatement(node.alternate, parentEnv);
        return;
      case 'while':
        while (this.truthy(this.evaluate(node.test, parentEnv))) {
          try { yield* this.executeStatement(node.body, parentEnv); }
          catch (signal) { if (signal instanceof ArduinoSketchBreak) break; if (!(signal instanceof ArduinoSketchContinue)) throw signal; }
        }
        return;
      case 'for': {
        const env = new ArduinoSketchEnvironment(parentEnv);
        if (node.init) {
          if (node.init.kind === 'vars') this.declareVariables(node.init, env);
          else this.evaluate(node.init, env);
        }
        while (!node.test || this.truthy(this.evaluate(node.test, env))) {
          let shouldBreak = false;
          try { yield* this.executeStatement(node.body, env); }
          catch (signal) {
            if (signal instanceof ArduinoSketchBreak) shouldBreak = true;
            else if (!(signal instanceof ArduinoSketchContinue)) throw signal;
          }
          if (shouldBreak) break;
          if (node.update) this.evaluate(node.update, env);
        }
        return;
      }
      case 'break': throw new ArduinoSketchBreak();
      case 'continue': throw new ArduinoSketchContinue();
      case 'return': throw new ArduinoSketchReturn(node.value ? this.evaluate(node.value, parentEnv) : undefined);
      default: throw new ArduinoSketchError(`Unsupported statement “${node.kind}”`, node.line);
    }
  }
  truthy(value) { return !!value; }
  evaluate(node, env) {
    switch (node.kind) {
      case 'literal': return node.value;
      case 'identifier': return env.get(node.name, node.line);
      case 'member': {
        const object = this.evaluate(node.object, env);
        if (object?.serial) return { serialMethod: node.property };
        throw new ArduinoSketchError(`Unknown member “${node.property}”`, node.line);
      }
      case 'call': return this.call(node, env);
      case 'conditional': return this.truthy(this.evaluate(node.test, env)) ? this.evaluate(node.consequent, env) : this.evaluate(node.alternate, env);
      case 'unary': {
        if (node.op === '++' || node.op === '--') {
          const old = this.readLValue(node.value, env);
          this.writeLValue(node.value, env, Number(old) + (node.op === '++' ? 1 : -1));
          return Number(old) + (node.op === '++' ? 1 : -1);
        }
        const value = this.evaluate(node.value, env);
        if (node.op === '!') return !value;
        if (node.op === '~') return ~Number(value);
        if (node.op === '-') return -Number(value);
        return Number(value);
      }
      case 'postfix': {
        const old = this.readLValue(node.value, env);
        this.writeLValue(node.value, env, Number(old) + (node.op === '++' ? 1 : -1));
        return old;
      }
      case 'assign': {
        const right = this.evaluate(node.right, env);
        if (node.op === '=') return this.writeLValue(node.left, env, right);
        const current = this.readLValue(node.left, env);
        const op = node.op[0];
        return this.writeLValue(node.left, env, this.binary(op, current, right, node.line));
      }
      case 'binary': {
        const left = this.evaluate(node.left, env);
        if (node.op === '&&' && !left) return false;
        if (node.op === '||' && left) return true;
        const right = this.evaluate(node.right, env);
        return this.binary(node.op, left, right, node.line);
      }
      default: throw new ArduinoSketchError(`Unsupported expression “${node.kind}”`, node.line);
    }
  }
  readLValue(node, env) {
    if (node.kind === 'identifier') return env.get(node.name, node.line);
    throw new ArduinoSketchError('Invalid assignment target', node.line);
  }
  writeLValue(node, env, value) {
    if (node.kind === 'identifier') return env.set(node.name, value, node.line);
    throw new ArduinoSketchError('Invalid assignment target', node.line);
  }
  binary(op, a, b, line) {
    switch (op) {
      case '+': return typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : Number(a) + Number(b);
      case '-': return Number(a) - Number(b);
      case '*': return Number(a) * Number(b);
      case '/': if (Number(b) === 0) throw new ArduinoSketchError('Division by zero', line); return Number(a) / Number(b);
      case '%': if (Number(b) === 0) throw new ArduinoSketchError('Division by zero', line); return Number(a) % Number(b);
      case '==': return a == b; // Arduino's usual numeric coercion semantics.
      case '!=': return a != b;
      case '<': return a < b;
      case '>': return a > b;
      case '<=': return a <= b;
      case '>=': return a >= b;
      case '&': return Number(a) & Number(b);
      case '|': return Number(a) | Number(b);
      case '^': return Number(a) ^ Number(b);
      case '<<': return Number(a) << Number(b);
      case '>>': return Number(a) >> Number(b);
      case '&&': return this.truthy(a) && this.truthy(b);
      case '||': return this.truthy(a) || this.truthy(b);
      default: throw new ArduinoSketchError(`Unsupported operator “${op}”`, line);
    }
  }
  call(node, env) {
    const args = node.args.map(arg => this.evaluate(arg, env));
    if (node.callee.kind === 'member') {
      const target = this.evaluate(node.callee.object, env);
      if (target?.serial) {
        const method = node.callee.property;
        if (method === 'begin') { this.board.serialBaud = Math.max(1, Number(args[0]) || 9600); this.board._serialRevision++; return; }
        if (method === 'print' || method === 'println') {
          const value = args.length ? args[0] : '';
          this.board.appendSerial(String(value) + (method === 'println' ? '\n' : ''));
          this.board.txPulse = Math.max(this.board.txPulse, 0.07);
          return;
        }
        throw new ArduinoSketchError(`Serial.${method}() is not supported`, node.line);
      }
    }
    if (node.callee.kind !== 'identifier') throw new ArduinoSketchError('Unsupported function call', node.line);
    const name = node.callee.name;
    const a = args;
    const board = this.board;
    switch (name) {
      case 'pinMode': board.setPinMode(a[0], a[1]); return;
      case 'digitalWrite': board.digitalWrite(a[0], a[1]); return;
      case 'digitalRead': return board.digitalRead(a[0]) ? 1 : 0;
      case 'analogRead': return board.analogRead(a[0]);
      case 'analogWrite': board.analogWrite(a[0], a[1]); return;
      case 'delay': this.waitUntil = Math.max(this.waitUntil, this.simulationTime + Math.max(0, Number(a[0]) || 0) / 1000); return;
      case 'millis': return Math.floor(Math.max(0, this.simulationTime - this.startTime) * 1000);
      case 'micros': return Math.floor(Math.max(0, this.simulationTime - this.startTime) * 1000000);
      case 'constrain': return Math.min(Number(a[2]), Math.max(Number(a[1]), Number(a[0])));
      case 'map': return (Number(a[0]) - Number(a[1])) * (Number(a[4]) - Number(a[3])) / (Number(a[2]) - Number(a[1])) + Number(a[3]);
      case 'min': return Math.min(...a.map(Number));
      case 'max': return Math.max(...a.map(Number));
      case 'abs': return Math.abs(Number(a[0]));
      case 'sqrt': return Math.sqrt(Number(a[0]));
      case 'round': return Math.round(Number(a[0]));
      case 'sin': return Math.sin(Number(a[0]));
      case 'cos': return Math.cos(Number(a[0]));
      case 'random': return a.length > 1 ? Math.floor(Math.random() * (Number(a[1]) - Number(a[0]))) + Number(a[0]) : Math.floor(Math.random() * Math.max(1, Number(a[0])));
      default: throw new ArduinoSketchError(`Unknown function “${name}()”`, node.line);
    }
  }
  tick(dt) {
    if (this.error || !this.generator) return;
    this.simulationTime += Math.max(0, Number(dt) || 0);
    if (this.simulationTime + 1e-9 < this.waitUntil) return;
    let budget = 600;
    while (budget-- > 0 && !this.error) {
      try {
        const result = this.generator.next();
        if (!result.done && Number.isFinite(result.value)) this.currentLine = result.value;
        if (result.done) {
          if (this.phase === 'setup') {
            this.phase = 'loop';
            this.generator = this.invokeFunction('loop');
          } else {
            this.generator = this.invokeFunction('loop');
          }
        }
        if (this.simulationTime + 1e-9 < this.waitUntil) break;
      } catch (error) {
        this.error = this.normalizeError(error, this.currentLine || 1);
        this.generator = null;
        this.board.appendSerial(`\n[Runtime error, line ${this.error.line}] ${this.error.message}\n`);
      }
    }
  }
}

function compileArduinoSketch(source) {
  try {
    const program = new ArduinoSketchParser(source).parseProgram();
    return { ok: true, program };
  } catch (error) {
    const normalized = error instanceof ArduinoSketchError ? error : new ArduinoSketchError(error.message || String(error), 1);
    return { ok: false, error: normalized, message: normalized.message, line: normalized.line };
  }
}

const MODES = new Set(['INPUT', 'INPUT_PULLUP', 'OUTPUT']);
const PWM_PINS = new Set([3, 5, 6, 9, 10, 11]);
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
      this.blinkEnabled = true;
      this.blinkLevel = true;
      this.blinkElapsed = 0;
      this.pinModes = Array(14).fill('INPUT');
      this.pinModes[13] = 'OUTPUT';
      this.outputLevels = Array(14).fill(false);
      this.outputLevels[13] = true;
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
      this.pwmValues = Array(14).fill(-1);
      this.sketchCode = DEFAULT_ARDUINO_SKETCH;
      this.sketchRunning = false;
      this._sketchRunner = null;
      this.serialOutput = '';
      this.serialBaud = 9600;
      this._serialRevision = 0;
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
    get d13ManualLevel() { return !!this.outputLevels[13]; }
    set d13ManualLevel(value) { this.outputLevels[13] = !!value; this.blinkEnabled = false; this.pinModes[13] = 'OUTPUT'; }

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
            const fraction = d === 13 && this.blinkEnabled ? (this.blinkLevel ? 1 : 0) : this.pinOutputFraction(d);
            guess[n[DIGITAL_TERMINAL[d]]] = groundV + (guess[n[21]] - groundV) * fraction;
          } else if (this.pinModes[d] === 'INPUT_PULLUP' && railsPowered) {
            guess[n[DIGITAL_TERMINAL[d]]] = guess[n[21]] || groundV;
          }
        }
      }
    }

    getProperties() {
      return [
        { key: 'usbPlugged', label: 'USB 5V cable plugged', type: 'checkbox' },
        ...(!this.sketchRunning ? [{ key: 'blinkEnabled', label: 'Built-in D13 Blink test', type: 'checkbox' }] : []),
        { key: 'd13ManualLevel', label: 'D13 manual level', type: 'checkbox' },
        { type: 'button', label: '↻ Press RESET', action: board => board.resetMCU() },
        { type: 'button', label: 'Replace ATmega328P', action: board => board.replaceChip() },
      ];
    }

    getReadout() {
      const a = this.analogValues.map((v, i) => `A${i} ${v.toFixed(2)}V`).join(' · ');
      const supply = `5V ${this.railVoltage.toFixed(2)}V · VIN ${this.vinVoltage.toFixed(2)}V`;
      if (this.burnt) return `ATmega328P BURNT · ${this.fault || 'MCU failure'} · ${supply}`;
      if (this.fault) return `OVERHEATING · ${this.fault} · ${supply}`;
      return `${this.powered ? 'Powered' : 'Unpowered'} · ${supply} · USB ${this.usbCurrent.toFixed(3)}A · ${a}`;
    }

    getWarnings() {
      if (this.burnt) return { level: 'danger', text: `Arduino ATmega328P burned out: ${this.fault || 'electrical fault'}. Replace the MCU after removing the simulated fault.` };
      if (this.fault && this.heat > 0.08) return { level: 'warn', text: `Arduino Uno overheating: ${this.fault}.` };
      if (this.usbFuseTripped) return { level: 'warn', text: 'Arduino USB 500mA resettable fuse tripped; unplug USB and clear the simulated short.' };
      return null;
    }

    serializeProps() {
      return {
        usbPlugged: this.usbPlugged,
        usbFuseTripped: this.usbFuseTripped,
        blinkEnabled: this.blinkEnabled,
        blinkLevel: this.blinkLevel,
        pinModes: this.pinModes.slice(),
        outputLevels: this.outputLevels.slice(),
        pwmValues: this.pwmValues.slice(),
        sketchCode: this.sketchCode,
        sketchRunning: this.sketchRunning,
        burnt: this.burnt,
        fault: this.fault,
      };
    }

    deserializeProps(data = {}) {
      this.usbPlugged = data.usbPlugged !== false;
      this.usbFuseTripped = !!data.usbFuseTripped;
      this.blinkEnabled = data.blinkEnabled !== false;
      this.blinkLevel = data.blinkLevel !== false;
      if (Array.isArray(data.pinModes)) {
        this.pinModes = Array.from({ length: 14 }, (_, i) => MODES.has(data.pinModes[i]) ? data.pinModes[i] : 'INPUT');
      }
      if (Array.isArray(data.outputLevels)) this.outputLevels = Array.from({ length: 14 }, (_, i) => !!data.outputLevels[i]);
      if (Array.isArray(data.pwmValues)) this.pwmValues = Array.from({ length: 14 }, (_, i) => Number.isFinite(Number(data.pwmValues[i])) ? Number(data.pwmValues[i]) : -1);
      this.sketchCode = typeof data.sketchCode === 'string' ? data.sketchCode : DEFAULT_ARDUINO_SKETCH;
      this.sketchRunning = false;
      this._sketchRunner = null;
      this.burnt = !!data.burnt;
      this.fault = this.burnt ? (data.fault || 'stored chip failure') : null;
      this.pinModes[13] = this.blinkEnabled ? 'OUTPUT' : this.pinModes[13];
      if (data.sketchRunning && !this.burnt) this.uploadSketch(this.sketchCode);
    }

    verifySketch(source = this.sketchCode) {
      return compileArduinoSketch(source);
    }

    uploadSketch(source = this.sketchCode) {
      const result = compileArduinoSketch(source);
      if (!result.ok) return result;
      if (this.burnt) return { ok: false, message: 'ATmega328P is burnt. Replace the MCU before uploading.', line: 1 };
      this.sketchCode = String(source);
      this.blinkEnabled = false;
      this.blinkElapsed = 0;
      this.blinkLevel = false;
      this.pinModes = Array(14).fill('INPUT');
      this.outputLevels = Array(14).fill(false);
      this.pwmValues = Array(14).fill(-1);
      this._sketchRunner = new ArduinoSketchRunner(this, result.program);
      this.sketchRunning = !this._sketchRunner.error;
      this.serialOutput = '';
      this.serialBaud = 9600;
      this._serialRevision++;
      this.txPulse = 0.35;
      this.rxPulse = 0.35;
      this._lastStampSignature = null;
      if (this._sketchRunner.error) {
        return { ok: false, message: this._sketchRunner.error.message, line: this._sketchRunner.error.line };
      }
      return { ok: true };
    }

    appendSerial(text) {
      this.serialOutput = (this.serialOutput + String(text)).slice(-24000);
      this._serialRevision++;
    }

    clearSerialMonitor() {
      this.serialOutput = '';
      this._serialRevision++;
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
      const high = !!value;
      if (this.pinModes[index] !== 'OUTPUT') {
        this.pinModes[index] = high ? 'INPUT_PULLUP' : 'INPUT';
      } else {
        this.outputLevels[index] = high;
        this.pwmValues[index] = -1;
      }
      if (index === 13 && this.blinkEnabled) this.blinkEnabled = false;
      return true;
    }

    analogWrite(pin, value) {
      const index = Number(pin);
      if (!Number.isInteger(index) || index < 0 || index > 13) return false;
      const amount = Math.round(clamp(Number(value) || 0, 0, 255));
      this.pinModes[index] = 'OUTPUT';
      if (!PWM_PINS.has(index)) {
        this.outputLevels[index] = amount >= 128;
        this.pwmValues[index] = -1;
      } else {
        this.pwmValues[index] = amount;
        this.outputLevels[index] = amount > 0;
      }
      if (index === 13 && this.blinkEnabled) this.blinkEnabled = false;
      return true;
    }

    pinOutputFraction(pin) {
      const index = Number(pin);
      if (this.pwmValues[index] >= 0) return clamp(this.pwmValues[index] / 255, 0, 1);
      return this.outputLevels[index] ? 1 : 0;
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
      this.resetHeld = 0.12;
      if (!this.burnt) this.fault = null;
      if (this.sketchRunning || this._sketchRunner) {
        const result = this.uploadSketch(this.sketchCode);
        if (!result.ok) this.appendSerial(`\n[Reset failed] ${result.message}\n`);
      } else {
        this.blinkElapsed = 0;
        this.blinkLevel = true;
        this.outputLevels[13] = true;
      }
    }

    replaceChip() {
      this.burnt = false;
      this.fault = null;
      this.heat = 0;
      this.blinkElapsed = 0;
      this.blinkLevel = true;
      this.outputLevels[13] = true;
      if (this.sketchCode && this.sketchCode !== DEFAULT_ARDUINO_SKETCH) this.uploadSketch(this.sketchCode);
    }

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
      const signature = `${this.usbPlugged}|${this.usbFuseTripped}|${this.burnt}|${this.blinkEnabled}|${this.blinkLevel}|${this.pinModes.join(',')}|${this.outputLevels.join(',')}|${this.pwmValues.join(',')}`;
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
            const fraction = d === 13 && this.blinkEnabled ? (this.blinkLevel ? 1 : 0) : this.pinOutputFraction(d);
            if (fraction > 0) {
              limitedNorton(mna, node, n5, (fraction - 1) * v5, 30, 0.04, (guess[node] || 0) - (guess[n5] || 0));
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
          const fraction = d === 13 && this.blinkEnabled ? (this.blinkLevel ? 1 : 0) : this.pinOutputFraction(d);
          const target = this.railVoltage * fraction;
          const current = clamp((target - this.pinVoltages[term]) / 30, -0.04, 0.04);
          this._driveCurrents[d] = current;
          // PWM is represented by its time-averaged rail voltage in the MNA solve.
          inject(term, current);
          if (fraction > 0) inject(21, -current);
          else inject(22, -current);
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
      if (this.resetHeld > 0) this.resetHeld = Math.max(0, this.resetHeld - dt);
      if (!this.burnt && this.powered && this.blinkEnabled) {
        this.blinkElapsed += dt;
        while (this.blinkElapsed >= 0.5) {
          this.blinkElapsed -= 0.5;
          this.blinkLevel = !this.blinkLevel;
          this.outputLevels[13] = this.blinkLevel;
        }
      } else if (!this.powered && this.blinkEnabled) {
        this.blinkLevel = false;
      }
      if (this.sketchRunning && this._sketchRunner && !this.burnt && this.powered) {
        this._sketchRunner.tick(dt);
        if (this._sketchRunner.error) {
          this.sketchRunning = false;
          this.appendSerial(`\n[Sketch stopped, line ${this._sketchRunner.error.line}] ${this._sketchRunner.error.message}\n`);
        }
      }

      this.txPulse = Math.max(0, this.txPulse - dt);
      this.rxPulse = Math.max(0, this.rxPulse - dt);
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
      const led13Lit = this.sketchRunning ? this.pinOutputFraction(13) > 0.02 : this.blinkLevel;
      this.drawLed(ctx, -47, -61, '#ffd21f', 'L', this.powered && led13Lit && mcuAlive);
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
