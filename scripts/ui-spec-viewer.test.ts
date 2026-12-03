import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Spec } from '../common/ui-spec/parser/parser.ts'
import { deriveModel, splitStatements } from '../common/ui-spec/viewer/src/model.ts'
import { drawableEdges } from '../common/ui-spec/viewer/src/edges.ts'
import { connectedFields, visibleModel } from '../common/ui-spec/viewer/src/filter.ts'
import { qualifiedName, renderBackend, renderEdge, renderNode } from '../common/ui-spec/viewer/src/inspector.ts'
import { literalFields, literalType } from '../common/ui-spec/viewer/src/literal-fields.ts'
import { LANE_GAP, MARGIN, Router, bezierControls, bezierPoint, combLanes, separate, stub, type Port } from '../common/ui-spec/viewer/src/route.ts'

const left: Port = { x: 0, y: 0, nx: 1, ny: 0 }
const right: Port = { x: 300, y: 0, nx: -1, ny: 0 }

const spec: Spec = JSON.parse(readFileSync(new URL('../common/ui-spec/ui-root.example.ui.json', import.meta.url), 'utf8'))
const model = deriveModel(spec)
const has = (kind: string, from: string, to: string) =>
  model.edges.some((e) => e.kind === kind && e.from === from && e.to === to)

test('splitStatements ignores semicolons inside strings and brackets', () => {
  assert.deepEqual(splitStatements("a = [1; 2]; b('x;y'); c"), ['a = [1; 2]', "b('x;y')", 'c'])
})

test('derives nodes and page columns from the example spec', () => {
  assert.deepEqual(model.state.map((s) => s.name), ['authenticated_provider', 'chat_transcript'])
  assert.equal(model.methods.length, 6)
  assert.equal(model.nodes.has('x:https://www.openworkbookai.org/help'), false)
  assert.equal(model.pages[0].entry, true)
  assert.deepEqual(Object.fromEntries(model.columns), { provider_selection: 0, open_router_sign_in: 1, open_ai_sign_in: 1, chat_page: 2 })
})

test('reads navigation, method calls and dataflow from the parsed spec', () => {
  assert.ok(has('nav', 'e:provider_selection/select_open_router', 'p:open_router_sign_in'))
  assert.ok(has('methodCall', 'e:open_router_sign_in/save_key', 'm:chat_manager.auth_open_router'))
  assert.ok(has('dataflow', 'e:open_router_sign_in/api_key', 'm:chat_manager.auth_open_router'))
  assert.ok(has('dataflow', 'm:chat_manager.send_message', 'e:chat_page/send'))
  assert.ok(has('dataflow', 'e:open_router_sign_in/save_key', 's:authenticated_provider'))
  assert.ok(has('dataflow', 'f:chat_transcript/[]/role', 'e:chat_page/transcript'))
  assert.ok(has('dataflow', 'f:chat_transcript/[]/content', 'e:chat_page/transcript'))
  const sendWrites = model.edges.filter((e) => e.kind === 'dataflow' && e.from === 'e:chat_page/send' && e.to === 's:chat_transcript')
  assert.equal(sendWrites.length, 1, 'repeated writes to the same variable are one edge')
})

test('viewer uses serialized relationships without deriving them again', () => {
  const withoutEdges = deriveModel({ ...spec, relationships: [] })
  assert.deepEqual(withoutEdges.edges, [])
  assert.equal(withoutEdges.columns.get('chat_page'), 1)
})

test('container statuses derive from child changes and hidden unchanged content is pruned upward', () => {
  const input: Spec = {
    id: 'filter',
    contentState: { variables: [
      { id: 's:context', name: 'context', initialization: 'context = 0;', changeType: 'unchanged' },
      { id: 's:orphan', name: 'orphan', initialization: 'orphan = 0;', changeType: 'unchanged' },
    ] },
    backends: {
      active: { methods: {
        changed: { signature: 'changed(): void', changeType: 'added' },
        context: { signature: 'context(): void', changeType: 'unchanged' },
        orphan: { signature: 'orphan(): void', changeType: 'unchanged' },
      } },
      hidden: { methods: { orphan: { signature: 'orphan(): void', changeType: 'unchanged' } } },
    },
    pages: {
      active: { pageName: 'active', elements: [
        { id: 'group', kind: 'container', children: [
          { id: 'changed', kind: 'button', changeType: 'added' },
          { id: 'context', kind: 'text', changeType: 'unchanged' },
          { id: 'orphan', kind: 'button', changeType: 'unchanged' },
        ] },
        { id: 'empty', kind: 'container', children: [{ id: 'orphan_nested', kind: 'text', changeType: 'unchanged' }] },
      ] },
      hidden: { pageName: 'hidden', elements: [{ id: 'orphan', kind: 'button', changeType: 'unchanged' }] },
    },
    relationships: [
      { kind: 'dataflow', from: 'e:active/changed', to: 'e:active/context' },
      { kind: 'dataflow', from: 'e:active/changed', to: 's:context' },
      { kind: 'methodCall', from: 'e:active/changed', to: 'm:active.context' },
      { kind: 'nav', from: 'e:active/orphan', to: 'p:hidden', changeType: 'added' },
    ],
  }
  const full = deriveModel(input)
  assert.equal(full.elements.find((element) => element.name === 'group')?.changeType, 'modified')
  assert.equal(full.elements.find((element) => element.name === 'empty')?.changeType, 'unchanged')
  assert.equal(full.pages[0].changeType, 'modified')
  assert.equal(full.pages[1].changeType, 'unchanged')
  assert.equal(full.backends[0].changeType, 'modified')
  assert.equal(full.backends[1].changeType, 'unchanged')
  assert.equal(visibleModel(full, true), full)

  const visible = visibleModel(full, false)
  assert.deepEqual(visible.pages.map((page) => page.name), ['active'])
  assert.deepEqual(visible.elements.map((element) => element.name), ['group', 'changed', 'context'])
  assert.deepEqual(visible.state.map((node) => node.name), ['context'])
  assert.deepEqual(visible.methods.map((node) => node.name), ['changed', 'context'])
  assert.deepEqual(visible.backends.map((backend) => backend.name), ['active'])
  assert.equal(visible.edges.length, 3)
  assert.ok(visible.edges.every((edge) => visible.nodes.has(edge.from) && visible.nodes.has(edge.to)))
})

test('nested container status derives from its leaves up to the page', () => {
  const input: Spec = {
    id: 'nested',
    contentState: { variables: [] },
    backends: {},
    pages: { home: { pageName: 'home', elements: [{ id: 'outer', kind: 'container', children: [
      { id: 'inner', kind: 'container', children: [{ id: 'new', kind: 'text', changeType: 'added' }] },
    ] }] } },
    relationships: [],
  }
  const full = deriveModel(input)
  assert.deepEqual(full.elements.map((element) => element.changeType), ['added', 'added', 'added'])
  assert.equal(full.pages[0].changeType, 'added')
  assert.deepEqual(visibleModel(full, false).elements.map((element) => element.name), ['outer', 'inner', 'new'])
})

test('viewer groups repeated elements and displays their state and item paths', () => {
  const full = deriveModel({
    id: 'revisions',
    contentState: { variables: [{ id: 's:snapshot', name: 'snapshot', initialization: 'snapshot = getSnapshot();' }] },
    backends: {},
    pages: { history: { pageName: 'history', elements: [
      { id: 'current', kind: 'text', changeType: 'unchanged' },
      { kind: 'for', loopVariable: 'point', collection: { kind: 'state', root: 's:snapshot', path: ['restorePoints'] }, children: [
        { id: 'acceptanceTime', kind: 'text', changeType: 'added', derived_content: [
          { kind: 'loopVariable', root: 'point', path: ['acceptedAt'] },
          { kind: 'state', root: 's:snapshot', path: ['time', 'zone'] },
        ] },
      ] },
    ] } },
    relationships: [{ kind: 'dataflow', from: 's:snapshot', to: 'e:history/acceptanceTime' }],
  })
  const visible = visibleModel(full, false)
  assert.deepEqual(visible.elements.map((element) => element.name), ['for point in snapshot.restorePoints', 'acceptanceTime'])
  const [loop, label] = visible.elements
  assert.deepEqual(loop.children, [label.id])
  assert.equal(loop.changeType, 'added')
  assert.equal(qualifiedName(visible, label.id), 'history › for point in snapshot.restorePoints › acceptanceTime')
  assert.match(renderNode(visible, label), /point\.acceptedAt, snapshot\.time\.zone/)
})

test('keeps a method call distinct from its return dataflow', () => {
  const edges = drawableEdges(model, new Set())
  const send = edges.filter((e) => [e.from, e.to].includes('e:chat_page/send') && [e.from, e.to].includes('m:chat_manager.send_message'))
  assert.deepEqual(send.map((edge) => edge.kind), ['methodCall', 'dataflow'])
  assert.ok(send.every((edge) => edge.members.length === 1))
  assert.notEqual(send[0].fromSide, send[1].toSide, 'call and return attach to different sides of the element')
})

test('collapsing a page reroutes method calls and argument dataflow independently', () => {
  const edges = drawableEdges(model, new Set(['open_router_sign_in']))
  const toAuth = edges.filter((e) => e.to === 'm:chat_manager.auth_open_router')
  assert.deepEqual(toAuth.map((edge) => edge.kind), ['methodCall', 'dataflow'])
  assert.ok(toAuth.every((edge) => edge.from === 'p:open_router_sign_in' && edge.members.length === 1))
  assert.ok(edges.every((e) => !e.from.startsWith('e:open_router_sign_in/') && !e.to.startsWith('e:open_router_sign_in/')))
})

test('single-direction return navigation leaves the source right side and enters the target left side', () => {
  const edges = drawableEdges(model, new Set(['open_router_sign_in', 'open_ai_sign_in', 'chat_page']))
  const returns = edges.filter((e) => e.kind === 'nav' && e.to === 'p:provider_selection')
  assert.equal(returns.length, 3)
  for (const edge of returns) {
    assert.equal(edge.fromSide, 'r')
    assert.equal(edge.toSide, 'l')
    assert.equal(edge.toAnchor, true)
  }
})

test('navigation between two collapsed pages merges into one two-way rail', () => {
  const all = new Set(model.pages.map((p) => p.name))
  const nav = drawableEdges(model, all).filter((e) => e.kind === 'nav')
  const pair = nav.filter((e) => [e.from, e.to].includes('p:provider_selection') && [e.from, e.to].includes('p:open_router_sign_in'))
  assert.equal(pair.length, 1)
  assert.equal(pair[0].from, 'p:provider_selection', 'the forward direction is drawn')
  assert.equal(pair[0].fromSide, 'r')
  assert.equal(pair[0].toSide, 'l')
  assert.equal(pair[0].toAnchor, true)
  assert.equal(pair[0].back, true)
  const back = nav.find((e) => e.from === 'p:chat_page' && e.to === 'p:provider_selection')!
  assert.equal(back.back, false, 'a one-way return stays one-way')
  assert.equal(back.fromSide, 'r')
  assert.equal(back.toSide, 'l')
})

test('navigation with different change types stays separate so each rail retains its status', () => {
  const changed = deriveModel({ ...spec, relationships: spec.relationships.map((edge) => ({
    ...edge,
    changeType: edge.from === 'e:provider_selection/select_open_router' ? 'added' as const : 'unchanged' as const,
  })) })
  const all = new Set(changed.pages.map((page) => page.name))
  const pair = drawableEdges(changed, all).filter((edge) =>
    edge.kind === 'nav' && [edge.from, edge.to].includes('p:provider_selection') && [edge.from, edge.to].includes('p:open_router_sign_in'))
  assert.equal(pair.length, 2)
  assert.deepEqual(pair.map((edge) => edge.members[0].changeType), ['added', 'unchanged'])
  assert.ok(pair.every((edge) => !edge.back && edge.members.length === 1))
})

test('navigation from an expanded page stays per trigger', () => {
  const nav = drawableEdges(model, new Set(['open_router_sign_in'])).filter((e) => e.kind === 'nav' && e.to === 'p:open_router_sign_in')
  assert.deepEqual(nav.map((e) => [e.from, e.back]), [['e:provider_selection/select_open_router', false]])
})

test('external link destinations are not drawn as graph nodes or edges', () => {
  assert.ok(model.edges.some((edge) => edge.to === 'x:https://www.openworkbookai.org/help'))
  assert.ok(drawableEdges(model, new Set()).every((edge) => !edge.to.startsWith('x:')))
  assert.match(renderNode(model, model.nodes.get('e:chat_page/help')!), /https:\/\/www\.openworkbookai\.org\/help/)
})

test('routes around a node that blocks the straight path', () => {
  const blocker = { x: 100, y: -50, w: 100, h: 100 }
  const router = new Router([blocker], [stub(left), stub(right)])
  const [c0, c1] = bezierControls(left, right)
  const samples = Array.from({ length: 41 }, (_, i) => bezierPoint(left, c0, c1, right, i / 40))
  assert.equal(router.clear(samples, new Set()), false)
  const path = router.route(left, right, new Set())!
  assert.ok(path.length > 2)
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]]
    for (let t = 0; t <= 1; t += 0.05) {
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
      assert.ok(!(x > blocker.x && x < blocker.x + blocker.w && y > blocker.y && y < blocker.y + blocker.h), 'path stays outside the node')
    }
  }
  assert.deepEqual(path[0], { x: 0, y: 0 })
  assert.deepEqual(path[path.length - 1], { x: 300, y: 0 })
})

test('return navigation routes around its source and target page panels', () => {
  const source = { x: 400, y: 0, w: 250, h: 76 }
  const target = { x: 0, y: 0, w: 250, h: 76 }
  const from: Port = { x: 650, y: 38, nx: 1, ny: 0 }
  const to: Port = { x: 0, y: 38, nx: -1, ny: 0 }
  const router = new Router([source, target], [stub(from), stub(to)])
  const [c0, c1] = bezierControls(from, to)
  const samples = Array.from({ length: 41 }, (_, i) => bezierPoint(from, c0, c1, to, i / 40))
  assert.equal(router.clear(samples, new Set()), false)
  const path = router.route(from, to, new Set())!
  assert.equal(router.clear(path, new Set()), true)
  const crossing = path.slice(1).find((point, index) => point.y === path[index].y && Math.abs(point.x - path[index].x) > source.w)!
  assert.ok(crossing.y <= -MARGIN || crossing.y >= source.h + MARGIN, 'the return rail clears the page row')
  const lanes = separate([path.map((point) => ({ ...point })), path.map((point) => ({ ...point }))])
  for (const lane of lanes) {
    const crossing = lane.slice(1).find((point, index) => point.y === lane[index].y && Math.abs(point.x - lane[index].x) > source.w)!
    assert.ok(crossing.y <= -MARGIN + LANE_GAP / 2 || crossing.y >= source.h + MARGIN - LANE_GAP / 2)
  }
})

test('return navigation still routes when page bounds have subpixel offsets', () => {
  const offset = 0.00005
  const pages = [50, 430, 810].map((x) => ({ x: x + offset, y: 258 + offset, w: 250, h: 76 }))
  const from: Port = { x: 1060 + offset, y: 283.333 + offset, nx: 1, ny: 0 }
  const to: Port = { x: 50 + offset, y: 296 + offset, nx: -1, ny: 0 }
  const router = new Router(pages, [stub(from), stub(to)])
  const path = router.route(from, to, new Set())
  assert.ok(path, 'subpixel page bounds must not force the crossing Bezier fallback')
  assert.equal(router.clear(path, new Set()), true)
})

test('clear detects a panel crossed between sampled points', () => {
  const router = new Router([{ x: 12, y: -5, w: 5, h: 10 }], [])
  assert.equal(router.clear([{ x: 0, y: 0 }, { x: 30, y: 0 }], new Set()), false)
})

test('separate moves routed edges that share a line into their own lanes', () => {
  // Two paths that run along the same horizontal line y=100 between x=60 and x=200.
  const a = [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 300 }]
  const b = [{ x: 60, y: 0 }, { x: 60, y: 100 }, { x: 260, y: 100 }, { x: 260, y: 300 }]
  const [pa, pb] = separate([a, b])
  const horizontal = (path: { x: number; y: number }[]) => path.slice(0, -1).flatMap((p, k) =>
    Math.abs(p.y - path[k + 1].y) < 0.01 && Math.abs(p.x - path[k + 1].x) > 0.01 ? [p.y] : [])
  assert.ok(Math.abs(horizontal(pa)[0] - horizontal(pb)[0]) >= 16)
  // Endpoints and the stubs leaving them stay where they were.
  assert.deepEqual([pa[0], pa.at(-1), pb[0], pb.at(-1)], [{ x: 0, y: 0 }, { x: 200, y: 300 }, { x: 60, y: 0 }, { x: 260, y: 300 }])
  assert.equal(pa[1].x, 0)
  assert.equal(pb[1].x, 60)
})

test('inspector shows the full initialization statement and method signature', () => {
  const state = renderNode(model, model.nodes.get('s:chat_transcript')!)
  assert.match(state, /chat_transcript = \[\];/)
  const method = renderNode(model, model.nodes.get('m:chat_manager.send_message')!)
  assert.match(method, /send_message\(content: string\): \{ role: &#39;user&#39;|send_message\(content: string\): \{ role: 'user'/)
  assert.match(method, /Add the user message/)
})

test('inspector shows change types on nodes, backends, and edges when present', () => {
  for (const node of [model.pages[0], model.elements[0], model.methods[0], model.state[0]]) {
    assert.match(renderNode(model, { ...node, changeType: 'modified' }), /modified<\/span>/)
  }
  assert.match(renderBackend({ ...model.backends[0], changeType: 'deleted' }), /deleted<\/span>/)
  assert.doesNotMatch(renderNode(model, model.pages[0]), /class="change-chip"/)

  const single = drawableEdges(model, new Set()).find((edge) => edge.kind === 'nav' && edge.members.length === 1)!
  assert.match(renderEdge(model, { ...single, members: [{ ...single.members[0], changeType: 'added' }] }), /added<\/span>/)
  const merged = drawableEdges(model, new Set(['chat_page'])).find((edge) => edge.kind === 'dataflow' && edge.members.length > 1)!
  const changed = { ...merged, members: merged.members.map((member) => ({ ...member, changeType: 'modified' as const })) }
  assert.equal(renderEdge(model, changed).match(/modified<\/span>/g)?.length, changed.members.length)
  const nav = drawableEdges(model, new Set(model.pages.map((page) => page.name))).find((edge) => edge.kind === 'nav' && edge.back)!
  const changedNav = { ...nav, members: nav.members.map((member) => ({ ...member, changeType: 'added' as const })) }
  assert.equal(renderEdge(model, changedNav).match(/added<\/span>/g)?.length, changedNav.members.length)
  assert.doesNotMatch(renderEdge(model, single), /class="change-chip"/)
})

test('inspector distinguishes direct and derived content', () => {
  const help = renderNode(model, model.nodes.get('e:chat_page/help')!)
  assert.match(help, /<span>Content<\/span>.*&quot;Help&quot;/)
  const provider = renderNode(model, model.nodes.get('e:chat_page/signed_in_provider')!)
  assert.match(provider, /<span>Content<\/span>.*>authenticated_provider<\/pre>/)
  const transcript = renderNode(model, model.nodes.get('e:chat_page/transcript')!)
  assert.match(transcript, /<span>Derived content<\/span>.*>entry\.role, entry\.content<\/pre>/)
  const count = renderNode(model, model.nodes.get('e:chat_page/message_count')!)
  assert.match(count, /<span>Derived content<\/span>.*chat_transcript\.length<\/pre>/)
})

test('inspector shows the full on_click of elements that have one', () => {
  const html = renderNode(model, model.nodes.get('e:chat_page/send')!)
  assert.match(html, /on_click/)
  assert.match(html, /const reply = chat_manager\.send_message\(message\);\nchat_transcript = \[\.\.\.chat_transcript, reply\];/)
  assert.doesNotMatch(renderNode(model, model.nodes.get('e:chat_page/message')!), /on_click/)
})

test('inspector names both ends of single and merged edges', () => {
  assert.equal(qualifiedName(model, 'e:chat_page/sign_out'), 'chat_page › settings › sign_out')
  const edges = drawableEdges(model, new Set(['open_router_sign_in']))
  const merged = drawableEdges(model, new Set(['chat_page']), new Set(['s:chat_transcript'])).find((e) => e.kind === 'dataflow' && [e.from, e.to].includes('p:chat_page') && [e.from, e.to].includes('s:chat_transcript'))!
  const mergedHtml = renderEdge(model, merged)
  assert.match(mergedHtml, /5 edges/)
  assert.match(mergedHtml, /chat_transcript\[\]\.role/)
  assert.match(mergedHtml, /chat_page › clear_chat/)
  assert.match(mergedHtml, /chat_page › for entry in chat_transcript › transcript/)
  const single = edges.find((e) => e.members.length === 1 && e.kind === 'methodCall' && e.to === 'm:chat_manager.reset_chat')!
  const singleHtml = renderEdge(model, single)
  assert.match(singleHtml, /From/)
  assert.match(singleHtml, /chat_page › clear_chat/)
  assert.match(singleHtml, /chat_manager\.reset_chat/)
})

test('navigation inspector shows the pages and the element that triggers each navigation', () => {
  const all = new Set(model.pages.map((p) => p.name))
  const rail = drawableEdges(model, all).find((e) => e.kind === 'nav' && e.from === 'p:provider_selection' && e.to === 'p:open_router_sign_in')!
  const html = renderEdge(model, rail)
  assert.match(html, /Two-way navigation/)
  assert.match(html, /Triggered by/)
  assert.match(html, /provider_selection › select_open_router/)
  assert.match(html, /open_router_sign_in › back_to_providers/)
  const single = drawableEdges(model, new Set()).find((e) => e.kind === 'nav' && e.members.length === 1 && e.members[0].from === 'e:chat_page/sign_out')!
  const one = renderEdge(model, single)
  assert.match(one, /chat_page › settings › sign_out/)
  assert.match(one, /data-jump-node="p:chat_page"/, 'the From card is the trigger page')
})

test('content-state inner fields come from declared literals and dotted reads', () => {
  const nested: Spec = {
    id: 'fields',
    contentState: { variables: [
      { id: 's:settings', name: 'settings', initialization: "settings = { model: 'terra', limits: { max: 10 } };" },
      { id: 's:items', name: 'items', initialization: 'items = [];' },
    ] },
    backends: {},
    pages: { home: { pageName: 'home', elements: [
      { kind: 'text', id: 'limit', io: 'output', content: [{ kind: 'state', root: 's:settings', path: ['limits', 'max'] }] },
      { kind: 'text', id: 'count', io: 'output', derived_content: [{ kind: 'state', root: 's:items', path: ['length'] }] },
      { kind: 'for', loopVariable: 'item', collection: { kind: 'state', root: 's:items' }, children: [
        { kind: 'text', id: 'title', io: 'output', content: [{ kind: 'loopVariable', root: 'item', path: ['title'] }] },
      ] },
    ] } },
    relationships: [
      { kind: 'dataflow', from: 's:settings', to: 'e:home/limit', path: ['limits', 'max'] },
      { kind: 'dataflow', from: 's:items', to: 'e:home/count', path: ['length'] },
      { kind: 'dataflow', from: 's:items', to: 'e:home/title', path: ['[]', 'title'] },
    ],
  }
  const m = deriveModel(nested)
  const field = (id: string) => m.nodes.get(id) as Extract<ReturnType<typeof m.nodes.get>, { type: 'field' }>
  assert.deepEqual(m.state.map((s) => [s.name, s.valueType, s.fields]), [
    ['settings', 'object', ['f:settings/model', 'f:settings/limits']],
    ['items', 'array', ['f:items/length', 'f:items/[]']],
  ])
  assert.deepEqual([field('f:settings/limits/max').valueType, field('f:settings/limits/max').value, field('f:settings/limits/max').declared], ['number', '10', true])
  assert.deepEqual([field('f:items/length').derived, field('f:items/length').valueType], [true, 'number'])
  assert.deepEqual([field('f:items/[]').valueType, field('f:items/[]/title').declared, field('f:items/[]/title').valueType], ['object', false, 'unknown'])
  assert.deepEqual(field('f:items/[]/title').reads, [{ element: 'e:home/title', text: 'item.title' }])
  assert.deepEqual(m.edges.map((e) => e.from), ['f:settings/limits/max', 'f:items/length', 'f:items/[]/title'])
  assert.equal(qualifiedName(m, 'f:items/[]/title'), 'items[].title')

  const from = (state = new Set<string>(), groups = new Set<string>()) => drawableEdges(m, new Set(), state, groups).map((e) => [e.from, e.fromSide])
  assert.deepEqual(from(), [['f:settings/limits/max', 'r'], ['f:items/length', 'r'], ['f:items/[]/title', 'r']])
  assert.deepEqual(from(new Set(), new Set(['f:settings/limits'])), [['f:settings/limits', 'r'], ['f:items/length', 'r'], ['f:items/[]/title', 'r']])
  assert.deepEqual(from(new Set(['s:items', 's:settings'])), [['s:settings', 'b'], ['s:items', 'b'], ['s:items', 'b']])

  const html = renderNode(m, field('f:items/[]/title'))
  assert.match(html, /items\[\]\.title/)
  assert.match(html, /Inferred from the references below/)
  assert.match(html, /item\.title/)
  assert.match(renderNode(m, m.nodes.get('s:settings')!), /settings\.limits\.max/)
})

test('initialization literals declare typed inner fields for the viewer', () => {
  assert.deepEqual(literalFields("settings = { model: 'terra', limits: { max_tokens: 1024, strict: true }, tags: [], owner: null, label: `a${b}c`, 'quoted key': 1, computed: getDefault(), ...rest, [key]: 2, short };"), [
    { name: 'model', type: 'string', value: "'terra'" },
    { name: 'limits', type: 'object', fields: [
      { name: 'max_tokens', type: 'number', value: '1024' },
      { name: 'strict', type: 'boolean', value: 'true' },
    ] },
    { name: 'tags', type: 'array' },
    { name: 'owner', type: 'null', value: 'null' },
    { name: 'label', type: 'string', value: '`a${b}c`' },
    { name: 'quoted key', type: 'number', value: '1' },
    { name: 'computed', type: 'unknown' },
  ])
  assert.deepEqual(literalFields("messages = [{ role: 'user', content: 'hi' }, { role: 'assistant', pending: false }];"), [{ name: '[]', type: 'object', fields: [
    { name: 'role', type: 'string' },
    { name: 'content', type: 'string', value: "'hi'" },
    { name: 'pending', type: 'boolean', value: 'false' },
  ] }])
  assert.deepEqual(literalFields('values = [{ text: "}" }];'), [{ name: '[]', type: 'object', fields: [{ name: 'text', type: 'string', value: '"}"' }] }])
  for (const init of ['total = 0;', 'snapshot = getSnapshot();', "name = 'a' + suffix;", 'broken = { a: ;']) assert.deepEqual(literalFields(init), [])
  assert.deepEqual(['a = [];', "a = 'x';", 'a = -1.5;', 'a = false;', 'a = { b: 1 };', 'a = load();', "a = 'x' + y;"].map(literalType),
    ['array', 'string', 'number', 'boolean', 'object', 'unknown', 'unknown'])
})

test('state edges without a path take the field paths their element reads', () => {
  const legacy: Spec = {
    id: 'legacy',
    contentState: { variables: [{ id: 's:snapshot', name: 'snapshot', initialization: 'snapshot = getSnapshot();', changeType: 'unchanged' }] },
    backends: {},
    pages: { home: { pageName: 'home', elements: [
      { kind: 'text', id: 'count', io: 'output', content: [{ kind: 'state', root: 's:snapshot', path: ['points', 'length'] }, { kind: 'state', root: 's:snapshot' }] },
      { kind: 'for', loopVariable: 'point', collection: { kind: 'state', root: 's:snapshot', path: ['points'] }, children: [
        { kind: 'text', id: 'time', io: 'output', changeType: 'added', content: [{ kind: 'loopVariable', root: 'point', path: ['acceptedAt'] }] },
      ] },
    ] } },
    relationships: [
      { kind: 'dataflow', from: 's:snapshot', to: 'e:home/count', changeType: 'unchanged' },
      { kind: 'dataflow', from: 's:snapshot', to: 'e:home/time', changeType: 'added' },
    ],
  }
  const m = deriveModel(legacy)
  assert.deepEqual(m.edges.map((e) => [e.from, e.to, e.changeType]), [
    ['f:snapshot/points/length', 'e:home/count', 'unchanged'],
    ['s:snapshot', 'e:home/count', 'unchanged'],
    ['f:snapshot/points/[]/acceptedAt', 'e:home/time', 'added'],
  ])
  assert.deepEqual(m.state[0].fields, ['f:snapshot/points'])
  assert.equal((m.nodes.get('f:snapshot/points') as { valueType: string }).valueType, 'array')
})

test('the viewer shows only inner fields with a drawn edge, under the active filters', () => {
  const input: Spec = {
    id: 'pruned',
    contentState: { variables: [
      { id: 's:settings', name: 'settings', initialization: "settings = { model: 'terra', limits: { max: 10, min: 0 }, unused: { a: 1 } };", changeType: 'unchanged' },
      { id: 's:plain', name: 'plain', initialization: 'plain = { a: 1 };', changeType: 'unchanged' },
    ] },
    backends: {},
    pages: { home: { pageName: 'home', elements: [
      { kind: 'text', id: 'model', io: 'output', changeType: 'unchanged', content: [{ kind: 'state', root: 's:settings', path: ['model'] }] },
      { kind: 'text', id: 'max', io: 'output', changeType: 'added', content: [{ kind: 'state', root: 's:settings', path: ['limits', 'max'] }] },
    ] } },
    relationships: [
      { kind: 'dataflow', from: 's:settings', to: 'e:home/model', path: ['model'], changeType: 'unchanged' },
      { kind: 'dataflow', from: 's:settings', to: 'e:home/max', path: ['limits', 'max'], changeType: 'added' },
    ],
  }
  const m = deriveModel(input)
  const shown = (model: typeof m) => [model.state.map((s) => [s.name, s.fields]), model.fields.map((f) => [f.id, f.children])]
  assert.deepEqual(shown(connectedFields(visibleModel(m, true))), [
    [['settings', ['f:settings/model', 'f:settings/limits']], ['plain', []]],
    [['f:settings/model', []], ['f:settings/limits', ['f:settings/limits/max']], ['f:settings/limits/max', []]],
  ])
  assert.deepEqual(shown(connectedFields(visibleModel(m, false))), [
    [['settings', ['f:settings/limits']]],
    [['f:settings/limits', ['f:settings/limits/max']], ['f:settings/limits/max', []]],
  ])
  assert.equal(connectedFields(visibleModel(m, true)).nodes.has('f:settings/unused/a'), false)
})

test('writes into an inner field end at its row, collapse with it, and show in the inspector', () => {
  const input: Spec = {
    id: 'writes',
    contentState: { variables: [{ id: 's:settings', name: 'settings', initialization: "settings = { model: 'terra', limits: { max: 10 } };", changeType: 'unchanged' }] },
    backends: {},
    pages: { home: { pageName: 'home', elements: [
      { kind: 'button', id: 'pick', io: 'input', changeType: 'added', on_click: "settings.limits.max = 20;" },
      { kind: 'button', id: 'reset', io: 'input', changeType: 'unchanged', on_click: 'settings = {};' },
    ] } },
    relationships: [
      { kind: 'dataflow', from: 'e:home/pick', to: 's:settings', path: ['limits', 'max'], changeType: 'added' },
      { kind: 'dataflow', from: 'e:home/reset', to: 's:settings', changeType: 'unchanged' },
    ],
  }
  const m = deriveModel(input)
  assert.deepEqual(m.edges.map((e) => [e.from, e.to]), [['e:home/pick', 'f:settings/limits/max'], ['e:home/reset', 's:settings']])
  const field = m.nodes.get('f:settings/limits/max')!
  assert.equal(field.type === 'field' && field.writes.join(), 'e:home/pick')
  assert.match(renderNode(m, field), /Written by[\s\S]*e:home\/pick/)
  // Only the field written to stays under the connected-fields filter.
  assert.deepEqual(connectedFields(m).fields.map((f) => f.id), ['f:settings/limits', 'f:settings/limits/max'])
  const sides = (collapsedState: Set<string>, collapsedFields: Set<string>) =>
    drawableEdges(m, new Set(), collapsedState, collapsedFields).map((e) => [e.to, e.toSide])
  assert.deepEqual(sides(new Set(), new Set()), [['f:settings/limits/max', 'r'], ['s:settings', 'b']])
  assert.deepEqual(sides(new Set(), new Set(['f:settings/limits'])), [['f:settings/limits', 'r'], ['s:settings', 'b']])
  assert.deepEqual(sides(new Set(['s:settings']), new Set()), [['s:settings', 'b'], ['s:settings', 'b']])
})

test('comb lanes: each row edge gets its own lane and no row stub crosses another lane', () => {
  // Right edge of one card at x=100: rows at y 10, 20, 30. Two edges go down from row 10, one down from 30, one up from 20.
  const stubs = [
    { card: 'c', x: 100, y: 10, nx: 1, dir: 1 },
    { card: 'c', x: 100, y: 10, nx: 1, dir: 1 },
    { card: 'c', x: 100, y: 30, nx: 1, dir: 1 },
    { card: 'c', x: 100, y: 20, nx: 1, dir: -1 },
    { card: 'c', x: 0, y: 20, nx: -1, dir: 1 },
  ]
  const lanes = combLanes(stubs, 50, 10)
  // Down-going: the lowest row is innermost, then the rows above; up-going edges sit outside them.
  assert.deepEqual(lanes, [160, 170, 150, 180, -50])
  assert.equal(new Set(lanes.slice(0, 4)).size, 4)
})
