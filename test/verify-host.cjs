// Host/settings verification for @onesnowmen/dsh-axonhub-trace-headers against the installed DSH schema implementation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const DIR = path.resolve(__dirname, '..');
const DSH_INSTALL = process.env.DSH_INSTALL_ROOT || path.dirname(process.execPath);
const ASAR = path.join(DSH_INSTALL, 'resources', 'app.asar', 'node_modules', '@deepseek-ai');
const z = require(path.join(ASAR, 'schemastery'));
let passed = 0;
const check = (name, fn) => { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('  FAIL ' + name + '\n       ' + (e && e.stack || e)); process.exitCode = 1; } };

// ---------- Copy of DSH's settings schema helpers (dsh-settings/src/schema.ts) ----------
function plainSchema(schema) {
  const result = new z(schema.toJSON());
  const walk = (node) => {
    delete node.meta.volatile;
    if (node.meta.role === 'secret') { delete node.meta.default; delete node.meta.required; }
    for (const child of Object.values(node.dict ?? {})) walk(child);
    if (node.inner) walk(node.inner);
    for (const child of node.list ?? []) walk(child);
  };
  walk(result);
  return result;
}
function volatileForm(schema) {
  if (schema.meta.volatile) return plainSchema(schema);
  if (schema.type === 'object') {
    const dict = Object.fromEntries(Object.entries(schema.dict ?? {}).flatMap(([key, child]) => {
      const field = volatileForm(child);
      return field === undefined ? [] : [[key, field]];
    }));
    return Object.keys(dict).length === 0 ? undefined : z.object(dict);
  }
  return undefined;
}
function projectForm(schema, value) {
  if (schema.type === 'object' && value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(schema.dict ?? {}).flatMap(([key, child]) => {
      const field = Reflect.get(value, key);
      return field === undefined ? [] : [[key, projectForm(child, field)]];
    }));
  }
  return value;
}
function isVolatilePath(schema, p) {
  if (schema.meta.volatile) return true;
  const [key, ...rest] = p;
  const child = key === undefined ? undefined : schema.dict?.[key];
  return child !== undefined && isVolatilePath(child, rest);
}
function isPlainObject(v) { if (typeof v !== 'object' || v === null || Array.isArray(v)) return false; const proto = Object.getPrototypeOf(v); return proto === Object.prototype || proto === null; }
function cloneJsonShaped(root) {
  const walk = (v) => {
    if (v === null) return v;
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v === 'object') {
      const out = {};
      for (const [k, c] of Object.entries(v)) { if (c !== undefined) out[k] = walk(c); }
      return out;
    }
    if (['string', 'number', 'boolean'].includes(typeof v)) return v;
    throw new TypeError('not JSON-shaped');
  };
  if (!isPlainObject(root)) throw new TypeError('Config root must be plain');
  return walk(root);
}
function applyPathOp(section, op, schema) {
  const edit = (input, p, node) => {
    const [head, ...rest] = p;
    if (head === undefined) return op.op === 'set' ? op.value : undefined;
    const value = input === undefined ? node?.meta.default : input;
    if (Array.isArray(value)) {
      if (!/^(0|[1-9][0-9]*)$/.test(head) || (Number(head) > value.length || Number(head) === value.length && (rest.length > 0 || op.op === 'unset'))) throw new TypeError('array index');
      const result = [...value]; const index = Number(head);
      if (rest.length === 0 && op.op === 'unset') result.splice(index, 1);
      else result[index] = edit(value[index], rest, node?.inner);
      return result;
    }
    const result = isPlainObject(value) ? { ...value } : {};
    const child = edit(Object.hasOwn(result, head) ? result[head] : undefined, rest, node?.dict?.[head] ?? node?.inner);
    if (child === undefined) Reflect.deleteProperty(result, head);
    else Object.defineProperty(result, head, { value: child, enumerable: true, writable: true, configurable: true });
    return result;
  };
  const result = edit(section, op.path, schema);
  if (!isPlainObject(result)) throw new TypeError('root must plain');
  return result;
}

(async () => {
  console.log('== Static / package');
  for (const f of ['package.json', 'locale/en.json', 'locale/zh.json']) check('valid JSON: ' + f, () => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
  check('client.js parses', () => new vm.Script(fs.readFileSync(path.join(DIR, 'client.js'), 'utf8'), { filename: 'client.js' }));
  check('engines.dsh admits tested 0.3/0.4 releases, including the running DSH, and rejects outside prereleases', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'package.json'), 'utf8'));
    const semver = createRequire(path.join(ASAR, 'dsh-plugin-manager', 'package.json'))('semver');
    const runtimeVersion = JSON.parse(fs.readFileSync(path.join(ASAR, 'dsh', 'package.json'), 'utf8')).version;
    const range = manifest.engines.dsh;
    for (const version of ['0.3.0-rc.3', '0.3.0-rc.5', '0.3.0', '0.3.9', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.1', '0.4.9']) {
      assert.equal(semver.satisfies(version, range, { includePrerelease: true }), true, `should admit ${version}`);
    }
    for (const version of ['0.3.0-rc.2', '0.4.0-alpha.3', '0.5.0-rc.1', '0.5.0']) {
      assert.equal(semver.satisfies(version, range, { includePrerelease: true }), false, `should reject ${version}`);
    }
    assert.equal(semver.satisfies(runtimeVersion, range, { includePrerelease: true }), true);
  });
  const mod = await import(pathToFileURL(path.join(DIR, 'index.js')).href);
  check('Host exports', () => assert.deepEqual(Object.keys(mod).sort(), ['Config', 'apply']));

  console.log('== Host Config and real Schemastery settings projection');
  const schema = mod.Config;
  check('valid config accepted', () => {
    const r = schema['~standard'].validate({ providers: { AxonHub: { enabled: true, threadHeader: true, traceHeader: true }, Second: { enabled: true } } });
    assert.equal(r.issues, undefined);
    assert.deepEqual(r.value, { providers: { AxonHub: { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: 'independent' }, Second: { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: 'independent' } } });
  });
  check('invalid config rejected', () => {
    assert.ok(schema['~standard'].validate({ providers: [] }).issues);
    assert.ok(schema['~standard'].validate({ providers: { A: { enabled: 'yes' } } }).issues);
    assert.ok(schema['~standard'].validate({ providers: { A: { traceHeader: 1 } } }).issues);
    assert.ok(schema['~standard'].validate({ providers: { A: { subagentCalls: 1 } } }).issues);
    assert.ok(schema['~standard'].validate({ providers: { A: { subagentCalls: 'shared-everything' } } }).issues);
  });
  check('subagent mode accepts independent, shared-thread and shared-trace; omission stays independent', () => {
    for (const mode of ['independent', 'shared-thread', 'shared-trace']) {
      const r = schema['~standard'].validate({ providers: { A: { enabled: true, subagentCalls: mode } } });
      assert.equal(r.issues, undefined, mode);
      assert.deepEqual(r.value.providers.A, { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: mode });
    }
    assert.equal(schema['~standard'].validate({ providers: { Legacy: { enabled: true, traceHeader: false } } }).value.providers.Legacy.subagentCalls, 'independent');
  });
  check('toJSON returns detached refs tree', () => {
    const j = schema.toJSON();
    assert.equal(typeof j.uid, 'string'); assert.ok(j.refs[j.uid]);
    assert.notEqual(schema.toJSON(), j);
    assert.equal(j.refs['2'].type, 'dict'); assert.equal(j.refs['2'].meta.volatile, true);
    const wire = Object.values(j.refs).find(ref => ref.type === 'union');
    assert.deepEqual(wire.list.map(uid => j.refs[uid].value), ['independent', 'shared-thread', 'shared-trace']);
    assert.equal(wire.meta.default, 'independent');
  });
  const compiled = new z(schema.toJSON());
  check('Schemastery reconstructs nested entry schema', () => {
    assert.equal(compiled.type, 'object');
    assert.equal(compiled.dict.providers.type, 'dict');
    assert.equal(typeof compiled.dict.providers.inner, 'function');
    assert.deepEqual(Object.keys(compiled.dict.providers.inner.dict), ['enabled', 'threadHeader', 'traceHeader', 'subagentCalls']);
    assert.equal(compiled.dict.providers.inner.dict.subagentCalls.type, 'union');
    assert.deepEqual(compiled.dict.providers.inner.dict.subagentCalls.list.map(item => item.value), ['independent', 'shared-thread', 'shared-trace']);
  });
  let form;
  check('volatileForm serves the namespace form', () => { form = volatileForm(schema); assert.ok(form); assert.equal(form.type, 'object'); });
  check('projectForm keeps effective values of every provider', () => {
    const effective = { providers: { AxonHub: { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: 'independent' }, CustomAPI: { enabled: false, threadHeader: true, traceHeader: true, subagentCalls: 'shared-trace' } } };
    assert.deepEqual(projectForm(form, effective), effective);
  });
  check('isVolatilePath accepts nested provider switches', () => {
    for (const p of [['providers'], ['providers', 'AxonHub'], ['providers', 'AxonHub', 'enabled'], ['providers', 'Any API', 'traceHeader'], ['providers', 'Any API', 'subagentCalls']]) assert.equal(isVolatilePath(schema, p), true, p.join('.'));
    assert.equal(isVolatilePath(schema, ['other']), false);
  });
  check('settings schema validates with defaults', () => {
    const resolved = form({ providers: { AxonHub: { enabled: true }, Second: { enabled: false } } });
    assert.deepEqual(resolved.providers.AxonHub, { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: 'independent' });
    assert.deepEqual(resolved.providers.Second, { enabled: false, threadHeader: true, traceHeader: true, subagentCalls: 'independent' });
  });
  check('Host schema accepts resolved effective config values', () => {
    let r; assert.doesNotThrow(() => { r = compiled({ providers: { AxonHub: { enabled: true, threadHeader: true, traceHeader: true } } }); });
    const plain = plainSchema(compiled.dict.providers)({ AxonHub: { enabled: true, threadHeader: true, traceHeader: true } });
    assert.deepEqual(plain, { AxonHub: { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: 'independent' } });
    assert.deepEqual(plainSchema(compiled.dict.providers)({ AxonHub: { enabled: true, subagentCalls: 'shared-trace' } }), { AxonHub: { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: 'shared-trace' } });
  });

  console.log('== Host runtime event logic');
  // A volatile config field's getter returns that field's value: here, the provider map itself.
  let current = { AxonHub: { enabled: true, threadHeader: true, traceHeader: true } };
  const live = { get: () => current };
  const listeners = new Map();
  mod.apply({ on(name, fn) { assert.equal(listeners.has(name), false, 'duplicate listener ' + name); listeners.set(name, fn); return () => listeners.delete(name); } }, { providers: live });
  check('listeners registered', () => assert.deepEqual([...listeners.keys()].sort(), ['agent/disposed', 'agent/inbox/claimed', 'agent/inbox/inserted', 'agent/pre-step', 'agent/status', 'llm-pi-ai/request-headers', 'subagent/start']));
  const request = (provider, sessionId, purpose) => {
    const map = new Map(); let nextCalls = 0;
    const headers = { set(k, v) { map.set(k, v); } };
    const req = { provider, sessionId, baseURL: 'https://testapi.030888.xyz/v1', ...(purpose === undefined ? {} : { purpose }) };
    const returned = listeners.get('llm-pi-ai/request-headers')(req, headers, () => { nextCalls++; return 'continued'; });
    assert.equal(returned, 'continued', 'must return next()'); assert.equal(nextCalls, 1, 'must call next once');
    return Object.fromEntries(map);
  };
  // Real runtime Agent shape (dsh-agent/src/types.ts, runtime-types.ts): `id` and `session.id`; no `sessionId`.
  const agentOf = sessionId => ({ id: sessionId, session: { id: sessionId } });
  const claim = (sessionId, turn) => listeners.get('agent/inbox/claimed')({ agent: agentOf(sessionId), message: { id: 'm' }, turn });
  const dispose = sessionId => listeners.get('agent/disposed')({ agent: agentOf(sessionId) });
  const status = (sessionId, next) => listeners.get('agent/status')({ agent: agentOf(sessionId), status: next });
  const both = (sessionId, turn) => ({ 'AH-Thread-Id': sessionId, 'AH-Trace-Id': sessionId + ':t' + turn });
  const threadOnly = sessionId => ({ 'AH-Thread-Id': sessionId });

  check('before any turn: only Thread, no bogus session-wide Trace', () => assert.deepEqual(request('AxonHub', 'sA'), { 'AH-Thread-Id': 'sA' }));
  check('auxiliary calls before any turn belong to the session Thread, never to a session-wide Trace', () => {
    for (const purpose of ['compaction', 'auto-review', 'session-title', 'timeline-report', 'translation', 'future-extension']) {
      assert.deepEqual(request('AxonHub', 'sA', purpose), threadOnly('sA'), purpose);
    }
  });
  claim('sA', 1);
  check('turn 1 first call', () => assert.deepEqual(request('AxonHub', 'sA'), both('sA', 1)));
  check('turn 1 repeated agent calls share the Trace', () => assert.deepEqual(request('AxonHub', 'sA'), both('sA', 1)));
  check('in-turn auto-review and compaction share the user turn Trace', () => {
    for (const purpose of ['compaction', 'auto-review']) assert.deepEqual(request('AxonHub', 'sA', purpose), both('sA', 1), purpose);
  });
  check('title generation and timeline reports stay independent even inside an active turn', () => {
    for (const purpose of ['session-title', 'timeline-report']) assert.deepEqual(request('AxonHub', 'sA', purpose), threadOnly('sA'), purpose);
  });
  check('rc.1 auxiliary-model translation is independent of the active turn and headers require a sessionId', () => {
    assert.deepEqual(request('AxonHub', 'sA', 'translation'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', undefined, 'translation'), {});
  });
  check('unknown and null purposes fail safe to session-scoped Thread only', () => {
    assert.deepEqual(request('AxonHub', 'sA', 'future-extension'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', null), threadOnly('sA'));
  });
  check('auxiliary calls never disturb ordinary calls in the same turn', () => {
    for (const purpose of ['session-title', 'timeline-report', 'translation', 'future-extension', 'auto-review', 'compaction']) request('AxonHub', 'sA', purpose);
    assert.deepEqual(request('AxonHub', 'sA'), both('sA', 1));
  });
  check('pre-step also arms the turn when claimed was not observed', () => {
    let nextCalls = 0;
    const returned = listeners.get('agent/pre-step')({ agent: agentOf('sB'), turn: 3, step: 1 }, () => { nextCalls++; return 'pre-next'; });
    assert.equal(returned, 'pre-next'); assert.equal(nextCalls, 1);
    assert.deepEqual(request('AxonHub', 'sB'), both('sB', 3));
    assert.deepEqual(request('AxonHub', 'sB', 'compaction'), both('sB', 3));
    assert.deepEqual(request('AxonHub', 'sB', 'auto-review'), both('sB', 3));
  });
  check('a new user turn rotates the Trace but keeps the Thread', () => {
    claim('sA', 2);
    assert.deepEqual(request('AxonHub', 'sA'), both('sA', 2));
    for (const purpose of ['compaction', 'auto-review']) assert.deepEqual(request('AxonHub', 'sA', purpose), both('sA', 2), purpose);
    for (const purpose of ['session-title', 'timeline-report', 'translation', 'future-extension']) assert.deepEqual(request('AxonHub', 'sA', purpose), threadOnly('sA'), purpose);
  });
  check('sessions are isolated', () => assert.deepEqual(request('AxonHub', 'sC'), { 'AH-Thread-Id': 'sC' }));
  check('unconfigured provider receives nothing, including auxiliary calls', () => {
    assert.deepEqual(request('OtherAPI', 'sA'), {});
    for (const purpose of ['compaction', 'auto-review', 'session-title', 'timeline-report', 'translation', 'future-extension']) assert.deepEqual(request('OtherAPI', 'sA', purpose), {}, purpose);
  });
  check('live config: enable another provider, disable Trace on AxonHub', () => {
    current = { AxonHub: { enabled: true, threadHeader: true, traceHeader: false }, OtherAPI: { enabled: true, threadHeader: true, traceHeader: true } };
    claim('sC', 1);
    assert.deepEqual(request('AxonHub', 'sA'), { 'AH-Thread-Id': 'sA' });
    assert.deepEqual(request('AxonHub', 'sA', 'auto-review'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', 'compaction'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', 'session-title'), threadOnly('sA'));
    assert.deepEqual(request('OtherAPI', 'sC'), both('sC', 1));
    for (const purpose of ['auto-review', 'compaction']) assert.deepEqual(request('OtherAPI', 'sC', purpose), both('sC', 1), purpose);
    for (const purpose of ['session-title', 'timeline-report', 'translation', 'future-extension']) assert.deepEqual(request('OtherAPI', 'sC', purpose), threadOnly('sC'), purpose);
  });
  check('Volatile-like getters for each switch are read live too', () => {
    const getters = { providers: { get: () => ({ AxonHub: { enabled: { get: () => true }, threadHeader: { get: () => true }, traceHeader: { get: () => true } } }) } };
    // Re-register a fresh plugin instance with getter-valued nested fields.
    const local = new Map();
    const m2 = mod; m2.apply({ on(name, fn) { local.set(name, fn); return () => {}; } }, getters);
    local.get('agent/inbox/claimed')({ agent: agentOf('sg'), turn: 7 });
    const h = new Map();
    local.get('llm-pi-ai/request-headers')({ provider: 'AxonHub', sessionId: 'sg' }, { set(k, v) { h.set(k, v); } }, () => 'next');
    assert.deepEqual(Object.fromEntries(h), { 'AH-Thread-Id': 'sg', 'AH-Trace-Id': 'sg:t7' });
    const aux = new Map();
    local.get('llm-pi-ai/request-headers')({ provider: 'AxonHub', sessionId: 'sg', purpose: 'auto-review' }, { set(k, v) { aux.set(k, v); } }, () => 'next');
    assert.deepEqual(Object.fromEntries(aux), { 'AH-Thread-Id': 'sg', 'AH-Trace-Id': 'sg:t7' });
    const report = new Map();
    local.get('llm-pi-ai/request-headers')({ provider: 'AxonHub', sessionId: 'sg', purpose: 'timeline-report' }, { set(k, v) { report.set(k, v); } }, () => 'next');
    assert.deepEqual(Object.fromEntries(report), { 'AH-Thread-Id': 'sg' });
  });
  check('idle ends the active turn: manual compaction after a turn cannot inherit its Trace', () => {
    current = { AxonHub: { enabled: true, threadHeader: true, traceHeader: true } };
    assert.deepEqual(request('AxonHub', 'sA', 'compaction'), both('sA', 2));
    status('sA', 'idle');
    assert.deepEqual(request('AxonHub', 'sA'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', 'compaction'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', 'auto-review'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', 'session-title'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', 'timeline-report'), threadOnly('sA'));
  });
  check('running status alone does not invent a turn; the next real turn rotates cleanly', () => {
    status('sA', 'running');
    assert.deepEqual(request('AxonHub', 'sA'), threadOnly('sA'));
    assert.deepEqual(request('AxonHub', 'sA', 'auto-review'), threadOnly('sA'));
    claim('sA', 3);
    assert.deepEqual(request('AxonHub', 'sA'), both('sA', 3));
    assert.deepEqual(request('AxonHub', 'sA', 'compaction'), both('sA', 3));
    assert.deepEqual(request('AxonHub', 'sA', 'auto-review'), both('sA', 3));
    assert.deepEqual(request('AxonHub', 'sA', 'session-title'), threadOnly('sA'));
  });
  check('idle for one agent does not clear another active turn', () => {
    claim('sD', 1); claim('sE', 1);
    status('sD', 'idle');
    assert.deepEqual(request('AxonHub', 'sD'), threadOnly('sD'));
    assert.deepEqual(request('AxonHub', 'sD', 'compaction'), threadOnly('sD'));
    assert.deepEqual(request('AxonHub', 'sE'), both('sE', 1));
    assert.deepEqual(request('AxonHub', 'sE', 'auto-review'), both('sE', 1));
    assert.deepEqual(request('AxonHub', 'sA'), both('sA', 3));
  });
  check('independent switches: Trace only permits causal calls while active, never title/report/manual compaction', () => {
    current = { AxonHub: { enabled: true, threadHeader: false, traceHeader: true } };
    claim('sF', 4);
    for (const purpose of [undefined, 'auto-review', 'compaction']) assert.deepEqual(request('AxonHub', 'sF', purpose), { 'AH-Trace-Id': 'sF:t4' }, String(purpose));
    for (const purpose of ['session-title', 'timeline-report', 'future-extension']) assert.deepEqual(request('AxonHub', 'sF', purpose), {}, purpose);
    status('sF', 'idle');
    assert.deepEqual(request('AxonHub', 'sF'), {});
    assert.deepEqual(request('AxonHub', 'sF', 'compaction'), {});
    assert.deepEqual(request('AxonHub', 'sF', 'auto-review'), {});
    current = { AxonHub: { enabled: true, threadHeader: true, traceHeader: true } };
    assert.deepEqual(request('AxonHub', 'sF', 'session-title'), threadOnly('sF'));
  });
  check('requests without a session identity receive no headers, ordinary or auxiliary', () => {
    claim('sN', 1);
    assert.deepEqual(request('AxonHub', undefined), {});
    for (const purpose of ['compaction', 'auto-review', 'session-title', 'timeline-report', 'future-extension']) assert.deepEqual(request('AxonHub', undefined, purpose), {}, purpose);
  });
  check('agent disposal clears active turn memory; no stale Trace fallback', () => {
    current = { AxonHub: { enabled: true, threadHeader: true, traceHeader: true } };
    claim('sB', 4);
    assert.deepEqual(request('AxonHub', 'sB'), both('sB', 4));
    dispose('sB');
    assert.deepEqual(request('AxonHub', 'sB'), threadOnly('sB'));
    assert.deepEqual(request('AxonHub', 'sB', 'compaction'), threadOnly('sB'));
    assert.deepEqual(request('AxonHub', 'sB', 'auto-review'), threadOnly('sB'));
  });
  check('idle event uses the real Agent id while session.id also works', () => {
    listeners.get('agent/inbox/claimed')({ agent: { id: 'idOnly' }, message: { id: 'm' }, turn: 1 });
    assert.deepEqual(request('AxonHub', 'idOnly'), both('idOnly', 1));
    listeners.get('agent/status')({ agent: { id: 'idOnly' }, status: 'idle' });
    assert.deepEqual(request('AxonHub', 'idOnly'), threadOnly('idOnly'));
    listeners.get('agent/inbox/claimed')({ agent: { session: { id: 'sessionOnly' } }, message: { id: 'm' }, turn: 2 });
    assert.deepEqual(request('AxonHub', 'sessionOnly'), both('sessionOnly', 2));
    listeners.get('agent/disposed')({ agent: { session: { id: 'sessionOnly' } } });
    assert.deepEqual(request('AxonHub', 'sessionOnly'), threadOnly('sessionOnly'));
  });
  check('disabled provider receives nothing', () => {
    current = { AxonHub: { enabled: false, threadHeader: true, traceHeader: true } };
    assert.deepEqual(request('AxonHub', 'sA'), {});
    for (const purpose of ['compaction', 'auto-review', 'session-title', 'timeline-report', 'future-extension']) assert.deepEqual(request('AxonHub', 'sA', purpose), {}, purpose);
  });

  console.log('== Settings write path (DSH settings.write equivalent)');
  // Simulate the profile's effective raw config after schema resolution. A fresh provider has only its touched field.
  let raw = { providers: { AxonHub: { enabled: true, threadHeader: true, traceHeader: true, subagentCalls: 'independent' } } };
  const edit = (change) => {
    const currentForm = projectForm(form, raw);
    const next = cloneJsonShaped(change(currentForm));
    const validatePaths = (value, node, p = []) => {
      for (const [k, c] of Object.entries(value)) {
        const target = [...p, k];
        if (isVolatilePath(schema, target)) continue;
        const field = Object.hasOwn(node.dict ?? {}, k) ? node.dict[k] : undefined;
        if (isPlainObject(c) && field !== undefined) validatePaths(c, field, target);
        else throw new Error('Config field "' + target.join('.') + '" is not volatile');
      }
    };
    validatePaths(next, form);
    const strip = (value, node, p = []) => {
      if (isVolatilePath(schema, p)) return {};
      const result = { ...value };
      for (const [k, field] of Object.entries(node.dict ?? {})) {
        const target = [...p, k];
        if (isVolatilePath(schema, target)) Reflect.deleteProperty(result, k);
        else if (isPlainObject(result[k]) && field.type === 'object') result[k] = strip(result[k], field, target);
      }
      return result;
    };
    raw = { ...strip(raw, form), ...next };
    return raw;
  };
  const mutate = ops => ops.reduce((value, op) => applyPathOp(value, op, schema), projectForm(form, raw));
  let after;
  check('enabling a new provider by path creates nested entry with single field', () => {
    after = edit(currentValue => applyPathOp(currentValue, { op: 'set', path: ['providers', 'Custom API', 'enabled'], value: true }, schema));
    assert.deepEqual(after.providers['Custom API'], { enabled: true });
    assert.deepEqual(projectForm(form, after).providers['Custom API'], { enabled: true });
  });
  check('existing providers are preserved and other switches remain writable', () => {
    after = edit(currentValue => applyPathOp(currentValue, { op: 'set', path: ['providers', 'AxonHub', 'traceHeader'], value: false }, schema));
    after = edit(currentValue => applyPathOp(currentValue, { op: 'set', path: ['providers', 'Custom API', 'traceHeader'], value: false }, schema));
    assert.deepEqual(after.providers.AxonHub, { enabled: true, threadHeader: true, traceHeader: false, subagentCalls: 'independent' });
    assert.deepEqual(after.providers['Custom API'], { enabled: true, traceHeader: false });
    const r = schema['~standard'].validate(after);
    assert.equal(r.issues, undefined);
    assert.deepEqual(r.value.providers['Custom API'], { enabled: true, threadHeader: true, traceHeader: false, subagentCalls: 'independent' });
  });
  check('subagent mode is writable per provider without changing other fields', () => {
    after = edit(currentValue => applyPathOp(currentValue, { op: 'set', path: ['providers', 'AxonHub', 'subagentCalls'], value: 'shared-trace' }, schema));
    after = edit(currentValue => applyPathOp(currentValue, { op: 'set', path: ['providers', 'Custom API', 'subagentCalls'], value: 'shared-thread' }, schema));
    assert.deepEqual(after.providers.AxonHub, { enabled: true, threadHeader: true, traceHeader: false, subagentCalls: 'shared-trace' });
    assert.deepEqual(after.providers['Custom API'], { enabled: true, traceHeader: false, subagentCalls: 'shared-thread' });
    const r = schema['~standard'].validate(after);
    assert.equal(r.issues, undefined);
    assert.equal(r.value.providers.AxonHub.subagentCalls, 'shared-trace');
    assert.equal(r.value.providers['Custom API'].subagentCalls, 'shared-thread');
  });
  check('client-facing snapshot reflects partial entries with Host-matching defaults', () => {
    const snapshot = projectForm(form, after);
    const ui = (providers, providerId) => {
      const entry = providers !== null && typeof providers === 'object' && Object.hasOwn(providers, providerId) && providers[providerId] !== null && typeof providers[providerId] === 'object' ? providers[providerId] : {};
      return { enabled: entry.enabled === true, threadHeader: entry.threadHeader !== false, traceHeader: entry.traceHeader !== false, subagentCalls: ['independent', 'shared-thread', 'shared-trace'].includes(entry.subagentCalls) ? entry.subagentCalls : 'independent' };
    };
    assert.deepEqual(ui(snapshot.providers, 'AxonHub'), { enabled: true, threadHeader: true, traceHeader: false, subagentCalls: 'shared-trace' });
    assert.deepEqual(ui(snapshot.providers, 'Custom API'), { enabled: true, threadHeader: true, traceHeader: false, subagentCalls: 'shared-thread' });
    assert.deepEqual(ui(snapshot.providers, 'Unseen'), { enabled: false, threadHeader: true, traceHeader: true, subagentCalls: 'independent' });
  });

  console.log('\n' + (process.exitCode ? 'SOME CHECKS FAILED' : 'ALL CHECKS PASSED: ' + passed));
})();
