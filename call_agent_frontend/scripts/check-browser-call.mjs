// Exercise the actual page handlers with a simulated SDK. No network or paid calls.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../app/voice/browser-test/page.tsx', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const flush = () => new Promise(resolve => setImmediate(resolve))
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function harness({ token, registration, connection, initialStatus = 'connecting' } = {}) {
  const states = [], devices = [], effects = []
  let tokenRequests = 0
  class FakeCall extends EventEmitter {
    currentStatus = initialStatus
    disconnects = 0
    status() { return this.currentStatus }
    disconnect() { this.disconnects++; this.currentStatus = 'closed'; this.emit('disconnect') }
  }
  const call = new FakeCall()
  class FakeDevice extends EventEmitter {
    destroyed = false
    connects = 0
    updates = 0
    constructor() { super(); devices.push(this) }
    async register() { if (registration) await registration.promise }
    async connect() { this.connects++; return typeof connection === 'function' ? connection() : connection ? connection.promise : call }
    updateToken() { this.updates++ }
    destroy() { this.destroyed = true }
  }
  const jsx = (type, props) => ({ type, props })
  const module = { exports: {} }
  const modules = {
    react: {
      useRef: value => ({ current: value }),
      useState: value => { const index = states.push(value) - 1; return [value, next => { states[index] = next }] },
      useEffect: effect => effects.push(effect()),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@twilio/voice-sdk': { Device: FakeDevice },
    'lucide-react': {},
    '@/components/OmniPage': { PageHeader: 'PageHeader' },
    '@/components/PlatformUI': {
      ActionButton: 'ActionButton', Spinner: 'Spinner', StatusBadge: 'StatusBadge',
      api: async () => { tokenRequests++; return typeof token === 'function' ? token() : token ? token.promise : { data: { token: 'synthetic' } } },
    },
    '@/components/lead-language': { LEAD_LANGUAGES: [] },
  }
  vm.runInNewContext(compiled, {
    exports: module.exports, module, URLSearchParams, Error,
    require: name => { assert.ok(name in modules, `Unexpected dependency: ${name}`); return modules[name] },
  })
  const tree = module.exports.default()
  function buttons(node) {
    if (!node || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(buttons)
    return [...(node.type === 'ActionButton' ? [node] : []), ...buttons(node.props?.children)]
  }
  const [start, end] = buttons(tree).map(button => button.props.onClick)
  return { start, end, call, devices, states, unmount: () => effects.forEach(cleanup => cleanup?.()), get tokenRequests() { return tokenRequests } }
}

// connect() resolving is not acceptance; remote termination releases everything.
{
  const h = harness()
  const first = h.start(), duplicate = h.start()
  await Promise.all([first, duplicate])
  assert.equal(h.tokenRequests, 1)
  assert.equal(h.states[0], 'connecting')
  h.call.currentStatus = 'open'
  h.call.emit('accept')
  assert.equal(h.states[0], 'connected')
  h.call.emit('disconnect')
  assert.equal(h.states[0], 'idle')
  assert.ok(h.devices[0].destroyed)
  h.call.currentStatus = 'connecting'
  await h.start()
  assert.equal(h.devices.length, 2)
  h.devices[0].emit('error', new Error('stale device error'))
  assert.equal(h.states[0], 'connecting')
  h.end()
}

// Ending during token acquisition or registration prevents any subsequent connect.
for (const phase of ['token', 'registration']) {
  const gate = deferred()
  const h = harness({ [phase]: gate })
  const pending = h.start()
  await flush()
  h.end()
  gate.resolve({ data: { token: 'synthetic' } })
  await pending
  assert.equal(h.states[0], 'idle')
  assert.ok(h.devices.every(device => device.destroyed && device.connects === 0))
}

// A late connect result must be disconnected after cancellation or unmount.
for (const action of ['end', 'unmount']) {
  const connection = deferred()
  const h = harness({ connection })
  const pending = h.start()
  await flush()
  h[action]()
  const stateAfterCleanup = h.states[0]
  connection.resolve(h.call)
  await pending
  assert.ok(h.call.disconnects > 0)
  assert.ok(h.devices[0].destroyed)
  h.call.emit('accept')
  assert.equal(h.states[0], stateAfterCleanup)
}

for (const [event, expected] of [['cancel', 'idle'], ['reject', 'error'], ['error', 'error']]) {
  const h = harness()
  await h.start()
  h.call.emit(event, new Error('simulated call failure'))
  assert.equal(h.states[0], expected)
  assert.ok(h.devices[0].destroyed)
}

// Already accepted/closed calls are reconciled when connect resolves.
for (const [initialStatus, expected] of [['open', 'connected'], ['closed', 'idle']]) {
  const h = harness({ initialStatus })
  await h.start()
  assert.equal(h.states[0], expected)
  h.unmount()
}

// An old failure cannot replace the state of a newer attempt.
{
  const connection = deferred()
  let attempts = 0
  const h = harness({ connection: () => ++attempts === 1 ? connection.promise : h.call })
  const old = h.start()
  await flush()
  h.end()
  await h.start()
  connection.reject(new Error('cancelled connection'))
  await old
  assert.equal(h.states[0], 'connecting')
  h.end()
}

// Token refresh completing after cleanup must not touch a destroyed Device.
{
  const refresh = deferred()
  let requests = 0
  const h = harness({ token: () => ++requests === 1 ? { data: { token: 'synthetic' } } : refresh.promise })
  await h.start()
  h.devices[0].emit('tokenWillExpire')
  await flush()
  h.end()
  refresh.resolve({ data: { token: 'renewed-synthetic' } })
  await flush()
  assert.equal(h.devices[0].updates, 0)
}
console.log('Passed browser-call lifecycle checks: acceptance, hangup, cancellation races, unmount, failures, retries and stale events.')
