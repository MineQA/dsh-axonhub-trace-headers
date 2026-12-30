window.__ModuleLoader__.load({
  id: '@onesnowmen/dsh-axonhub-trace-headers',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ROW_ID = 'axonhub-session-trace-headers'
    const DEFAULTS = { enabled: false, threadHeader: true, traceHeader: true }
    const SUBAGENT_MODES = ['independent', 'shared-thread', 'shared-trace']

    function TraceSettings({ t, form, provider, configured }) {
      const subscribe = React.useCallback(listener => form.subscribe(listener), [form])
      const getSnapshot = React.useCallback(() => form.getSnapshot(), [form])
      const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
      const [failure, setFailure] = React.useState(null)

      // Hooks must run unconditionally; draft provider cards (configured === false) stay blank.
      if (!provider || !provider.provider || !configured) return null

      const providerId = provider.provider
      const providers = snapshot.value && snapshot.value.providers
      const entry = providers !== null && typeof providers === 'object' && Object.hasOwn(providers, providerId)
        && providers[providerId] !== null && typeof providers[providerId] === 'object'
        ? providers[providerId]
        : {}
      // The Host resolves each missing field through the same defaults; apply them per field
      // because a saved provider may only contain the switches the user has touched.
      const settings = {
        enabled: entry.enabled === true,
        threadHeader: entry.threadHeader !== false,
        traceHeader: entry.traceHeader !== false,
        subagentCalls: SUBAGENT_MODES.includes(entry.subagentCalls) ? entry.subagentCalls : 'independent',
      }
      const editable = snapshot.status === 'ready' && snapshot.writable
      const set = (field, next) => {
        setFailure(null)
        let pending
        try {
          pending = form.mutate([{ op: 'set', path: ['providers', providerId, field], value: next }])
        } catch (_error) {
          setFailure(t('saveFailed'))
          return
        }
        Promise.resolve(pending).then(accepted => {
          if (!accepted) setFailure(t('saveFailed'))
        }, () => { setFailure(t('saveFailed')) })
      }
      const box = { display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 12 }
      return h('div', null,
        h('div', { style: { fontSize: 12, fontWeight: 600, marginTop: 10 } }, t('title')),
        h('label', { style: box },
          h('input', { type: 'checkbox', checked: settings.enabled, disabled: !editable, onChange: e => set('enabled', e.target.checked) }),
          t('enabled')),
        h('label', { style: box },
          h('input', { type: 'checkbox', checked: settings.threadHeader, disabled: !editable || !settings.enabled, onChange: e => set('threadHeader', e.target.checked) }),
          t('threadHeader')),
        h('label', { style: box },
          h('input', { type: 'checkbox', checked: settings.traceHeader, disabled: !editable || !settings.enabled, onChange: e => set('traceHeader', e.target.checked) }),
          t('traceHeader')),
        h('label', { style: { ...box, marginTop: 8 } },
          t('subagentCalls'),
          h('select', {
            value: settings.subagentCalls,
            disabled: !editable || !settings.enabled,
            style: { font: 'inherit', maxWidth: '100%' },
            onChange: e => set('subagentCalls', e.target.value),
          }, SUBAGENT_MODES.map(mode => h('option', { key: mode, value: mode }, t('subagent_' + mode.replace('-', '_')))))),
        failure === null ? null : h('div', { role: 'alert', style: { fontSize: 12, color: 'var(--danger, #d93025)' } }, failure),
      )
    }

    return {
      inject: ['slots', 'configForms', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('axonhubTraceHeaders', {
          en: {
            title: 'AxonHub trace headers',
            enabled: 'Add AxonHub tracking headers to this provider',
            threadHeader: 'AH-Thread-Id: DSH session id (including auxiliary calls)',
            traceHeader: 'AH-Trace-Id: user turn + its auto-review / in-turn compaction',
            subagentCalls: 'Subagent attribution',
            subagent_independent: 'Independent Thread / Trace',
            subagent_shared_thread: 'Shared root Thread, own Trace',
            subagent_shared_trace: 'Share root user-turn Trace',
            saveFailed: 'Could not save this setting. Please try again.',
          },
          zh: {
            title: 'AxonHub 追踪请求头',
            enabled: '为该供应商的模型请求添加 AxonHub 追踪头',
            threadHeader: 'AH-Thread-Id：当前 DSH 会话 ID（含辅助调用）',
            traceHeader: 'AH-Trace-Id：用户轮次及其自动审查、轮内压缩',
            subagentCalls: '子代理归属',
            subagent_independent: '独立 Thread / Trace',
            subagent_shared_thread: '共享根 Thread（Trace 独立）',
            subagent_shared_trace: '继承根用户轮次 Trace',
            saveFailed: '保存失败，请重试。',
          },
        }), 'axonhub-session-trace-headers: dictionaries')
        const t = ctx.locale.bind('axonhubTraceHeaders')
        const form = ctx.configForms.get(ROW_ID)
        ctx.effect(() => ctx.configForms.whileServed([ROW_ID], () =>
          ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
            name: 'settings.models.provider-card', key: 'llm-pi-ai',
          }, props => h(TraceSettings, { t, form, provider: props.provider, configured: props.configured })))), 'axonhub-session-trace-headers: provider card')
      },
    }
  },
})
