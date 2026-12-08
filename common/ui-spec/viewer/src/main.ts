import type { ChangeType, Spec } from '../../parser/parser.ts'
import exampleSpec from '../../ui-root.example.ui.json?raw'
import { droppedFile, pickFile, supportsFileHandles, watchOpenedFile, type FileHandle } from '../../../watch-opened-json.ts'
import { mountDslDiff } from './dsl-diff.ts'
import { deriveModel, fieldPath, isElementGroup, pageOf, type ElementNode, type FieldNode, type Model, type StateNode } from './model.ts'
import { connectedFields, visibleModel } from './filter.ts'
import { drawableEdges, drawableRelationships, type DrawEdge, type Layer, type Side } from './edges.ts'
import { Router, bezierControls, bezierPoint, combLanes, roundedPath, separate, stub, type Point, type Port, type Rect } from './route.ts'
import './styles.css'
import { renderBackend, renderEdge, renderNode, renderOverview } from './inspector.ts'
import { VIEW_TABS, manifestFiles, type ManifestFile, type ManifestTab, type ViewMode, type ViewTab } from './manifest.ts'

/** Direction badge and tint for each io value. */
const IO: Record<string, [string, string]> = {
  input: ['USER →', 'var(--t-input)'],
  output: ['→ USER', 'var(--t-output)'],
  input_output: ['USER ⇄', 'var(--t-both)'],
}
type FilterLayer = 'nav' | 'dataflow'
const LAYERS: [FilterLayer, string][] = [['nav', 'Navigation'], ['dataflow', 'Dataflow + calls']]
const filterLayer = (kind: Layer): FilterLayer => kind === 'nav' ? 'nav' : 'dataflow'
const CHANGE_TYPES: ChangeType[] = ['added', 'modified', 'deleted', 'unchanged']
const changeColor = (changeType?: ChangeType) => `var(--${changeType ?? 'unchanged'})`
const changeStyle = (changeType?: ChangeType) => `--change-color:${changeColor(changeType)}`

interface Placed { edge: DrawEdge; fromEl: Element; toEl: Element; fromRect: Rect; toRect: Rect; fromT: number; toT: number }
interface Drawn { edge: DrawEdge; group: SVGGElement }

const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = `
  <div class="app-shell">
    <header class="review-header">
      <div class="review-title-block">
        <div class="review-title-line"><span class="review-title" data-spec-id></span><span class="stage-chip">UI spec</span></div>
        <div class="review-path"><span class="file-label" data-file-name></span><span class="counts" data-spec-counts></span></div>
      </div>
      <div class="view-navigation" data-spec-tabs role="tablist" aria-label="UI design files" hidden></div>
      <button class="open-button" type="button" data-pick-file>Open file</button><input type="file" data-open hidden>
    </header>
    <div class="dataflow-controls" data-controls>
      <div class="mode-switch" data-mode-switch role="radiogroup" aria-label="View as">
        <button class="mode-button" type="button" data-mode="graph" role="radio" aria-checked="true" title="Graph view"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1" y="1" width="4.5" height="3.5" rx="1"/><rect x="8.5" y="1" width="4.5" height="3.5" rx="1"/><rect x="4.75" y="9.5" width="4.5" height="3.5" rx="1"/><path d="M3.25 4.5v2.5h7.5V4.5M7 7v2.5"/></svg>Graph</button>
        <button class="mode-button" type="button" data-mode="text" role="radio" aria-checked="false" title="Text view"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 3h10M2 6h7M4 9h8M4 12h5"/></svg>Text</button>
      </div>
      <span class="toolbar-divider" aria-hidden="true"></span>
      <div class="graph-controls">
        <div class="layers" data-layers></div>
        <button class="control-button" data-toggle-unchanged hidden></button>
        <button class="control-button" data-toggle-pages></button>
        <button class="control-button" data-toggle-state></button>
        <div class="view-controls">
          <span class="interaction-hint">Wheel to zoom · right-drag to pan</span>
          <div class="zoom-controls" data-zoom>
            <button class="zoom-button" data-z="out" aria-label="Zoom out">−</button>
            <button class="zoom-button" data-z="fit">Fit</button>
            <button class="zoom-button" data-z="in" aria-label="Zoom in">+</button>
          </div>
        </div>
      </div>
    </div>
    <div class="workspace inspector-collapsed" data-workspace>
    <div class="canvas" data-canvas>
      <div class="graph" data-graph></div>
      <div class="legend" data-legend></div>
      <section class="dsl-diff" data-dsl-diff aria-label="UI DSL diff" hidden></section>
      <div class="status-banner" data-status hidden></div>
      <div class="drop-overlay" data-drop hidden>Drop a UI design manifest, .ui.json, .ui.dsl, .diff, or .patch file</div>
    </div>
    <button class="inspector-rail" data-toggle-inspector aria-label="Show inspector" title="Show inspector"><span class="inspector-rail-chevron">‹</span><span class="inspector-rail-label">Inspector</span></button>
    <div class="inspector-resizer" data-inspector-resizer role="separator" aria-label="Resize inspector" aria-orientation="vertical" tabindex="0"><button class="inspector-collapse" data-toggle-inspector aria-label="Hide inspector" title="Hide inspector">›</button></div>
    <aside class="inspector" data-inspector aria-label="UI spec inspector"></aside>
    </div>
  </div>`

const $ = <T extends Element>(selector: string) => app.querySelector<T>(selector)!
const graph = $<HTMLDivElement>('[data-graph]')
const canvas = $<HTMLDivElement>('[data-canvas]')
const dslDiff = $<HTMLElement>('[data-dsl-diff]')
const patchViewer = mountDslDiff(dslDiff, $<HTMLElement>('[data-controls]'))
patchViewer.toolbar.hidden = true
const fileLabel = $<HTMLElement>('[data-file-name]')
const layersEl = $<HTMLDivElement>('[data-layers]')
const statusEl = $<HTMLDivElement>('[data-status]')
const unchangedButton = $<HTMLButtonElement>('[data-toggle-unchanged]')
const pagesButton = $<HTMLButtonElement>('[data-toggle-pages]')
const stateButton = $<HTMLButtonElement>('[data-toggle-state]')
/** What one tab, or one opened file, can show: a spec graph, a text view, or both. */
interface Doc {
  graph?: { spec: Spec; fileName: string }
  text?: { kind: 'dsl' | 'patch'; source: string; fileName: string }
}
interface OpenTab { key: ViewTab; label: string; doc: Doc }

const initialSpec = JSON.parse(exampleSpec) as Spec
const initialModel = deriveModel(initialSpec)
const view = {
  model: initialModel,
  visible: initialModel,
  showUnchanged: true,
  collapsed: new Set<string>(),
  /** Content-state variables drawn collapsed, without their inner fields. */
  collapsedState: new Set<string>(),
  /** Outline group rows (objects, array items) whose children are hidden. */
  collapsedFields: new Set<string>(),
  selected: null as string | null,
  /** Index into view.drawn of the selected edge. */
  selectedEdge: null as number | null,
  /** What the pointer is over; traced like a selection while nothing is selected. */
  hover: null as { node: string } | { edge: number } | null,
  /** The spec's top-level description, shown when nothing is selected. */
  description: initialSpec.description,
  layers: { nav: true, dataflow: true } as Record<FilterLayer, boolean>,
  scale: 1,
  tx: 0,
  ty: 0,
  drawn: [] as Drawn[],
  tabs: [] as OpenTab[],
  activeTab: null as ViewTab | null,
  /** Graph or text; kept when switching tabs. */
  mode: 'graph' as ViewMode,
  doc: { graph: { spec: initialSpec, fileName: 'common/ui-spec/ui-root.example.ui.json' } } as Doc,
  /** The spec the graph was last built from, so returning from text keeps its layout. */
  loadedSpec: null as Spec | null,
  manifestName: null as string | null,
}

function load(model: Model, fileName: string, preserveView: boolean) {
  if (preserveView) {
    const expandedPages = new Set(view.model.pages.filter((page) => !view.collapsed.has(page.name)).map((page) => page.name))
    view.collapsed = new Set(model.pages.filter((page) => !expandedPages.has(page.name)).map((page) => page.name))
    if (view.selected !== null && !model.nodes.has(view.selected) && !model.backends.some((backend) => backend.id === view.selected)) view.selected = null
  } else {
    view.collapsed = new Set(model.pages.map((page) => page.name))
    view.collapsedState = new Set()
    view.collapsedFields = new Set()
    view.selected = null
  }
  view.model = model
  view.hover = null
  const hasChangeTypes = [...model.elements, ...model.state, ...model.methods].some((node) => node.changeType !== undefined)
  if (!preserveView || unchangedButton.hidden || !hasChangeTypes) view.showUnchanged = !hasChangeTypes
  unchangedButton.hidden = !hasChangeTypes
  renderUnchangedButton()
  setFileName(fileName)
  $('[data-spec-id]').textContent = model.id
  $('[data-spec-counts]').textContent = `${model.pages.length} pages · ${model.elements.filter((e) => !isElementGroup(e.kind)).length} elements · ${model.methods.length} API methods · ${model.state.length} content-state vars · ${model.fields.length} inner fields`
  render()
  if (!preserveView) fit()
  renderInspector()
}

function renderTabs() {
  const tabsEl = $<HTMLElement>('[data-spec-tabs]')
  tabsEl.hidden = view.tabs.length === 0
  tabsEl.title = view.manifestName ?? ''
  tabsEl.innerHTML = view.tabs.map((tab) => {
    const files = [...new Set([tab.doc.graph?.fileName, tab.doc.text?.fileName].filter((name) => name !== undefined))].join('\n')
    return `<button class="view-button" data-spec-tab="${tab.key}" role="tab" aria-selected="${view.activeTab === tab.key}" title="${esc(files)}">${tab.label}</button>`
  }).join('')
}

/** The mode the current document is shown in: the chosen one when the document has it. */
function shownMode(doc: Doc): ViewMode {
  return view.mode === 'text' ? (doc.text ? 'text' : 'graph') : (doc.graph ? 'graph' : 'text')
}

function renderModeSwitch(mode: ViewMode, doc: Doc) {
  for (const button of app.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
    const buttonMode = button.dataset.mode as ViewMode
    button.setAttribute('aria-checked', String(buttonMode === mode))
    button.disabled = buttonMode === 'graph' ? !doc.graph : !doc.text
  }
}

function showDoc(doc: Doc, refresh = false) {
  const preserveGraph = refresh && view.doc.graph?.spec === view.loadedSpec && view.doc.graph.fileName === doc.graph?.fileName
  view.doc = doc
  const mode = shownMode(doc)
  renderModeSwitch(mode, doc)
  if (mode === 'graph' && doc.graph) {
    showSpec(doc.graph.spec, doc.graph.fileName, preserveGraph)
  } else if (doc.text) {
    showText(doc.text, doc.graph?.spec.id)
  }
}

function showSpec(spec: Spec, fileName: string, preserveView: boolean) {
  app.classList.remove('showing-text')
  dslDiff.hidden = true
  patchViewer.toolbar.hidden = true
  if (spec === view.loadedSpec) {
    setFileName(fileName)
    $('[data-spec-id]').textContent = view.model.id
  } else {
    view.loadedSpec = spec
    view.description = spec.description
    load(deriveModel(spec), fileName, preserveView)
  }
}

function showText(text: NonNullable<Doc['text']>, specId?: string) {
  const preserveScroll = !dslDiff.hidden && fileLabel.textContent === text.fileName
  app.classList.add('showing-text')
  setFileName(text.fileName)
  $('[data-spec-id]').textContent = text.kind === 'patch' ? 'DSL Diff' : specId ?? text.fileName
  dslDiff.hidden = false
  patchViewer.toolbar.hidden = false
  if (text.kind === 'patch') patchViewer.show(text.source, preserveScroll)
  else patchViewer.showSource(text.source, preserveScroll)
}

function setFileName(fileName: string) {
  fileLabel.textContent = fileName
  fileLabel.title = fileName
}

function selectTab(key: ViewTab, refresh = false) {
  const tab = view.tabs.find((item) => item.key === key)
  if (tab !== undefined) {
    view.activeTab = key
    renderTabs()
    showDoc(tab.doc, refresh)
  }
}

/* ---------- markup ---------- */

const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const elementCount = (page: string) => view.visible.elements.filter((e) => e.page === page && !isElementGroup(e.kind)).length

const badge = (text: string, tone: string) => `<span class="badge" style="--t:${tone}">${esc(text)}</span>`

function elementMarkup(id: string): string {
  const element = view.visible.nodes.get(id) as ElementNode
  if (isElementGroup(element.kind)) {
    const label = element.kind === 'container' ? `${element.name} · container` : element.name
    return `<div class="sub-frame${element.kind === 'for' ? ' loop-frame' : ''}" data-id="${esc(id)}" style="${changeStyle(element.changeType)}"><div class="sub-label">${esc(label)}</div>${element.children.map(elementMarkup).join('')}</div>`
  }
  const io = element.io ? IO[element.io] : undefined
  return `<button class="pill leaf" data-id="${esc(id)}" style="--t:${io?.[1] ?? 'var(--node-stroke)'};${changeStyle(element.changeType)}">${io ? badge(io[0], io[1]) : ''}<span class="n">${esc(element.name)}</span><span class="t">${esc(element.kind.replace('_', ' '))}</span></button>`
}

function methodMarkup(id: string): string {
  const method = view.visible.nodes.get(id)
  if (method?.type !== 'method') return ''
  const params = method.signature.match(/^\w+\s*(\([^)]*\))/)?.[1] ?? method.signature.replace(/^\w+/, '')
  return `<button class="pill method" data-id="${esc(id)}" style="${changeStyle(method.changeType)}" title="${esc(method.signature)}"><span class="g">ƒ</span><span class="n">${esc(method.name)}</span><span class="sig">${esc(params)}</span></button>`
}

/** sys-dataflow cylinder: caps 5.65% of the width, so it scales exactly with preserveAspectRatio="none". */
const CYLINDER = `<svg class="cyl-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="o" vector-effect="non-scaling-stroke" d="M5.65 0 L94.35 0 A5.65 50 0 0 1 94.35 100 L5.65 100 A5.65 50 0 0 1 5.65 0 Z"/><path class="d" vector-effect="non-scaling-stroke" d="M5.65 0 A5.65 50 0 0 0 5.65 100"/></svg>`

/** Frame tab: hexagon for pages, cylinder for content state, dashed external-dependency box for backends. */
function tab(shape: 'hex' | 'cyl' | 'ext', label: string, tone: string, name: string, attrs = ''): string {
  return `<button class="frame-tab ${shape}" style="--t:${tone}" ${attrs}>${shape === 'cyl' ? CYLINDER : ''}<span>${badge(label, tone)}<span class="frame-name">${esc(name)}</span></span></button>`
}

function pageMarkup(name: string): string {
  const page = view.visible.pages.find((p) => p.name === name)!
  const count = elementCount(name)
  const label = page.entry ? 'PAGE · ENTRY' : 'PAGE'
  if (view.collapsed.has(name)) {
    return `<div class="node"><button class="page-node" data-id="${esc(page.id)}" data-anchor="${esc(page.id)}" style="--t:var(--t-page);${changeStyle(page.changeType)}"><span class="hex-fill">${badge(label, 'var(--t-page)')}<span class="frame-name">${esc(name)}</span></span></button>
      <button class="toggle" data-toggle="${esc(name)}" style="right:18px;top:-12px" aria-label="Expand ${count} elements in ${esc(name)}">+${count}</button></div>`
  }
  return `<div class="node frame page" data-id="${esc(page.id)}" style="${changeStyle(page.changeType)}">${tab('hex', label, 'var(--t-page)', name, `data-id="${esc(page.id)}" data-anchor="${esc(page.id)}"`)}
    <button class="toggle" data-toggle="${esc(name)}" style="right:10px;top:7px" aria-label="Collapse ${esc(name)}">−</button>
    <div class="stack">${page.children.map(elementMarkup).join('')}</div></div>`
}

/* ---------- content-state variables: outline cards ---------- */

const leafCount = (fields: string[]): number => fields.reduce((n, id) => {
  const field = view.visible.nodes.get(id) as FieldNode
  return n + (field.children.length ? leafCount(field.children) : 1)
}, 0)

const TYPE_GLYPH: Record<FieldNode['valueType'], string> = { object: '{ }', array: '[ ]', string: 'abc', number: '#', boolean: 't/f', unknown: '?' }
const typeGlyph = (type: FieldNode['valueType'] = 'unknown') => `<span class="ty ${type}" title="${type === 'unknown' ? 'type unknown: inferred from a reference' : type}">${TYPE_GLYPH[type]}</span>`

/** One outline row per field, indented with tree guides; a group row has a caret. */
function outlineRows(s: StateNode): string {
  const rows: string[] = []
  const walk = (ids: string[], depth: number, open: boolean[]) => ids.forEach((id, index) => {
    const field = view.visible.nodes.get(id) as FieldNode
    const last = index === ids.length - 1
    const group = field.children.length > 0
    const closed = view.collapsedFields.has(id)
    const guides = open.map((more, d) => more ? `<span class="guide" style="left:${17 + d * 16}px"></span>` : '').join('') +
      `<span class="guide elbow${last ? ' last' : ''}" style="left:${17 + depth * 16}px"></span>`
    const name = field.name === '[]' ? '[ ] item' : field.name
    const tail = field.value !== undefined ? `<span class="val">= ${esc(field.value)}</span>`
      : group && closed ? `<span class="origin">${leafCount(field.children)} fields</span>` : ''
    rows.push(`<button class="ol-row${field.derived ? ' derived' : ''}${field.declared ? '' : ' inferred'}" data-id="${esc(id)}" style="padding-left:${25 + depth * 16}px;${changeStyle(field.changeType)}" title="${esc(fieldPath(s.name, field.path))}">${guides}<span class="caret"${group ? ` data-toggle-field="${esc(id)}" aria-label="${closed ? 'Expand' : 'Collapse'} ${esc(name)}"` : ''}>${group ? (closed ? '▸' : '▾') : ''}</span>${typeGlyph(field.valueType)}<span class="nm">${esc(name)}</span><span class="sp"></span>${tail}</button>`)
    if (group && !closed) walk(field.children, depth + 1, [...open, !last])
  })
  walk(s.fields, 0, [])
  return rows.join('')
}

function stateMarkup(s: StateNode): string {
  const count = leafCount(s.fields)
  if (!s.fields.length || view.collapsedState.has(s.id)) {
    return `<div class="node state-node"><button class="state-box" data-id="${esc(s.id)}" style="--t:var(--t-state);${changeStyle(s.changeType)}">${CYLINDER}<span class="sn">${esc(s.name)}</span><span class="si">${typeGlyph(s.valueType)}</span></button>
      ${s.fields.length ? `<button class="toggle" data-toggle-state="${esc(s.id)}" style="right:2px;top:-14px" aria-label="Expand ${count} fields in ${esc(s.name)}">+${count}</button>` : ''}</div>`
  }
  return `<div class="node frame state-card" data-id="${esc(s.id)}" style="--t:var(--t-state);${changeStyle(s.changeType)}">
    <button class="frame-tab cyl state-tab" style="--t:var(--t-state)" data-id="${esc(s.id)}" data-anchor="${esc(s.id)}">${CYLINDER}<span><span class="frame-name">${esc(s.name)}</span>${typeGlyph(s.valueType)}</span></button>
    <button class="toggle" data-toggle-state="${esc(s.id)}" style="right:8px;top:6px" aria-label="Collapse ${esc(s.name)}">−</button>
    <div class="ol-rows">${outlineRows(s)}</div></div>`
}

/** The drawn node for a field: the variable when collapsed, else the outermost collapsed group row above it. */
function shownField(field: FieldNode): string {
  if (view.collapsedState.has(field.state)) return field.state
  let shown = field.id
  for (let parent = field.parent; parent; parent = (view.model.nodes.get(parent) as FieldNode).parent) if (view.collapsedFields.has(parent)) shown = parent
  return shown
}

function renderStateButton() {
  const withFields = view.visible.state.filter((s) => s.fields.length)
  stateButton.hidden = withFields.length === 0
  const collapsed = withFields.some((s) => view.collapsedState.has(s.id))
  stateButton.textContent = collapsed ? 'Expand state' : 'Collapse state'
  stateButton.classList.toggle('active', collapsed)
}

stateButton.addEventListener('click', () => {
  const withFields = view.visible.state.filter((s) => s.fields.length).map((s) => s.id)
  view.collapsedState = withFields.some((id) => view.collapsedState.has(id)) ? new Set() : new Set(withFields)
  render()
  fit()
})

/** impl-dataflow "Collapse containers" control: active while pages are collapsed, label names the next action. */
function renderPagesButton() {
  const collapsed = view.collapsed.size > 0
  pagesButton.textContent = collapsed ? 'Expand pages' : 'Collapse pages'
  pagesButton.classList.toggle('active', collapsed)
  pagesButton.setAttribute('aria-pressed', String(collapsed))
}

function render() {
  view.visible = connectedFields(visibleModel(view.model, view.showUnchanged))
  renderLayers()
  renderPagesButton()
  renderStateButton()
  const model = view.visible
  const backends = model.backends.filter((backend) => backend.methods.length > 0)
  const pages = view.layers.nav ? model.pages : model.pages.filter((page) => view.layers.dataflow
    ? model.edges.some((edge) => (edge.kind === 'dataflow' || edge.kind === 'methodCall') &&
      (pageOf(model, edge.from) === page.name || pageOf(model, edge.to) === page.name))
    : page.changeType !== undefined && page.changeType !== 'unchanged')
  const columns: string[][] = []
  for (const page of pages) (columns[model.columns.get(page.name)!] ??= []).push(page.name)
  graph.innerHTML = `<svg class="graph-svg" aria-hidden="true"></svg>
    ${view.layers.dataflow && model.state.length ? `<div class="band"><div class="node frame">${tab('cyl', 'CONTENT STATE', 'var(--t-state)', model.id)}<div class="row state-row">${model.state.map(stateMarkup).join('')}</div></div></div>` : ''}
    ${pages.length ? `<div class="band page-band">${columns.filter(Boolean).map((pages) => `<div class="col">${pages.map(pageMarkup).join('')}</div>`).join('')}</div>` : ''}
    ${view.layers.dataflow && backends.length ? `<div class="band">${backends.map((backend) => `<div class="node frame backend" style="${changeStyle(backend.changeType)}">${tab('ext', 'BACKEND API', 'var(--t-ext)', backend.name, `data-id="${esc(backend.id)}"`)}<div class="row">${backend.methods.map(methodMarkup).join('')}</div></div>`).join('')}</div>` : ''}`
  // Drawn edges are rebuilt, so an edge selection no longer points at the same edge.
  if (view.selectedEdge !== null) {
    view.selectedEdge = null
    renderInspector()
  }
  drawEdges(placeEdges(drawableEdges(model, view.collapsed, view.collapsedState, view.collapsedFields)))
}

/* ---------- edge geometry ---------- */

function rectOf(element: Element): Rect {
  const g = graph.getBoundingClientRect()
  const r = element.getBoundingClientRect()
  return { x: (r.left - g.left) / view.scale, y: (r.top - g.top) / view.scale, w: r.width / view.scale, h: r.height / view.scale }
}

const nodeElement = (id: string, anchor: boolean) => graph.querySelector(anchor ? `[data-anchor="${CSS.escape(id)}"]` : `[data-id="${CSS.escape(id)}"]`)
const centerX = (r: Rect) => r.x + r.w / 2
const isField = (id: string) => view.model.nodes.get(id)?.type === 'field'

/** Measure endpoints, pick element sides that face the other end, and spread endpoints sharing a side. */
function placeEdges(edges: DrawEdge[]): Placed[] {
  const placed: Placed[] = []
  const ends = new Map<string, { item: Placed; end: 'from' | 'to'; along: number }[]>()
  for (const edge of edges) {
    const fromEl = nodeElement(edge.from, false)
    const toEl = nodeElement(edge.to, edge.toAnchor)
    if (!fromEl || !toEl) continue
    const item: Placed = { edge: { ...edge }, fromEl, toEl, fromRect: rectOf(fromEl), toRect: rectOf(toEl), fromT: 0.5, toT: 0.5 }
    const e = item.edge
    if (e.kind !== 'nav') {
      if (e.fromSide === 'r' && centerX(item.toRect) < item.fromRect.x) e.fromSide = 'l'
      if (e.toSide === 'r' && centerX(item.fromRect) < item.toRect.x) e.toSide = 'l'
    }
    placed.push(item)
    for (const [end, side, own, other] of [['from', e.fromSide, item.fromRect, item.toRect], ['to', e.toSide, item.toRect, item.fromRect]] as const) {
      const key = `${end === 'from' ? e.from : e.to}|${side}|${own.x},${own.y}`
      const list = ends.get(key) ?? []
      // An inner-field row's edge runs down a comb lane beside its card: rows higher up take lanes further out.
      const otherSide = end === 'from' ? e.toSide : e.fromSide
      const otherField = isField(end === 'from' ? e.to : e.from) && (otherSide === 'l' || otherSide === 'r')
      const along = side === 'l' || side === 'r' ? other.y + other.h / 2
        : otherField ? (otherSide === 'l' ? other.x + (other.y + other.h / 2) / 1000 : other.x + other.w - (other.y + other.h / 2) / 1000)
        : other.x + other.w / 2
      list.push({ item, end, along })
      ends.set(key, list)
    }
  }
  for (const list of ends.values()) {
    list.sort((a, b) => a.along - b.along)
    list.forEach((entry, i) => { entry.item[entry.end === 'from' ? 'fromT' : 'toT'] = (i + 1) / (list.length + 1) })
  }
  // An inner-field row has a single port, level with the row's middle on the card edge; its edges fan out from there in lanes.
  for (const item of placed) {
    if (isField(item.edge.from)) item.fromT = 0.5
    if (isField(item.edge.to)) item.toT = 0.5
  }
  return placed
}

function port(r: Rect, side: Side, t: number): Port {
  if (side === 'l') return { x: r.x, y: r.y + r.h * t, nx: -1, ny: 0 }
  if (side === 'r') return { x: r.x + r.w, y: r.y + r.h * t, nx: 1, ny: 0 }
  if (side === 't') return { x: r.x + r.w * t, y: r.y, nx: 0, ny: -1 }
  return { x: r.x + r.w * t, y: r.y + r.h, nx: 0, ny: 1 }
}

/** Node panels and frames; an edge may cross only the frames containing its endpoints. */
const OBSTACLES = '.frame, .sub-frame, .page-node, .pill, .state-box, .frame-tab, .sub-label'

/** Bezier when it is clear of other nodes, otherwise a routed path with rounded corners. */
function edgePath(router: Router, a: Port, b: Port, exempt: ReadonlySet<number>): string | Point[] {
  const [c0, c1] = bezierControls(a, b)
  const curve = `M${a.x},${a.y} C${c0.x},${c0.y} ${c1.x},${c1.y} ${b.x},${b.y}`
  const samples = Array.from({ length: 41 }, (_, i) => bezierPoint(a, c0, c1, b, i / 40))
  if (router.clear(samples, exempt)) return curve
  return router.route(a, b, exempt) ?? curve
}

const MARKERS = `<defs>${CHANGE_TYPES.map((changeType) => `
  <marker id="arrow-${changeType}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 1 L7 4 L0 7 z" fill="${changeColor(changeType)}"/></marker>
  <marker id="hollow-${changeType}" viewBox="-1 -1 10 10" refX="7" refY="4" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 1 L7 4 L0 7 z" fill="var(--surface)" stroke="${changeColor(changeType)}" stroke-width="1.1" stroke-linejoin="round"/></marker>
  <marker id="dot-${changeType}" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse"><circle cx="4" cy="4" r="3" fill="${changeColor(changeType)}" stroke="var(--surface)" stroke-width="1.2"/></marker>
  <marker id="rail-arrow-${changeType}" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="16" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0 L7 4 L0 8 z" fill="${changeColor(changeType)}"/></marker>`).join('')}</defs>`

function drawEdges(placed: Placed[]) {
  const svg = graph.querySelector('.graph-svg')!
  const svgNode = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    return node
  }
  svg.innerHTML = MARKERS
  view.drawn = []
  view.hover = null
  const obstacleEls = [...graph.querySelectorAll(OBSTACLES)]
  const index = new Map(obstacleEls.map((node, i) => [node, i]))
  // Comb ports: an edge from or to an inner-field row runs level with the row between its port and a lane of its own,
  // and is routed only beyond the lane. It may not cut back through its own card, so that card is not exempt.
  const combEnd = new Map(placed.flatMap(({ edge }, n): [number, 0 | 1][] => (isField(edge.from) ? [[n, 0]] : isField(edge.to) ? [[n, 1]] : [])))
  const combed = new Set(combEnd.keys())
  const exemptions = placed.map(({ fromEl, toEl }, n) => {
    const exempt = new Set<number>()
    for (const endpoint of [fromEl, toEl]) {
      let frame = endpoint.closest('.frame, .sub-frame')
      while (frame) {
        const i = index.get(frame)
        if (i !== undefined) exempt.add(i)
        frame = frame.parentElement?.closest('.frame, .sub-frame') ?? null
      }
    }
    if (combed.has(n)) {
      const card = index.get((combEnd.get(n) === 0 ? fromEl : toEl).closest('.state-card')!)
      if (card !== undefined) exempt.delete(card)
    }
    return exempt
  })
  const ends = placed.map(({ edge, fromRect, toRect, fromT, toT }) => [port(fromRect, edge.fromSide, fromT), port(toRect, edge.toSide, toT)] as const)
  const combList = [...combed]
  // The row's port, and the other end it heads toward; the lane runs on the side of the row where the other end is.
  const rowEnd = (n: number) => ends[n][combEnd.get(n)!]
  const farEnd = (n: number) => ends[n][1 - combEnd.get(n)!]
  const combX = combLanes(combList.map((n) => {
    const port = rowEnd(n)
    return { card: (combEnd.get(n) === 0 ? placed[n].fromEl : placed[n].toEl).closest('.state-card')?.getAttribute('data-id') ?? '', x: port.x, y: port.y, nx: port.nx, dir: farEnd(n).y >= port.y ? 1 : -1 }
  }))
  // A turn port faces the far end, so routing from it (outgoing) or into it (incoming) runs along the lane.
  const turns = new Map(combList.map((n, i): [number, Port] => [n, { x: combX[i], y: rowEnd(n).y, nx: 0, ny: farEnd(n).y >= rowEnd(n).y ? 1 : -1 }]))
  const router = new Router(obstacleEls.map(rectOf), [...ends.flatMap(([a, b]) => [stub(a), stub(b)]), ...[...turns.values()].flatMap((turn) => [turn, stub(turn)])])
  const shapes = placed.map((_, n) => {
    const turn = turns.get(n)
    const [a, b] = ends[n]
    if (!turn) return edgePath(router, a, b, exemptions[n])
    if (combEnd.get(n) === 0) {
      const rest = router.route(turn, b, exemptions[n])
      if (rest) return [{ x: a.x, y: a.y }, ...rest]
      // No clear route: keep the level stub to the lane, then curve from the lane to the far end.
      const [c0, c1] = bezierControls(turn, b)
      return `M${a.x},${a.y} L${turn.x},${turn.y} C${c0.x},${c0.y} ${c1.x},${c1.y} ${b.x},${b.y}`
    }
    // The arrowhead stops just outside the row's port dot.
    const tip = { x: b.x + b.nx * 8, y: b.y }
    const rest = router.route(a, turn, exemptions[n])
    if (rest) return [...rest, tip]
    const [c0, c1] = bezierControls(a, turn)
    return `M${a.x},${a.y} C${c0.x},${c0.y} ${c1.x},${c1.y} ${turn.x},${turn.y} L${tip.x},${tip.y}`
  })
  // Routed edges that share a grid line get their own lanes (comb edges already have theirs).
  const routed = shapes.flatMap((shape, n) => (typeof shape === 'string' || combed.has(n) ? [] : [n]))
  const lanes = separate(routed.map((n) => (shapes[n] as Point[]).map((point) => ({ ...point }))))
  routed.forEach((n, i) => { if (router.clear(lanes[i], exemptions[n])) shapes[n] = lanes[i] })
  for (const [n, { edge }] of placed.entries()) {
    const shape = shapes[n]
    const d = typeof shape === 'string' ? shape : roundedPath(shape)
    const changeType = edge.members[0].changeType ?? 'unchanged'
    const group = svgNode('g', { class: 'edge-group', 'data-edge': String(view.drawn.length), style: changeStyle(changeType) })
    if (edge.kind === 'nav') {
      group.append(svgNode('path', { d, class: 'edge rail' }), svgNode('path', { d, class: 'edge rail-core', 'marker-end': `url(#rail-arrow-${changeType})`, ...(edge.back ? { 'marker-start': `url(#rail-arrow-${changeType})` } : {}) }))
    } else {
      group.append(svgNode('path', { d, class: `edge ${edge.kind}`, 'marker-end': `url(#arrow-${changeType})`, 'marker-start': edge.back ? `url(#hollow-${changeType})` : `url(#dot-${changeType})` }))
    }
    // A wide transparent stroke on top makes the edge easy to click.
    group.append(svgNode('path', { d, class: 'edge-hit' }))
    // An inner-field row's port: a dot on the card edge, level with the row.
    if (combed.has(n)) {
      const port = ends[n][combEnd.get(n)!]
      group.append(svgNode('circle', { cx: String(port.x), cy: String(port.y), r: '6', class: 'comb-port' }))
    }
    svg.append(group)
    // No labels on the canvas: the inspector shows each edge's data.
    view.drawn.push({ edge, group })
  }
  applyFilters()
}

/* ---------- selection + filters ---------- */

function related(id: string) {
  const model = view.model
  const ids = new Set([id])
  const node = model.nodes.get(id)
  if (node?.type === 'page') model.elements.filter((e) => e.page === node.name).forEach((e) => ids.add(e.id))
  if (node?.type === 'element' && isElementGroup(node.kind)) node.children.forEach((c) => ids.add(c))
  model.backends.find((b) => b.id === id)?.methods.forEach((m) => ids.add(m))
  // A variable includes its fields; a field includes the fields inside it.
  if (node?.type === 'state') model.fields.filter((f) => f.state === id).forEach((f) => ids.add(f.id))
  if (node?.type === 'field') model.fields.filter((f) => f.state === node.state && f.path.length > node.path.length && node.path.every((seg, i) => f.path[i] === seg)).forEach((f) => ids.add(f.id))
  // A trigger's compute path includes the fields passed to the methods it calls.
  for (const e of model.edges) {
    if (e.kind !== 'methodCall' || !ids.has(e.from)) continue
    for (const arg of model.edges) if (arg.kind === 'dataflow' && arg.to === e.to && pageOf(model, arg.from) === pageOf(model, e.from)) ids.add(arg.from)
  }
  const set = new Set(ids)
  for (const e of model.edges) {
    if (ids.has(e.from)) set.add(e.to)
    if (ids.has(e.to)) set.add(e.from)
  }
  return { ids, set }
}

function applyFilters() {
  // Hover tracing: with nothing selected, the node or edge under the pointer is traced the same way a selection is.
  const hover = view.selected === null && view.selectedEdge === null ? view.hover : null
  const selected = hover && 'node' in hover ? hover.node : view.selected
  const edgeIndex = hover && 'edge' in hover ? hover.edge : view.selectedEdge
  const page = selected ? pageOf(view.model, selected) : undefined
  const selectedNode = selected ? view.model.nodes.get(selected) : undefined
  const focus = page !== undefined && view.collapsed.has(page) ? `p:${page}`
    : selectedNode?.type === 'field' ? shownField(selectedNode) : selected
  // A selected edge highlights itself and both ends (and every member's ends when merged).
  const picked = edgeIndex === null ? undefined : view.drawn[edgeIndex]?.edge
  const rel = focus ? related(focus) : picked ? { ids: new Set<string>(), set: new Set([picked.from, picked.to, ...picked.members.flatMap((m) => [m.from, m.to])]) } : null
  graph.classList.toggle('tracing', !!hover)
  for (const [n, { edge, group }] of view.drawn.entries()) {
    const touches = picked ? n === edgeIndex : !!rel && edge.members.some((m) => rel.ids.has(m.from) || rel.ids.has(m.to))
    group.classList.toggle('selected', n === view.selectedEdge)
    group.classList.toggle('traced', !!hover && touches)
    const hidden = !view.layers[filterLayer(edge.kind)]
    group.classList.toggle('hidden', hidden)
    group.classList.toggle('dimmed', !!rel && !touches)
    // Keep the drawn ends lit too: a collapsed page or field group standing in for the real endpoint.
    if (rel && touches) rel.set.add(edge.from).add(edge.to)
  }
  graph.querySelectorAll<HTMLElement>('[data-id]').forEach((n) => {
    const id = n.dataset.id!
    n.classList.toggle('selected', !hover && id === focus)
    n.classList.toggle('traced', !!hover && id === focus)
    if (n.classList.contains('frame') || n.classList.contains('sub-frame') || n.classList.contains('frame-tab')) return
    n.classList.toggle('dimmed', !!rel && !rel.set.has(id))
  })
}

function select(id: string | null) {
  view.selected = id
  view.selectedEdge = null
  applyFilters()
  renderInspector()
  if (id !== null) setInspectorCollapsed(false)
}

function selectEdge(index: number) {
  view.selectedEdge = index
  view.selected = null
  applyFilters()
  renderInspector()
  setInspectorCollapsed(false)
}

/* ---------- inspector ---------- */

const inspectorEl = $<HTMLElement>('[data-inspector]')
const workspace = $<HTMLElement>('[data-workspace]')

function setInspectorCollapsed(collapsed: boolean) {
  workspace.classList.toggle('inspector-collapsed', collapsed)
  $<HTMLElement>('.inspector-rail').hidden = !collapsed
}

function renderInspector() {
  const model = view.model
  const edge = view.selectedEdge === null ? undefined : view.drawn[view.selectedEdge]?.edge
  const backend = model.backends.find((b) => b.id === view.selected)
  const node = view.selected ? model.nodes.get(view.selected) : undefined
  inspectorEl.innerHTML = edge ? renderEdge(model, edge) : backend ? renderBackend(backend) : node ? renderNode(model, node) : renderOverview(model, view.description)
  inspectorEl.scrollTop = 0
}

inspectorEl.addEventListener('click', (event) => {
  const target = event.target as Element
  if (target.closest('[data-close]')) return select(null)
  const jump = target.closest<HTMLElement>('[data-jump-node]')
  if (!jump) return
  const id = jump.dataset.jumpNode!
  const page = pageOf(view.model, id)
  const jumped = view.model.nodes.get(id)
  if (page !== undefined && view.collapsed.has(page)) {
    view.collapsed.delete(page)
    render()
  } else if (jumped?.type === 'field' && shownField(jumped) !== id) {
    view.collapsedState.delete(jumped.state)
    for (let parent = jumped.parent; parent; parent = (view.model.nodes.get(parent) as FieldNode).parent) view.collapsedFields.delete(parent)
    render()
  }
  view.selected = null
  select(id)
})

for (const toggle of app.querySelectorAll<HTMLElement>('[data-toggle-inspector]')) {
  toggle.addEventListener('click', () => {
    setInspectorCollapsed(!workspace.classList.contains('inspector-collapsed'))
  })
}

{
  const resizer = $<HTMLElement>('[data-inspector-resizer]')
  let start: { x: number; width: number } | null = null
  resizer.addEventListener('pointerdown', (event) => {
    if ((event.target as Element).closest('[data-toggle-inspector]')) return
    start = { x: event.clientX, width: inspectorEl.getBoundingClientRect().width }
    resizer.setPointerCapture(event.pointerId)
    workspace.classList.add('resizing-inspector')
  })
  resizer.addEventListener('pointermove', (event) => {
    if (!start) return
    const width = Math.min(Math.max(260, start.width - (event.clientX - start.x)), workspace.clientWidth - 320)
    workspace.style.setProperty('--inspector-width', `${width}px`)
  })
  const end = () => {
    start = null
    workspace.classList.remove('resizing-inspector')
  }
  resizer.addEventListener('pointerup', end)
  resizer.addEventListener('pointercancel', end)
}

/* ---------- toolbar + legend ---------- */

function glyph(kind: FilterLayer, width = 30): string {
  const c = 'var(--edge)'
  const w = width
  const y = 6
  const tri = `<path d="M${w - 6} ${y - 3.5} L${w} ${y} L${w - 6} ${y + 3.5} z" fill="${c}"/>`
  const body = {
    dataflow: `<circle cx="3" cy="${y}" r="2.6" fill="${c}"/><line x1="3" y1="${y}" x2="${w - 2}" y2="${y}" stroke="${c}" stroke-width="1.6"/>${tri}`,
    nav: `<line x1="3" y1="${y}" x2="${w - 7}" y2="${y}" stroke="${c}" stroke-width="6.5" stroke-linecap="round"/><line x1="3" y1="${y}" x2="${w - 7}" y2="${y}" stroke="var(--surface)" stroke-width="2.6" stroke-linecap="round"/><path d="M${w - 9} ${y - 6} L${w} ${y} L${w - 9} ${y + 6} z" fill="${c}"/>`,
  }[kind]
  return `<svg class="glyph" width="${w + 2}" height="12" viewBox="-1 0 ${w + 2} 12" aria-hidden="true">${body}</svg>`
}

function renderLayers() {
  const edges = drawableRelationships(view.visible)
  layersEl.innerHTML = LAYERS.map(([layer, label]) =>
    `<button class="layer-chip" data-layer="${layer}" aria-pressed="${view.layers[layer]}">${glyph(layer)}${label}<span class="ct">${edges.filter((e) => filterLayer(e.kind) === layer).length}</span></button>`).join('')
}

function renderUnchangedButton() {
  unchangedButton.textContent = `Unchanged: ${view.showUnchanged ? 'shown' : 'hidden'}`
  unchangedButton.classList.toggle('active', !view.showUnchanged)
  unchangedButton.setAttribute('aria-pressed', String(!view.showUnchanged))
}

$('[data-legend]').innerHTML =
  CHANGE_TYPES.map((changeType) => `<span><i class="change-swatch" style="background:${changeColor(changeType)}"></i>${changeType}</span>`).join('')

pagesButton.addEventListener('click', () => {
  view.collapsed = view.collapsed.size > 0 ? new Set() : new Set(view.model.pages.map((p) => p.name))
  render()
  fit()
})

unchangedButton.addEventListener('click', () => {
  view.showUnchanged = !view.showUnchanged
  view.selected = null
  view.selectedEdge = null
  renderUnchangedButton()
  render()
  fit()
  renderInspector()
})

layersEl.addEventListener('click', (event) => {
  const chip = (event.target as Element).closest<HTMLElement>('[data-layer]')
  if (!chip) return
  const layer = chip.dataset.layer as FilterLayer
  view.layers[layer] = !view.layers[layer]
  view.selected = null
  view.selectedEdge = null
  render()
  fit()
  renderInspector()
})

/* ---------- spec loading ---------- */

function showStatus(message: string | null) {
  statusEl.hidden = message === null
  statusEl.textContent = message ?? ''
}

function parseJsonSpec(contents: string): Spec {
  const spec = JSON.parse(contents) as Spec
  if (!spec || typeof spec.id !== 'string' || !spec.pages || !spec.backends || !spec.contentState) {
    throw new Error('expected a ui-spec JSON document with id, contentState, backends and pages')
  }
  return spec
}

async function readDoc(contents: string, fileName: string): Promise<Doc> {
  if (fileName.endsWith('.diff') || fileName.endsWith('.patch')) {
    return { text: { kind: 'patch', source: contents, fileName } }
  } else if (fileName.endsWith('.ui.dsl')) {
    const response = await fetch('/__ui-spec/parse', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: contents })
    if (response.status === 400) {
      throw new Error(await response.text())
    } else if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) {
      throw new Error('DSL conversion requires the UI-spec viewer server')
    } else {
      return { graph: { spec: parseJsonSpec(await response.text()), fileName }, text: { kind: 'dsl', source: contents, fileName } }
    }
  } else {
    return { graph: { spec: parseJsonSpec(contents), fileName } }
  }
}

function fetchReference(path: string) {
  return fetch(`/__ui-spec/reference?path=${encodeURIComponent(path)}`, { cache: 'no-store' })
}

async function readManifestTabs(references: ManifestFile[]): Promise<OpenTab[]> {
  const files = new Map<ManifestTab, { fileName: string; contents: string; source?: string }>()
  await Promise.all(references.map(async (reference) => {
    const response = await fetchReference(reference.path)
    if (response.status === 404) {
      return
    } else if (!response.ok) {
      throw new Error(`${reference.path}: ${await response.text()}`)
    } else {
      files.set(reference.key, await response.json() as { fileName: string; contents: string; source?: string })
    }
  }))
  if (files.size === 0) throw new Error('UI design manifest has no available UI files')
  return VIEW_TABS.map((tab): OpenTab => {
    const graph = files.get(tab.graph)
    const text = files.get(tab.text)
    const textSource = tab.text === 'diffUiDsl' ? text?.contents : text?.source
    return {
      key: tab.key,
      label: tab.label,
      doc: {
        graph: graph && { spec: parseJsonSpec(graph.contents), fileName: graph.fileName },
        text: text && textSource !== undefined ? { kind: tab.text === 'diffUiDsl' ? 'patch' : 'dsl', source: textSource, fileName: text.fileName } : undefined,
      },
    }
  }).filter((tab) => tab.doc.graph !== undefined || tab.doc.text !== undefined)
}

interface OpenFile {
  fileName: string
  filePath?: string
  read: () => Promise<string>
  references: string[]
}

let openedFile: OpenFile | undefined
let displayedFile: OpenFile | undefined
let stopWatchingFile: (() => void) | undefined
let loadRequest = 0
let defaultRequest = 0

const isManifest = (fileName: string) => fileName.endsWith('ui-design-manifest.json')
const fileError = (fileName: string, error: unknown) => showStatus(`${fileName}: ${error instanceof Error ? error.message : String(error)}`)

async function loadFile(file: OpenFile, contents?: string) {
  const request = ++loadRequest
  const current = () => file === openedFile && request === loadRequest
  try {
    const source = contents ?? await file.read()
    if (!current()) return
    const refresh = displayedFile === file
    if (isManifest(file.fileName)) {
      const references = manifestFiles(JSON.parse(source))
      file.references = references.map((reference) => reference.path)
      const tabs = await readManifestTabs(references)
      if (current()) {
        const activeTab = refresh && tabs.some((tab) => tab.key === view.activeTab)
          ? view.activeTab! : (tabs.find((tab) => tab.key === 'diff') ?? tabs[0]).key
        view.tabs = tabs
        view.manifestName = file.fileName
        selectTab(activeTab, refresh && activeTab === view.activeTab)
      }
    } else {
      const doc = await readDoc(source, file.fileName)
      if (current()) {
        view.tabs = []
        view.activeTab = null
        view.manifestName = null
        renderTabs()
        showDoc(doc, refresh)
      }
    }
    if (current()) {
      displayedFile = file
      showStatus(null)
    }
  } catch (error) {
    if (current()) fileError(file.fileName, error)
  }
}

async function openLocalFile(file: File, handle?: FileHandle) {
  stopWatchingFile?.()
  stopWatchingFile = undefined
  const snapshot = file.text()
  const opened: OpenFile = {
    fileName: file.name,
    read: handle === undefined ? () => snapshot : async () => (await handle.getFile()).text(),
    references: [],
  }
  openedFile = opened
  try {
    const contents = await snapshot
    if (openedFile === opened) {
      if (handle !== undefined) {
        stopWatchingFile = watchOpenedFile(handle, contents, async (_file, updated) => {
          if (openedFile === opened) await loadFile(opened, updated)
        }, (error) => {
          if (openedFile === opened) fileError(file.name, error)
        })
      }
      await loadFile(opened, contents)
    }
  } catch (error) {
    if (openedFile === opened) fileError(file.name, error)
  }
}

async function openDefaultFile() {
  const previous = openedFile
  const request = ++defaultRequest
  const current = () => openedFile === previous && request === defaultRequest
  try {
    const endpoints = previous === undefined ? ['/__ui-spec/default-manifest', '/__ui-spec/default'] : ['/__ui-spec/default-manifest']
    for (const endpoint of endpoints) {
      const response = await fetch(endpoint, { cache: 'no-store' })
      if (response.ok && response.status !== 204 && response.headers.get('Content-Type')?.includes('application/json')) {
        const { fileName, filePath, contents } = await response.json() as { fileName: string; filePath: string; contents: string }
        if (current()) {
          const file: OpenFile = {
            fileName,
            filePath,
            read: async () => {
              const reference = await fetchReference(filePath)
              if (!reference.ok) throw new Error(await reference.text())
              return (await reference.json() as { contents: string }).contents
            },
            references: [],
          }
          openedFile = file
          await loadFile(file, contents)
        }
        break
      }
    }
  } catch (error) {
    if (current()) fileError('Could not open default UI design', error)
  }
}

import.meta.hot?.on('ui-spec:file-change', ({ paths }: { paths: string[] }) => {
  const file = openedFile
  if (file === undefined || (file.filePath !== undefined && !isManifest(file.fileName) && paths.some(isManifest))) {
    void openDefaultFile()
  } else if (paths.some((path) => path === file.filePath || file.references.includes(path))) {
    void loadFile(file)
  }
})

$<HTMLElement>('[data-spec-tabs]').addEventListener('click', (event) => {
  const tab = (event.target as Element).closest<HTMLElement>('[data-spec-tab]')
  if (tab) selectTab(tab.dataset.specTab as ViewTab)
})

$<HTMLElement>('[data-mode-switch]').addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-mode]')
  if (button && !button.disabled) {
    view.mode = button.dataset.mode as ViewMode
    showDoc(view.doc)
  }
})

const fileInput = $<HTMLInputElement>('[data-open]')
$<HTMLButtonElement>('[data-pick-file]').addEventListener('click', async () => {
  if (supportsFileHandles()) {
    try {
      const picked = await pickFile({ types: [{ description: 'UI design files', accept: { 'application/json': ['.json'], 'text/plain': ['.dsl', '.diff', '.patch'] } }] })
      if (picked !== undefined) await openLocalFile(picked.file, picked.handle)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'SecurityError') fileInput.click()
      else fileError('Could not open file', error)
    }
  } else {
    fileInput.click()
  }
})
fileInput.addEventListener('change', () => {
  if (fileInput.files?.[0]) void openLocalFile(fileInput.files[0])
  fileInput.value = ''
})
const dropOverlay = $<HTMLDivElement>('[data-drop]')
canvas.addEventListener('dragover', (event) => { event.preventDefault(); dropOverlay.hidden = false })
canvas.addEventListener('dragleave', (event) => { if (!canvas.contains(event.relatedTarget as Node | null)) dropOverlay.hidden = true })
canvas.addEventListener('drop', async (event) => {
  event.preventDefault()
  dropOverlay.hidden = true
  try {
    const dropped = await droppedFile(event)
    if (dropped !== undefined) await openLocalFile(dropped.file, dropped.handle)
  } catch (error) {
    fileError('Could not open dropped file', error)
  }
})

/* ---------- pan / zoom / clicks ---------- */

function setTransform() {
  graph.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`
}

function fit() {
  view.scale = 1
  setTransform()
  const gw = graph.offsetWidth
  const gh = graph.offsetHeight
  const cw = canvas.clientWidth
  const ch = canvas.clientHeight - 40
  view.scale = Math.min(cw / gw, ch / gh, 1.1)
  view.tx = (cw - gw * view.scale) / 2
  view.ty = Math.max(0, (ch - gh * view.scale) / 2)
  setTransform()
}

let drag: { pointerId: number; x: number; y: number; tx: number; ty: number } | null = null

graph.addEventListener('click', (event) => {
  const target = event.target as Element
  const fieldToggle = target.closest<HTMLElement>('[data-toggle-field]')
  if (fieldToggle) {
    const id = fieldToggle.dataset.toggleField!
    if (view.collapsedFields.has(id)) view.collapsedFields.delete(id)
    else view.collapsedFields.add(id)
    return render()
  }
  const stateToggle = target.closest<HTMLElement>('[data-toggle-state]')
  if (stateToggle) {
    const id = stateToggle.dataset.toggleState!
    if (view.collapsedState.has(id)) view.collapsedState.delete(id)
    else view.collapsedState.add(id)
    return render()
  }
  const toggle = target.closest<HTMLElement>('[data-toggle]')
  if (toggle) {
    const page = toggle.dataset.toggle!
    if (view.collapsed.has(page)) view.collapsed.delete(page)
    else view.collapsed.add(page)
    return render()
  }
  const edgeGroup = target.closest<SVGGElement>('.edge-group')
  if (edgeGroup) return selectEdge(Number(edgeGroup.dataset.edge))
  const node = target.closest<HTMLElement>('[data-id]')
  if (node) return select(node.dataset.id!)
  select(null)
})

/** Hover tracing targets: rows, pills, nodes and edges, not the large page and card frames. */
const HOVER_TARGETS = '.edge-group, .ol-row, .pill, .page-node, .state-box, .state-tab, .frame-tab'

function setHover(hover: typeof view.hover) {
  const key = (h: typeof view.hover) => (h ? ('node' in h ? `n:${h.node}` : `e:${h.edge}`) : '')
  if (key(hover) === key(view.hover)) return
  view.hover = hover
  if (view.selected === null && view.selectedEdge === null) applyFilters()
}

graph.addEventListener('pointerover', (event) => {
  if (drag) return
  const target = (event.target as Element).closest<HTMLElement | SVGGElement>(HOVER_TARGETS)
  if (!target) return setHover(null)
  if (target.classList.contains('edge-group')) return setHover({ edge: Number(target.dataset.edge) })
  const id = target.closest<HTMLElement>('[data-id]')?.dataset.id
  setHover(id ? { node: id } : null)
})
graph.addEventListener('pointerleave', () => setHover(null))

canvas.addEventListener('pointerdown', (event) => {
  if (event.button === 2 && dslDiff.hidden) {
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty }
    canvas.setPointerCapture(event.pointerId)
    canvas.classList.add('right-dragging')
    event.preventDefault()
  }
})
canvas.addEventListener('pointermove', (event) => {
  if (drag?.pointerId === event.pointerId) {
    view.tx = drag.tx + event.clientX - drag.x
    view.ty = drag.ty + event.clientY - drag.y
    setTransform()
  }
})
canvas.addEventListener('pointerup', (event) => {
  if (drag?.pointerId === event.pointerId) {
    canvas.releasePointerCapture(event.pointerId)
    canvas.classList.remove('right-dragging')
    drag = null
  }
})
canvas.addEventListener('pointercancel', (event) => {
  if (drag?.pointerId === event.pointerId) {
    canvas.classList.remove('right-dragging')
    drag = null
  }
})
canvas.addEventListener('contextmenu', (event) => { if (dslDiff.hidden) event.preventDefault() })
canvas.addEventListener('wheel', (event) => {
  if (!dslDiff.hidden) return
  event.preventDefault()
  const r = canvas.getBoundingClientRect()
  const mx = event.clientX - r.left
  const my = event.clientY - r.top
  const next = Math.min(2.5, Math.max(0.25, view.scale * Math.exp(-event.deltaY * 0.0015)))
  view.tx = mx - (mx - view.tx) * (next / view.scale)
  view.ty = my - (my - view.ty) * (next / view.scale)
  view.scale = next
  setTransform()
}, { passive: false })
$('[data-zoom]').addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('[data-z]')
  if (!button) return
  if (button.dataset.z === 'fit') return fit()
  const k = button.dataset.z === 'in' ? 1.2 : 1 / 1.2
  const cx = canvas.clientWidth / 2
  const cy = canvas.clientHeight / 2
  view.tx = cx - (cx - view.tx) * k
  view.ty = cy - (cy - view.ty) * k
  view.scale *= k
  setTransform()
})

showDoc(view.doc)
void openDefaultFile()
void document.fonts.ready.then(() => { if (dslDiff.hidden) { render(); fit() } })
