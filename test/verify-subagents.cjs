// Subagent attribution verification for @onesnowmen/dsh-axonhub-trace-headers.
// Drives the installed Host entry with the public event/message shapes from DSH 0.3.0-rc.3.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let passed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e && e.stack || e)); process.exitCode = 1; }
};

const realNow = Date.now;
let sequence = 0;
const agentMessage = sender => ({ id: 'm' + (++sequence), source: { kind: 'agent-message', form: 'relay', senderSessionId: sender } });
const settlement = child => ({ id: 'm' + (++sequence), source: { kind: 'subagent-settled', form: 'notice', senderSessionId: child, summary: 'subagent finished', stopReason: 'completed' } });
const human = () => ({ id: 'm' + (++sequence), source: { kind: 'user' } });
const plain = () => ({ id: 'm' + (++sequence) });
const rootAgent = id => ({ id, session: { id, header: { id } } });
const subAgent = (id, parent, depth = 1) => ({ id, session: { id, header: { id, origin: 'subagent', parentSession: parent, delegationDepth: depth } } });
const otherChild = (id, parent, origin) => ({ id, session: { id, header: { id, origin, parentSession: parent } } });
const provider = (mode = 'independent', overrides = {}) => ({ enabled: true, threadHeader: true, traceHeader: true, subagentCalls: mode, ...overrides });
const both = (thread, trace) => ({ 'AH-Thread-Id': thread, 'AH-Trace-Id': trace });
const threadOnly = thread => ({ 'AH-Thread-Id': thread });

function harness(mod, providers, runtimeRoots = {}) {
  let current = providers;
  const roots = new Map(Object.entries(runtimeRoots));
  const listeners = new Map();
  const ctx = {
    get(name) {
      if (name !== 'subagents') return undefined;
      return { rootOf(agent) {
        const id = roots.get(String(agent.id));
        if (id === undefined) throw new Error('agent is not resident in a subagent tree');
        return { id };
      } };
    },
    on(name, fn) { assert.equal(listeners.has(name), false, 'duplicate listener ' + name); listeners.set(name, fn); return () => listeners.delete(name); },
  };
  mod.apply(ctx, { providers: { get: () => current } });
  const on = name => { assert.ok(listeners.has(name), 'missing listener ' + name); return listeners.get(name); };
  return {
    listeners,
    setProviders(next) { current = next; },
    dropRoot(id) { roots.delete(String(id)); },
    insert(agent, message) { on('agent/inbox/inserted')({ agent, message }); },
    claim(agent, turn, message = plain()) { on('agent/inbox/claimed')({ agent, message, turn }); },
    preStep(agent, turn, messages = []) {
      let nextCalls = 0;
      const returned = on('agent/pre-step')({ agent, turn, messages, step: 1 }, () => { nextCalls++; return 'continued'; });
      assert.equal(returned, 'continued');
      assert.equal(nextCalls, 1);
    },
    status(agent, status) { on('agent/status')({ agent, status }); },
    dispose(agent) { on('agent/disposed')({ agent }); },
    subagentStart(id, parentSessionId) { on('subagent/start')({ id, parentSessionId }); },
    request(sessionId, purpose, id = 'AxonHub') {
      const set = new Map();
      let nextCalls = 0;
      const request = { provider: id, sessionId, baseURL: 'https://testapi.030888.xyz/v1', ...(purpose === undefined ? {} : { purpose }) };
      const returned = on('llm-pi-ai/request-headers')(request, { set(key, value) { set.set(key, value); } }, () => { nextCalls++; return 'next-result'; });
      assert.equal(returned, 'next-result', 'must return next()');
      assert.equal(nextCalls, 1, 'must call next() exactly once');
      return Object.fromEntries(set);
    },
  };
}

(async () => {
  const mod = await import(pathToFileURL(path.resolve(__dirname, '..', 'index.js')).href);

  console.log('== Listener contract');
  {
    const h = harness(mod, { AxonHub: provider() });
    check('all lifecycle listeners are registered once', () => assert.deepEqual([...h.listeners.keys()].sort(), [
      'agent/disposed', 'agent/inbox/claimed', 'agent/inbox/inserted', 'agent/pre-step', 'agent/status', 'llm-pi-ai/request-headers', 'subagent/start',
    ]));
  }

  console.log('== Default independent mode and live switching on the same state');
  {
    const h = harness(mod, { AxonHub: provider('independent'), Other: provider('independent') });
    const R = rootAgent('root-A'), C = subAgent('child-A', 'root-A'), G = subAgent('grand-A', 'child-A', 2);
    const task1 = agentMessage('root-A');
    h.insert(R, human()); h.claim(R, 1, human());
    check('independent: root uses its own Thread and turn Trace', () => assert.deepEqual(h.request('root-A'), both('root-A', 'root-A:t1')));
    h.insert(C, task1); h.claim(C, 1, task1);
    const task2 = agentMessage('child-A');
    h.insert(G, task2); h.claim(G, 1, task2);
    check('independent: child and grandchild remain on their own Threads and Traces', () => {
      assert.deepEqual(h.request('child-A'), both('child-A', 'child-A:t1'));
      assert.deepEqual(h.request('grand-A'), both('grand-A', 'grand-A:t1'));
    });
    h.setProviders({ AxonHub: provider('shared-thread'), Other: provider('independent') });
    check('shared-thread: direct child, grandchild and root share the root Thread; each keeps its own turn Trace', () => {
      assert.deepEqual(h.request('root-A'), both('root-A', 'root-A:t1'));
      assert.deepEqual(h.request('child-A'), both('root-A', 'child-A:t1'));
      assert.deepEqual(h.request('grand-A'), both('root-A', 'grand-A:t1'));
    });
    check('shared-thread: a provider still set to independent keeps child identity unchanged', () => {
      assert.deepEqual(h.request('child-A', undefined, 'Other'), both('child-A', 'child-A:t1'));
    });
    h.setProviders({ AxonHub: provider('shared-trace'), Other: provider('independent') });
    check('shared-trace: ordinary and causal auxiliary calls inherit the root anchor across generations', () => {
      for (const purpose of [undefined, 'auto-review', 'compaction']) {
        assert.deepEqual(h.request('child-A', purpose), both('root-A', 'root-A:t1'), 'child ' + purpose);
        assert.deepEqual(h.request('grand-A', purpose), both('root-A', 'root-A:t1'), 'grandchild ' + purpose);
      }
      assert.deepEqual(h.request('root-A'), both('root-A', 'root-A:t1'));
    });
    check('shared-trace: title, report and unknown purposes keep inherited Thread but never inherit Trace', () => {
      for (const purpose of ['session-title', 'timeline-report', 'future-extension']) {
        assert.deepEqual(h.request('child-A', purpose), threadOnly('root-A'), 'child ' + purpose);
        assert.deepEqual(h.request('grand-A', purpose), threadOnly('root-A'), 'grandchild ' + purpose);
      }
    });
    check('shared-trace does not mutate another provider whose policy is independent', () => {
      assert.deepEqual(h.request('child-A', undefined, 'Other'), both('child-A', 'child-A:t1'));
      assert.deepEqual(h.request('grand-A', 'auto-review', 'Other'), both('grand-A', 'grand-A:t1'));
    });
    h.status(G, 'idle');
    check('an idle child cannot leak its inherited Trace into manual maintenance calls', () => {
      assert.deepEqual(h.request('grand-A'), threadOnly('root-A'));
      assert.deepEqual(h.request('grand-A', 'compaction'), threadOnly('root-A'));
      assert.deepEqual(h.request('grand-A', 'auto-review'), threadOnly('root-A'));
    });
    check('idle grandchild does not disturb still-active child or root', () => {
      assert.deepEqual(h.request('child-A', 'compaction'), both('root-A', 'root-A:t1'));
      assert.deepEqual(h.request('root-A'), both('root-A', 'root-A:t1'));
    });
    h.setProviders({ AxonHub: provider('shared-trace', { traceHeader: false }) });
    check('shared-trace honors traceHeader=false while still sharing the configured Thread', () => {
      assert.deepEqual(h.request('child-A'), threadOnly('root-A'));
      assert.deepEqual(h.request('child-A', 'compaction'), threadOnly('root-A'));
    });
    h.setProviders({ AxonHub: provider('shared-trace', { threadHeader: false }) });
    check('shared-trace honors threadHeader=false while still emitting the inherited Trace', () => {
      assert.deepEqual(h.request('child-A'), { 'AH-Trace-Id': 'root-A:t1' });
      assert.deepEqual(h.request('child-A', 'session-title'), {});
    });
    h.setProviders({ AxonHub: provider('not-a-mode') });
    check('an invalid live enum value falls back to independent, not shared attribution', () => {
      assert.deepEqual(h.request('child-A'), both('child-A', 'child-A:t1'));
    });
    h.setProviders({ AxonHub: provider('shared-trace', { enabled: false }) });
    check('disabled provider is untouched in shared-trace mode, including auxiliary calls', () => {
      assert.deepEqual(h.request('child-A'), {});
      assert.deepEqual(h.request('child-A', 'compaction'), {});
      assert.deepEqual(h.request('child-A', 'session-title'), {});
    });
    h.setProviders({ AxonHub: provider('shared-trace') });
    check('missing sessionId is untouched in shared-trace mode', () => {
      assert.deepEqual(h.request(undefined), {});
      assert.deepEqual(h.request(undefined, 'auto-review'), {});
    });
  }

  console.log('== Lineage boundaries and cold-resume resolution');
  {
    const h = harness(mod, { AxonHub: provider('shared-thread') });
    const ROOT = rootAgent('root-B');
    h.claim(ROOT, 1, human());
    for (const [id, origin] of [['fork-B', undefined], ['side-B', 'side'], ['rewind-B', 'rewind']]) {
      const peer = otherChild(id, 'root-B', origin);
      h.insert(peer, human()); h.claim(peer, 1, human());
    }
    check('ordinary fork, side conversation and rewind with parentSession are not subagents', () => {
      for (const id of ['fork-B', 'side-B', 'rewind-B']) assert.deepEqual(h.request(id), both(id, id + ':t1'), id);
    });
    const child = subAgent('child-B', 'root-B');
    h.subagentStart('child-B', 'root-B');
    h.insert(child, agentMessage('root-B')); h.claim(child, 1, plain());
    const grand = subAgent('grand-B', 'child-B', 2);
    h.subagentStart('grand-B', 'child-B');
    h.claim(grand, 1, plain());
    check('subagent/start plus header edges resolve a chain without a runtime lookup (trace unannotated falls back to own)', () => {
      assert.deepEqual(h.request('child-B'), both('root-B', 'child-B:t1'));
      assert.deepEqual(h.request('grand-B'), both('root-B', 'grand-B:t1'));
    });
    const cold = subAgent('cold-B', 'missing-intermediate-B', 2);
    const coldHarness = harness(mod, { AxonHub: provider('shared-thread') }, { 'cold-B': 'root-B' });
    coldHarness.claim(cold, 1, human());
    check('cold-resumed grandchild whose creator is not resident resolves its root through SubagentRuntime.rootOf', () => {
      assert.deepEqual(coldHarness.request('cold-B'), both('root-B', 'cold-B:t1'));
      assert.deepEqual(coldHarness.request('cold-B', 'session-title'), threadOnly('root-B'));
    });
    const detached = subAgent('detached-B', 'unknown-parent-B', 2);
    const noRuntime = harness(mod, { AxonHub: provider('shared-thread') });
    noRuntime.claim(detached, 1, human());
    check('without runtime root or observed ancestry only known header edges are used (no invented root)', () => {
      assert.deepEqual(noRuntime.request('detached-B'), both('unknown-parent-B', 'detached-B:t1'));
    });
    const cachedChild = subAgent('child-rc1-cache', 'root-rc1-cache');
    const cached = harness(mod, { AxonHub: provider('shared-thread') }, { 'child-rc1-cache': 'root-rc1-cache' });
    cached.claim(cachedChild, 1, human());
    // rc.1 rootOf accepts only the exact live caller and throws for a delegated
    // agent without an active runtime owner. The already observed root stays valid.
    cached.dropRoot('child-rc1-cache');
    cached.status(cachedChild, 'idle');
    cached.claim(cachedChild, 2, human());
    check('rc.1 rootOf throwing after the child becomes idle does not lose its observed tree root', () => {
      assert.deepEqual(cached.request('child-rc1-cache'), both('root-rc1-cache', 'child-rc1-cache:t2'));
      assert.deepEqual(cached.request('child-rc1-cache', 'session-title'), threadOnly('root-rc1-cache'));
    });
  }

  console.log('== shared-trace: per-agent turns, follow-ups and background work');
  {
    const h = harness(mod, { AxonHub: provider('shared-trace') });
    const R = rootAgent('root-C'), C = subAgent('child-C', 'root-C'), G = subAgent('grand-C', 'child-C', 2);
    h.insert(R, human()); h.claim(R, 1, human());
    const startC = agentMessage('root-C'); h.insert(C, startC); h.claim(C, 1, startC);
    const startG = agentMessage('child-C'); h.insert(G, startG); h.claim(G, 1, startG);
    check('a complete three-level call tree uses one root-turn Trace', () => {
      assert.deepEqual(h.request('root-C'), both('root-C', 'root-C:t1'));
      assert.deepEqual(h.request('child-C'), both('root-C', 'root-C:t1'));
      assert.deepEqual(h.request('grand-C'), both('root-C', 'root-C:t1'));
    });
    h.status(R, 'idle');
    check('a background child keeps its inherited anchor after the parent turn ends', () => {
      assert.deepEqual(h.request('child-C'), both('root-C', 'root-C:t1'));
      assert.deepEqual(h.request('grand-C', 'auto-review'), both('root-C', 'root-C:t1'));
    });
    h.insert(R, human()); h.claim(R, 2, human());
    check('the root human next turn starts a fresh anchor while old child work stays on t1', () => {
      assert.deepEqual(h.request('root-C'), both('root-C', 'root-C:t2'));
      assert.deepEqual(h.request('child-C'), both('root-C', 'root-C:t1'));
      assert.deepEqual(h.request('grand-C'), both('root-C', 'root-C:t1'));
    });
    const follow = agentMessage('root-C'); h.insert(C, follow); h.claim(C, 2, follow);
    check('a parent t2 follow-up queued to a child starts the child new turn on t2', () => {
      assert.deepEqual(h.request('child-C'), both('root-C', 'root-C:t2'));
      assert.deepEqual(h.request('child-C', 'compaction'), both('root-C', 'root-C:t2'));
    });
    const steer = agentMessage('root-C'); h.insert(C, steer); h.claim(C, 2, steer);
    check('steering inside the already-active child turn does not switch its anchor mid-turn', () => {
      h.status(R, 'idle'); h.status(R, 'running');
      assert.deepEqual(h.request('child-C'), both('root-C', 'root-C:t2'));
    });
    // Root t3 has an anchor of its own. A second child follow-up is inserted while root is active t3,
    // but must not affect the currently running child turn; it applies only when the child starts turn 3.
    h.status(R, 'idle');
    const t3msg = human(); h.insert(R, t3msg); h.claim(R, 3, t3msg);
    assert.deepEqual(h.request('root-C'), both('root-C', 'root-C:t3'));
    const queued = agentMessage('root-C'); h.insert(C, queued);
    check('a queued follow-up does not switch an active child turn before it is claimed', () => {
      assert.deepEqual(h.request('child-C'), both('root-C', 'root-C:t2'));
      assert.deepEqual(h.request('child-C', 'auto-review'), both('root-C', 'root-C:t2'));
    });
    h.status(C, 'idle');
    check('child idle clears its active Trace before the queued follow-up starts', () => assert.deepEqual(h.request('child-C'), threadOnly('root-C')));
    h.claim(C, 3, queued);
    check('the queued follow-up starts child turn 3 with the anchor stamped when root t3 sent it', () => {
      assert.deepEqual(h.request('child-C'), both('root-C', 'root-C:t3'));
      assert.deepEqual(h.request('child-C', 'compaction'), both('root-C', 'root-C:t3'));
    });
    check('grandchild independently active t1 is not changed when its parent moves to t2 or t3', () => {
      assert.deepEqual(h.request('grand-C'), both('root-C', 'root-C:t1'));
      h.status(G, 'idle');
      assert.deepEqual(h.request('grand-C', 'compaction'), threadOnly('root-C'));
    });
  }

  console.log('== Settlements, explicit messages and overlapping turns');
  {
    const h = harness(mod, { AxonHub: provider('shared-trace') });
    const R = rootAgent('root-D'), C = subAgent('child-D', 'root-D');
    h.insert(R, human()); h.claim(R, 1, human());
    const task = agentMessage('root-D'); h.insert(C, task); h.claim(C, 1, task);
    check('root t1 and child share anchor before background settlement', () => {
      assert.deepEqual(h.request('root-D'), both('root-D', 'root-D:t1'));
      assert.deepEqual(h.request('child-D'), both('root-D', 'root-D:t1'));
    });
    h.status(R, 'idle'); h.status(C, 'idle'); h.dispose(C);
    check('settled/disposed child no longer emits explicit Trace', () => assert.deepEqual(h.request('child-D'), threadOnly('root-D')));
    const notice = settlement('child-D'); h.insert(R, notice);
    check('a completion notice alone does not resurrect the parent turn before it is claimed', () => assert.deepEqual(h.request('root-D'), threadOnly('root-D')));
    h.claim(R, 2, notice);
    check('settlement wakes an idle root into a new agent turn but keeps the original user-turn Trace', () => {
      for (const purpose of [undefined, 'auto-review', 'compaction']) assert.deepEqual(h.request('root-D', purpose), both('root-D', 'root-D:t1'), String(purpose));
      assert.deepEqual(h.request('root-D', 'session-title'), threadOnly('root-D'));
    });
    h.status(R, 'idle');
    h.insert(R, human()); h.claim(R, 3, human());
    check('after the background continuation ends, a real human message allocates a fresh anchor', () => {
      assert.deepEqual(h.request('root-D'), both('root-D', 'root-D:t3'));
    });

    const R2 = rootAgent('root-E'), C2 = subAgent('child-E', 'root-E');
    h.insert(R2, human()); h.claim(R2, 1, human());
    const eTask = agentMessage('root-E'); h.insert(C2, eTask); h.claim(C2, 1, eTask);
    h.status(R2, 'idle'); h.insert(R2, human()); h.claim(R2, 2, human());
    check('overlap setup: parent moved to t2 while old child remains in t1', () => {
      assert.deepEqual(h.request('root-E'), both('root-E', 'root-E:t2'));
      assert.deepEqual(h.request('child-E'), both('root-E', 'root-E:t1'));
    });
    h.status(C2, 'idle'); h.dispose(C2);
    const late = settlement('child-E'); h.insert(R2, late); h.claim(R2, 2, late);
    check('a late old-task notice reaching an already-active newer parent turn does not rewrite that turn to t1', () => {
      assert.deepEqual(h.request('root-E'), both('root-E', 'root-E:t2'));
      assert.deepEqual(h.request('root-E', 'auto-review'), both('root-E', 'root-E:t2'));
      assert.deepEqual(h.request('root-E', 'compaction'), both('root-E', 'root-E:t2'));
    });
    h.status(R2, 'idle');
    check('late-notice text cannot resurrect idle root Trace either', () => assert.deepEqual(h.request('root-E'), threadOnly('root-E')));

    const R3 = rootAgent('root-F'), C3 = subAgent('child-F', 'root-F');
    h.insert(R3, human()); h.claim(R3, 1, human());
    const fTask = agentMessage('root-F'); h.insert(C3, fTask); h.claim(C3, 1, fTask);
    h.status(R3, 'idle'); h.status(C3, 'idle');
    const explicit = agentMessage('child-F'); h.insert(R3, explicit); h.claim(R3, 2, explicit);
    check('an explicit child agent-message that wakes an idle parent also carries the child anchor', () => {
      assert.deepEqual(h.request('root-F'), both('root-F', 'root-F:t1'));
    });
  }

  console.log('== Direct human contact, cold plugin state, TTL and bounds');
  {
    const h = harness(mod, { AxonHub: provider('shared-trace') });
    const R = rootAgent('root-G'), C = subAgent('child-G', 'root-G');
    h.insert(R, human()); h.claim(R, 1, human());
    const task = agentMessage('root-G'); h.insert(C, task); h.claim(C, 1, task);
    h.status(C, 'idle');
    const direct = human(); h.insert(C, direct); h.claim(C, 2, direct);
    check('a human resuming a child directly starts a fresh child-owned anchor under the shared root Thread', () => {
      assert.deepEqual(h.request('child-G'), both('root-G', 'child-G:t2'));
      assert.deepEqual(h.request('child-G', 'compaction'), both('root-G', 'child-G:t2'));
      assert.deepEqual(h.request('root-G'), both('root-G', 'root-G:t1'));
    });
    h.status(R, 'idle'); h.status(C, 'idle'); h.dispose(C);
    h.insert(R, settlement('child-G')); h.claim(R, 2, settlement('child-G'));
    // The second settlement is a different message without annotation, so use a single annotated notice in the
    // dedicated check below. Here claim already used an unannotated notice and must start independently.
    check('an unannotated notice is not guessed from lineage and falls back to the receiver own anchor', () => {
      assert.deepEqual(h.request('root-G'), both('root-G', 'root-G:t2'));
    });

    const hDirect = harness(mod, { AxonHub: provider('shared-trace') });
    const RD = rootAgent('root-H'), CD = subAgent('child-H', 'root-H');
    hDirect.insert(RD, human()); hDirect.claim(RD, 1, human());
    const hTask = agentMessage('root-H'); hDirect.insert(CD, hTask); hDirect.claim(CD, 1, hTask);
    hDirect.status(CD, 'idle');
    const hDirectMsg = human(); hDirect.insert(CD, hDirectMsg); hDirect.claim(CD, 2, hDirectMsg);
    hDirect.status(RD, 'idle'); hDirect.status(CD, 'idle'); hDirect.dispose(CD);
    const inheritedNotice = settlement('child-H'); hDirect.insert(RD, inheritedNotice); hDirect.claim(RD, 2, inheritedNotice);
    check('if a directly human-resumed child later wakes its idle parent, the parent joins that child anchor', () => {
      assert.deepEqual(hDirect.request('root-H'), both('root-H', 'child-H:t2'));
    });

    const cold = harness(mod, { AxonHub: provider('shared-trace') });
    const coldRoot = rootAgent('root-I'), coldChild = subAgent('child-I', 'root-I'), coldGrand = subAgent('grand-I', 'child-I', 2);
    cold.claim(coldRoot, 1, plain());
    cold.claim(coldChild, 1, plain());
    cold.claim(coldGrand, 1, plain());
    check('without a recorded parent message, shared-trace falls back to each agent own anchor (no guessed inheritance)', () => {
      assert.deepEqual(cold.request('child-I'), both('root-I', 'child-I:t1'));
      assert.deepEqual(cold.request('grand-I'), both('root-I', 'grand-I:t1'));
    });

    const hSeed = harness(mod, { AxonHub: provider('shared-trace') });
    const RS = rootAgent('root-J'), CS = subAgent('child-J', 'root-J');
    hSeed.insert(RS, human()); hSeed.claim(RS, 1, human());
    const delayed = agentMessage('root-J'); hSeed.insert(CS, delayed);
    hSeed.status(RS, 'idle'); hSeed.insert(RS, human()); hSeed.claim(RS, 2, human());
    hSeed.claim(CS, 1, delayed);
    check('message anchor is fixed at insertion time, not looked up from whoever is active at claim time', () => {
      assert.deepEqual(hSeed.request('child-J'), both('root-J', 'root-J:t1'));
    });
    const onlyPre = harness(mod, { AxonHub: provider('shared-trace') });
    const RP = rootAgent('root-K'), CP = subAgent('child-K', 'root-K');
    onlyPre.claim(RP, 1, plain());
    const preMsg = agentMessage('root-K'); onlyPre.insert(CP, preMsg);
    onlyPre.preStep(CP, 1, [preMsg]);
    check('pre-step after inserted but before claimed can still consume the annotated message', () => {
      assert.deepEqual(onlyPre.request('child-K'), both('root-K', 'root-K:t1'));
    });

    let now = 1900000000000;
    Date.now = () => now;
    try {
      const timed = harness(mod, { AxonHub: provider('shared-trace') });
      const RT = rootAgent('root-L'), CT = subAgent('child-L', 'root-L');
      timed.insert(RT, plain()); timed.claim(RT, 1, plain());
      const lTask = agentMessage('root-L'); timed.insert(CT, lTask); timed.claim(CT, 1, lTask);
      timed.status(RT, 'idle'); timed.status(CT, 'idle'); timed.dispose(CT);
      now += 6 * 60 * 60 * 1000 + 1;
      const expired = settlement('child-L'); timed.insert(RT, expired); timed.claim(RT, 2, expired);
      check('retained causal anchors expire after the TTL and cannot join an unrelated wakeup', () => {
        assert.deepEqual(timed.request('root-L'), both('root-L', 'root-L:t2'));
      });
    } finally { Date.now = realNow; }

    const bounded = harness(mod, { AxonHub: provider('shared-trace') });
    const RB = rootAgent('root-M'), CC = subAgent('child-M', 'root-M');
    bounded.insert(RB, plain()); bounded.claim(RB, 1, plain());
    const mTask = agentMessage('root-M'); bounded.insert(CC, mTask); bounded.claim(CC, 1, mTask);
    bounded.status(RB, 'idle'); bounded.status(CC, 'idle'); bounded.dispose(CC);
    // More than the 1024-entry capacity of recent anchors pushes the old child anchor out.
    for (let i = 0; i < 1025; i++) {
      bounded.preStep(rootAgent('filler-' + i), 1);
      bounded.status(rootAgent('filler-' + i), 'idle');
    }
    const evictedNotice = settlement('child-M'); bounded.insert(RB, evictedNotice); bounded.claim(RB, 2, evictedNotice);
    check('retained causal anchors are capacity-bounded (old child anchor is evicted, fallback is independent)', () => {
      assert.deepEqual(bounded.request('root-M'), both('root-M', 'root-M:t2'));
    });
  }

  console.log('\nSUBAGENT CHECKS COMPLETE: ' + passed + ' passed' + (process.exitCode ? ', SOME FAILED' : ''));
})().catch(error => { console.error(error); process.exitCode = 1; });
