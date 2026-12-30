// Client-half smoke test with a minimal React hook shim and fake DSH client services.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
let passed = 0;
const pending = [];
const check = (name, fn) => {
  const done = () => { passed++; console.log('  ok  ' + name); };
  const fail = e => { console.log('  FAIL ' + name + '\n       ' + (e && e.stack || e)); process.exitCode = 1; };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') pending.push(result.then(done, fail));
    else done();
  } catch (e) { fail(e); }
};
async function main() {
  let definition;
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '..', 'client.js'), 'utf8'), { window: { __ModuleLoader__: { load(d) { definition = d; } } } }, { filename: 'client.js' });
  check('registers lazy-CJS module under package id', () => assert.equal(definition.id, '@onesnowmen/dsh-axonhub-trace-headers'));

  const hookState = { cursor: 0, states: [] };
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) }; },
    useCallback(fn) { return fn; },
    useState(initial) {
      const i = hookState.cursor++;
      if (!(i in hookState.states)) hookState.states[i] = typeof initial === 'function' ? initial() : initial;
      return [hookState.states[i], value => { hookState.states[i] = value; }];
    },
    useSyncExternalStore(subscribe, getSnapshot) { assert.equal(typeof subscribe, 'function'); return getSnapshot(); },
  };
  const mod = definition.factory(name => { assert.equal(name, 'react'); return React; });
  check('exports Cordis client plugin', () => { assert.deepEqual([...mod.inject], ['slots', 'configForms', 'locale']); assert.equal(typeof mod.apply, 'function'); });

  const dictionaries = {};
  const disposers = [];
  const registrations = [];
  let snapshot = { status: 'ready', writable: true, value: { providers: {
    AxonHub: { enabled: true, threadHeader: true, traceHeader: false, subagentCalls: 'shared-trace' },
    'Custom API': { enabled: true },
  } } };
  let rejectMutate = false;
  const mutations = [];
  const form = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate: async ops => { mutations.push(ops); return !rejectMutate; },
  };
  const ctx = {
    locale: {
      register(ns, dictOrLang, maybe) { assert.equal(dictOrLang && typeof dictOrLang, 'object'); assert.equal(maybe, undefined); dictionaries[ns] = dictOrLang; return () => {}; },
      bind(ns) { return key => (dictionaries[ns].zh[key] ?? key); },
    },
    configForms: {
      get(id) { registrations.push(['configForms.get', id]); return form; },
      whileServed(ns, register) { const off = register(new Set(ns)); return () => off?.(); },
    },
    slots: {
      inject(name, cb) { return cb(); },
      register(descriptor, component) { registrations.push(['slots.register', descriptor, component]); return () => {}; },
    },
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  };
  let Component;
  check('apply wires dictionary, config form and provider-card slot', () => {
    mod.apply(ctx);
    assert.deepEqual(Object.keys(dictionaries.axonhubTraceHeaders).sort(), ['en', 'zh']);
    assert.equal(typeof dictionaries.axonhubTraceHeaders.en.title, 'string');
    for (const language of ['en', 'zh']) {
      for (const key of ['subagentCalls', 'subagent_independent', 'subagent_shared_thread', 'subagent_shared_trace']) {
        assert.equal(typeof dictionaries.axonhubTraceHeaders[language][key], 'string', language + '.' + key);
      }
    }
    assert.ok(!/draft/.test(JSON.stringify(dictionaries.axonhubTraceHeaders)));
    assert.deepEqual(registrations[0], ['configForms.get', 'axonhub-session-trace-headers']);
    assert.equal(registrations[1][1].name, 'settings.models.provider-card');
    assert.equal(registrations[1][1].key, 'llm-pi-ai');
    Component = registrations[1][2];
  });
  const expand = node => {
    if (Array.isArray(node)) return node.map(expand);
    if (!node || typeof node !== 'object') return node;
    if (typeof node.type === 'function') { hookState.cursor = 0; return expand(node.type(node.props)); }
    return { ...node, children: (node.children ?? []).map(expand) };
  };
  const render = props => {
    hookState.cursor = 0;
    return expand(Component(props));
  };
  const inputs = tree => {
    const out = [];
    const visit = n => { if (!n || typeof n !== 'object') return; if (n.type === 'input') out.push(n.props); for (const c of n.children ?? []) visit(c); };
    visit(tree); return out;
  };
  const selects = tree => {
    const out = [];
    const visit = n => { if (!n || typeof n !== 'object') return; if (n.type === 'select') out.push(n); for (const c of n.children ?? []) visit(c); };
    visit(tree); return out;
  };
  const texts = tree => {
    const out = [];
    const visit = n => { if (typeof n === 'string') { out.push(n); return; } if (!n || typeof n !== 'object') return; for (const c of n.children ?? []) visit(c); };
    visit(tree); return out;
  };
  check('saved AxonHub card renders its persisted state', () => {
    const tree = render({ provider: { provider: 'AxonHub', displayName: 'AxonHub' }, configured: true });
    assert.ok(texts(tree).includes('AxonHub 追踪请求头'));
    const ins = inputs(tree);
    assert.deepEqual(ins.map(i => i.type), ['checkbox', 'checkbox', 'checkbox']);
    assert.deepEqual(ins.map(i => i.checked), [true, true, false]);
    assert.deepEqual(ins.map(i => i.disabled), [false, false, false]);
  });
  check('subagent selector renders three localized modes and the saved value', () => {
    const tree = render({ provider: { provider: 'AxonHub', displayName: 'AxonHub' }, configured: true });
    const controls = selects(tree);
    assert.equal(controls.length, 1);
    assert.equal(controls[0].props.value, 'shared-trace');
    assert.equal(controls[0].props.disabled, false);
    assert.deepEqual(controls[0].children.filter(n => n && n.type === 'option').map(n => n.props.value), ['independent', 'shared-thread', 'shared-trace']);
    assert.deepEqual(texts(tree).filter(text => text.startsWith('独立 ') || text.startsWith('共享根') || text.startsWith('继承根')).sort(), ['共享根 Thread（Trace 独立）', '独立 Thread / Trace', '继承根用户轮次 Trace'].sort());
  });
  check('per-field defaults match Host for a partially stored provider', () => {
    const tree = render({ provider: { provider: 'Custom API' }, configured: true });
    assert.deepEqual(inputs(tree).map(i => i.checked), [true, true, true]);
    assert.equal(selects(tree)[0].props.value, 'independent');
  });
  check('a provider absent from config shows defaults (off by default)', () => {
    const tree = render({ provider: { provider: 'NeverTouched' }, configured: true });
    assert.deepEqual(inputs(tree).map(i => i.checked), [false, true, true]);
    assert.deepEqual(inputs(tree).map(i => i.disabled), [false, true, true]);
    assert.equal(selects(tree)[0].props.value, 'independent');
    assert.equal(selects(tree)[0].props.disabled, true);
  });
  check('toggling a checkbox writes only that provider field via configForms', () => {
    mutations.length = 0;
    const tree = render({ provider: { provider: 'Custom API' }, configured: true });
    inputs(tree)[2].onChange({ target: { checked: false } });
    assert.deepEqual(JSON.parse(JSON.stringify(mutations)), [[{ op: 'set', path: ['providers', 'Custom API', 'traceHeader'], value: false }]]);
  });
  check('changing subagent attribution writes only that provider mode via configForms', () => {
    mutations.length = 0;
    const tree = render({ provider: { provider: 'Custom API' }, configured: true });
    selects(tree)[0].props.onChange({ target: { value: 'shared-thread' } });
    assert.deepEqual(JSON.parse(JSON.stringify(mutations)), [[{ op: 'set', path: ['providers', 'Custom API', 'subagentCalls'], value: 'shared-thread' }]]);
  });
  check('an unknown stored mode displays the Host fallback independent', () => {
    const old = snapshot;
    snapshot = { status: 'ready', writable: true, value: { providers: { FutureAPI: { enabled: true, subagentCalls: 'future-mode' } } } };
    try { assert.equal(selects(render({ provider: { provider: 'FutureAPI' }, configured: true }))[0].props.value, 'independent'); }
    finally { snapshot = old; }
  });
  check('unsaved draft / missing provider renders nothing without hook errors', () => {
    assert.equal(render({ provider: { provider: 'Draft' }, configured: false }), null);
    assert.equal(render({ provider: undefined, configured: true }), null);
  });
  check('rejected write surfaces an alert instead of throwing', async () => {
    rejectMutate = true;
    hookState.cursor = 0;
    const tree = render({ provider: { provider: 'AxonHub' }, configured: true });
    inputs(tree)[0].onChange({ target: { checked: false } });
    await new Promise(r => setImmediate(r));
    hookState.cursor = 0;
    const after = render({ provider: { provider: 'AxonHub' }, configured: true });
    assert.ok(texts(after).includes('保存失败，请重试。'));
  });
  await Promise.all(pending);
  console.log('\nCLIENT CHECKS COMPLETE: ' + passed + ' passed' + (process.exitCode ? ', SOME FAILED' : ''));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
