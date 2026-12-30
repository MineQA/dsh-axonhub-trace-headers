/** Adds AxonHub's native thread/turn-trace headers to pi-ai conversation calls, configured per provider. */

/**
 * Host schemas use the descriptor shape consumed by Cordis' standard-schema validation.
 * `toJSON` must emit Schemastery's { uid, refs } wire form: DSH's settings projection feeds it
 * back to `new Schema(...)`, which only reconstructs nested schemas from reference tables.
 */
function serializeDescriptor(root) {
  const refs = {}
  let nextUid = 0
  const visit = (node) => {
    const uid = String(++nextUid)
    const ref = { type: node.type, meta: JSON.parse(JSON.stringify(node.meta ?? {})) }
    refs[uid] = ref
    if (node.dict !== undefined) {
      ref.dict = Object.fromEntries(Object.entries(node.dict).map(([key, child]) => [key, visit(child)]))
    }
    if (node.inner !== undefined) ref.inner = visit(node.inner)
    if (node.sKey !== undefined) ref.sKey = visit(node.sKey)
    if (node.list !== undefined) ref.list = node.list.map(visit)
    if (node.value !== undefined) ref.value = node.value
    return uid
  }
  return { uid: visit(root), refs }
}

function descriptor(field) {
  const node = {
    type: field.type,
    meta: { ...field.meta },
    ...(field.inner ? { inner: descriptor(field.inner) } : {}),
    ...(field.dict ? { dict: Object.fromEntries(Object.entries(field.dict).map(([key, child]) => [key, descriptor(child)])) } : {}),
    ...(field.sKey ? { sKey: descriptor(field.sKey) } : {}),
    ...(field.list ? { list: field.list.map(descriptor) } : {}),
    ...(field.value !== undefined ? { value: field.value } : {}),
  }
  Object.defineProperty(node, 'toJSON', { value: () => serializeDescriptor(node) })
  return node
}

const SUBAGENT_MODES = new Set(['independent', 'shared-thread', 'shared-trace'])
const ENTRY_DEFAULTS = { enabled: false, threadHeader: true, traceHeader: true, subagentCalls: 'independent' }
const SUBAGENT_CALLS_DESCRIPTION = 'Subagent attribution: independent keeps each subagent in its own Thread and Trace; shared-thread groups subagent calls under the root session Thread while keeping each agent turn Trace separate; shared-trace also shares the inherited root user-turn Trace'

function normalizeEntry(raw) {
  if (raw === undefined || raw === null) return { ...ENTRY_DEFAULTS }
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('provider entry must be an object')
  const result = {}
  for (const [key, fallback] of Object.entries(ENTRY_DEFAULTS)) {
    const value = raw[key]
    if (value === undefined) result[key] = fallback
    else if (typeof value !== typeof fallback) throw new Error(`providers.<id>.${key} must be ${typeof fallback}`)
    else if (key === 'subagentCalls' && !SUBAGENT_MODES.has(value)) throw new Error(`providers.<id>.subagentCalls must be one of ${[...SUBAGENT_MODES].join(', ')}`)
    else result[key] = value
  }
  return result
}

// Only the dynamic map node is volatile. Its inner entry shape stays non-volatile:
// Schemastery forbids a volatile field beneath another volatile field, while
// isVolatilePath() already grants edits to every path below `providers`.
const providerEntrySchema = {
  type: 'object',
  meta: { default: {} },
  dict: {
    enabled: { type: 'boolean', meta: { description: 'Add AxonHub tracking headers to this provider', default: ENTRY_DEFAULTS.enabled } },
    threadHeader: { type: 'boolean', meta: { description: 'Write AH-Thread-Id with the DSH session id, including auxiliary calls', default: ENTRY_DEFAULTS.threadHeader } },
    traceHeader: { type: 'boolean', meta: { description: 'Write AH-Trace-Id for each user turn, including its auto-review and in-turn compaction; title generation and reports stay separate', default: ENTRY_DEFAULTS.traceHeader } },
    subagentCalls: {
      type: 'union',
      meta: { description: SUBAGENT_CALLS_DESCRIPTION, default: ENTRY_DEFAULTS.subagentCalls },
      list: [
        { type: 'const', meta: { required: true }, value: 'independent' },
        { type: 'const', meta: { required: true }, value: 'shared-thread' },
        { type: 'const', meta: { required: true }, value: 'shared-trace' },
      ],
    },
  },
}

export const Config = Object.assign(descriptor({
  type: 'object',
  meta: {},
  dict: {
    providers: {
      type: 'dict',
      meta: { volatile: true, description: 'Per-provider AxonHub trace header settings', default: {} },
      inner: providerEntrySchema,
      sKey: { type: 'string', meta: {} },
    },
  },
}), {
  '~standard': {
    version: 1,
    vendor: 'local',
    validate(value) {
      if (value === undefined || value === null) return { value: { providers: {} } }
      if (typeof value !== 'object' || Array.isArray(value)) return { issues: [{ message: 'config must be an object' }] }
      const rawProviders = value.providers ?? {}
      if (typeof rawProviders !== 'object' || Array.isArray(rawProviders)) return { issues: [{ message: 'config.providers must be an object' }] }
      const providers = {}
      for (const [id, entry] of Object.entries(rawProviders)) {
        try { providers[id] = normalizeEntry(entry) }
        catch (error) { return { issues: [{ message: String(error instanceof Error ? error.message : error) }] } }
      }
      return { value: { providers } }
    },
  },
})

function read(field, fallback) {
  const value = field !== null && typeof field === 'object' && typeof field.get === 'function' ? field.get() : field
  return value === undefined ? fallback : value
}

/**
 * Trace attachment depends on what an auxiliary call is for, not merely on whether
 * it has a `purpose`:
 * - ordinary calls, in-turn compaction and auto-review belong to the active user turn;
 * - title generation and timeline reports are session-scoped and get only the Thread,
 *   leaving AxonHub to mint an independent Trace per call;
 * - manual compaction runs while idle, after the active turn has been cleared.
 * Unknown purposes are treated conservatively as session-scoped only.
 */
export function apply(ctx, config) {
  // Active turns are the only entries allowed to produce an explicit Trace. Idle
  // clears them, so a later title, report or manual compaction cannot inherit one.
  // `traceId` is the turn's effective anchor (possibly inherited from the root
  // user turn); `ownTraceId` is what independent / shared-thread modes report.
  const activeTurns = new Map()
  // A bounded, short-lived tombstone of each agent's latest anchor is used only to
  // attribute causal messages (notably a child's settlement notice) delivered just
  // after that agent became idle or was disposed.
  const lastAnchors = new Map()
  const LAST_ANCHOR_TTL_MS = 6 * 60 * 60 * 1000
  const LAST_ANCHOR_LIMIT = 1024
  // Durable subagent lineage learned from SessionHeader.origin/parentSession and
  // subagent/start. Ordinary forks, side conversations and rewinds are never added.
  const parents = new Map()
  const runtimeRoots = new Map()
  // Causal attribution belongs to the exact queued message object, so a later
  // unrelated wakeup cannot pick up whichever parent happened to be active then.
  const messageAnchors = new WeakMap()
  // Only these purposes belong to an active user turn. Declared session-scoped
  // purposes stay Thread-only: 'session-title', 'timeline-report', and the
  // DSH >= 0.4.0-rc.1 auxiliary-model 'translation' (which currently sends no
  // sessionId, so it receives no attribution headers at all). Unknown purposes
  // stay conservative on the same path rather than inheriting an unrelated turn.
  const TURN_PURPOSES = new Set([undefined, 'auto-review', 'compaction'])
  const CAUSAL_MESSAGE_KINDS = new Set(['agent-message', 'subagent-settled'])
  // Agent exposes `id` (and `session.id`); there is no `agent.sessionId` property.
  const sessionOf = (agent) => agent?.id ?? agent?.session?.id
  const service = (name) => {
    try { return typeof ctx.get === 'function' ? ctx.get(name) : undefined } catch { return undefined }
  }

  const rememberLineage = (agent) => {
    const sessionId = sessionOf(agent)
    if (sessionId === undefined) return undefined
    const key = String(sessionId)
    const header = agent?.session?.header
    if (header?.origin === 'subagent' && header.parentSession !== undefined) {
      parents.set(key, String(header.parentSession))
    }
    // SubagentRuntime.rootOf is the runtime authority for a tree whose root is
    // live. Header edges remain the fallback (and survive cold resumes/reloads).
    try {
      const root = service('subagents')?.rootOf?.(agent)
      const rootId = sessionOf(root)
      if (rootId !== undefined) runtimeRoots.set(key, String(rootId))
    } catch {}
    return key
  }

  const rootOf = (key) => {
    const runtimeRoot = runtimeRoots.get(key)
    if (runtimeRoot !== undefined) return runtimeRoot
    let current = key
    const seen = new Set()
    while (parents.has(current) && !seen.has(current)) {
      seen.add(current)
      current = parents.get(current)
    }
    return current
  }

  const rememberAnchor = (key, traceId) => {
    const now = Date.now()
    lastAnchors.delete(key)
    lastAnchors.set(key, { traceId, at: now })
    for (const [id, entry] of lastAnchors) {
      if (lastAnchors.size <= LAST_ANCHOR_LIMIT && now - entry.at <= LAST_ANCHOR_TTL_MS) break
      lastAnchors.delete(id)
    }
  }

  const recentAnchor = (key) => {
    const entry = lastAnchors.get(key)
    if (entry === undefined) return undefined
    if (Date.now() - entry.at > LAST_ANCHOR_TTL_MS) {
      lastAnchors.delete(key)
      return undefined
    }
    return entry.traceId
  }

  const startTurn = (sessionId, turn, message) => {
    if (sessionId === undefined || turn === undefined) return
    const key = String(sessionId)
    const current = activeTurns.get(key)
    const inherited = message !== null && typeof message === 'object' ? messageAnchors.get(message) : undefined
    // Consume the annotation with its claim. It must not briefly seed a later
    // turn merely because the same message remains in the conversation history.
    if (inherited !== undefined) messageAnchors.delete(message)
    if (current !== undefined && current.turn === turn) return
    const ownTraceId = `${key}:t${turn}`
    const entry = { turn, ownTraceId, traceId: inherited ?? ownTraceId }
    activeTurns.set(key, entry)
    rememberAnchor(key, entry.traceId)
  }

  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    rememberLineage(agent)
    const source = message?.source
    if (source === null || typeof source !== 'object' || !CAUSAL_MESSAGE_KINDS.has(source.kind)) return
    const sender = source.senderSessionId
    if (sender === undefined) return
    const senderKey = String(sender)
    // A running sender uses its current turn; a just-settled child can already be
    // idle/disposed, so its retained last anchor supplies the completion notice.
    const anchor = activeTurns.get(senderKey)?.traceId ?? recentAnchor(senderKey)
    if (anchor !== undefined && message !== null && typeof message === 'object') messageAnchors.set(message, anchor)
  })
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    startTurn(rememberLineage(agent), turn, message)
  })
  ctx.on('agent/pre-step', (payload, next) => {
    const key = rememberLineage(payload.agent)
    // Normally claimed has already established the anchor. When only pre-step was
    // observed, prefer an annotated current message; otherwise start independently.
    const seeded = Array.isArray(payload.messages)
      ? payload.messages.find(message => message !== null && typeof message === 'object' && messageAnchors.has(message))
      : undefined
    startTurn(key, payload.turn, seeded)
    return next()
  })
  ctx.on('agent/status', ({ agent, status }) => {
    const key = rememberLineage(agent)
    if (status !== 'idle') return
    if (key !== undefined) activeTurns.delete(key)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    const key = sessionOf(agent)
    if (key !== undefined) activeTurns.delete(String(key))
  })
  ctx.on('subagent/start', (info) => {
    if (info?.id === undefined || info?.parentSessionId === undefined) return
    parents.set(String(info.id), String(info.parentSessionId))
  })

  ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
    const providers = read(config.providers, {})
    const settings = providers !== null && typeof providers === 'object' && Object.hasOwn(providers, request.provider)
      ? providers[request.provider]
      : undefined
    if (settings !== undefined && read(settings.enabled, ENTRY_DEFAULTS.enabled) && request.sessionId !== undefined) {
      const sessionId = String(request.sessionId)
      const configuredMode = read(settings.subagentCalls, ENTRY_DEFAULTS.subagentCalls)
      const mode = SUBAGENT_MODES.has(configuredMode) ? configuredMode : ENTRY_DEFAULTS.subagentCalls
      const sharedTree = mode !== 'independent'
      // Thread is the conversation: normally this agent's own DSH session, or the
      // root conversation when this provider opts into sharing a subagent tree.
      // It includes auxiliary calls even when they get no explicit Trace below.
      const threadId = sharedTree ? rootOf(sessionId) : sessionId
      if (read(settings.threadHeader, ENTRY_DEFAULTS.threadHeader)) headers.set('AH-Thread-Id', threadId)
      // Trace is one user turn plus the work it triggers. Background/session-scoped
      // calls deliberately omit it so AxonHub gives each invocation its own Trace
      // under this Thread; without an active turn, omit rather than reuse a stale id.
      if (read(settings.traceHeader, ENTRY_DEFAULTS.traceHeader) && TURN_PURPOSES.has(request.purpose)) {
        const active = activeTurns.get(sessionId)
        // shared-trace uses the inherited root-turn anchor. shared-thread and
        // independent keep the concrete agent's own turn trace.
        const traceId = active === undefined ? undefined : mode === 'shared-trace' ? active.traceId : active.ownTraceId
        if (traceId !== undefined) headers.set('AH-Trace-Id', traceId)
      }
    }
    return next()
  })
}
