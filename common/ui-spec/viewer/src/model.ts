import type { ChangeType, ContentItem, Element, Reference, Spec } from '../../parser/parser.ts'
import { elementId, methodId, pageId } from '../../parser/ids.ts'
import { literalFields, literalType, type LiteralField } from './literal-fields.ts'
export { splitStatements } from '../../parser/relationships.ts'

/** Graph model derived from a ui-spec JSON document (ui-spec.schema.json). */

export type EdgeKind = Spec['relationships'][number]['kind']

export type Edge = Spec['relationships'][number]

export interface PageNode {
  type: 'page'
  id: string
  name: string
  description?: string
  entry: boolean
  children: string[]
  changeType?: ChangeType
}

export interface ElementNode {
  type: 'element'
  id: string
  name: string
  kind: string
  /** Data direction relative to the user, from the spec's io field (set by the parser from kind). */
  io?: 'input' | 'output' | 'input_output'
  page: string
  parent: string | null
  children: string[]
  description?: string
  onClick?: string
  url?: string
  content?: ContentItem[] | string
  derived_content?: ContentItem[]
  changeType?: ChangeType
}

export interface MethodNode {
  type: 'method'
  id: string
  name: string
  backend: string
  signature: string
  description?: string
  changeType?: ChangeType
}

export interface StateNode {
  type: 'state'
  /** Type of the variable itself, from its initialization or its fields. */
  valueType?: FieldNode['valueType']
  id: string
  name: string
  init: string
  /** The full initialization statement from the spec. */
  source: string
  /** Top-level inner field ids. */
  fields: string[]
  changeType?: ChangeType
}

/** An inner field of a content-state variable, declared or reached by dotted access. `[]` is an array item. */
export interface FieldNode {
  type: 'field'
  id: string
  /** Last path segment; `[]` for an array item. */
  name: string
  state: string
  path: string[]
  parent: string | null
  children: string[]
  /** Built-in property such as an array's length: read in the spec but never declared. */
  derived: boolean
  /** Declared in the initialization, as opposed to inferred from a reference. */
  declared: boolean
  /** Value type: from the initialization literal when declared; containers are known from their children. */
  valueType: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'unknown'
  /** Initial value of a declared leaf, as written. */
  value?: string
  /** The references in the spec that read this field, as written. */
  reads: { element: string; text: string }[]
  /** Elements that assign this field (a dataflow edge into the variable with this path). */
  writes: string[]
  changeType?: ChangeType
}

export type GraphNode = PageNode | ElementNode | MethodNode | StateNode | FieldNode

export interface Backend {
  id: string
  name: string
  description?: string
  methods: string[]
  changeType?: ChangeType
}

export interface Model {
  id: string
  pages: PageNode[]
  elements: ElementNode[]
  methods: MethodNode[]
  backends: Backend[]
  state: StateNode[]
  fields: FieldNode[]
  edges: Edge[]
  nodes: Map<string, GraphNode>
  /** Page name -> column, by navigation depth from the entry (first) page. */
  columns: Map<string, number>
}

export function isElementGroup(kind: string): boolean {
  return kind === 'container' || kind === 'for'
}

export function formatReference(reference: Reference, nodes: ReadonlyMap<string, GraphNode>): string {
  const name = nodes.get(reference.root)?.name ?? reference.root
  return [name, ...(reference.path ?? [])].join('.')
}

function childChangeType(children: { changeType?: ChangeType }[]): ChangeType | undefined {
  const types = children.map((child) => child.changeType)
  if (types.length === 0 || types.every((type) => type === undefined)) return undefined
  else if (types.every((type) => type === undefined || type === 'unchanged')) return 'unchanged'
  else if (types.every((type) => type === 'added')) return 'added'
  else if (types.every((type) => type === 'deleted')) return 'deleted'
  else return 'modified'
}

export function deriveModel(spec: Spec): Model {
  const nodes = new Map<string, GraphNode>()
  
  const state: StateNode[] = spec.contentState.variables.map((variable) => ({
    type: 'state', id: variable.id, name: variable.name,
    init: variable.initialization.replace(/^\s*\w+\s*=\s*/, '').replace(/;?\s*$/, ''),
    source: variable.initialization, fields: [], changeType: variable.changeType,
  }))
  for (const variable of state) nodes.set(variable.id, variable)

  const backends: Backend[] = []
  const methods: MethodNode[] = []
  for (const [name, backend] of Object.entries(spec.backends)) {
    const ids: string[] = []
    const children: MethodNode[] = []
    for (const [method, def] of Object.entries(backend.methods)) {
      const node: MethodNode = { type: 'method', id: methodId(name, method), name: method, backend: name, signature: def.signature, description: def.description, changeType: def.changeType }
      methods.push(node)
      children.push(node)
      ids.push(node.id)
    }
    backends.push({ id: `b:${name}`, name, description: backend.description, methods: ids, changeType: childChangeType(children) })
  }

  const elements: ElementNode[] = []
  let loopCount = 0
  const walk = (page: string, list: Element[], parent: string | null): string[] => list.map((element) => {
    const node: ElementNode = element.kind === 'for' ? {
      type: 'element', id: `for:${++loopCount}`, name: `for ${element.loopVariable} in ${formatReference(element.collection, nodes)}`,
      kind: element.kind, page, parent, children: [], description: element.description,
    } : {
      type: 'element', id: elementId(page, element.id), name: element.id, kind: element.kind, io: element.io, page, parent, children: [],
      description: element.description, onClick: element.on_click, url: element.url, content: element.content, derived_content: element.derived_content,
      changeType: element.kind === 'container' ? undefined : element.changeType,
    }
    elements.push(node)
    if (element.kind === 'container') node.children = walk(page, element.children ?? [], node.id)
    else if (element.kind === 'for') node.children = walk(page, element.children, node.id)
    return node.id
  })
  const pages: PageNode[] = Object.entries(spec.pages).map(([name, page], index) => ({
    type: 'page', id: pageId(name), name, description: page.description, entry: index === 0, children: walk(name, page.elements, null),
  }))
  const elementById = new Map(elements.map((element) => [element.id, element]))
  for (const element of [...elements].reverse()) {
    if (isElementGroup(element.kind)) element.changeType = childChangeType(element.children.map((id) => elementById.get(id)!))
  }
  for (const page of pages) page.changeType = childChangeType(page.children.map((id) => elementById.get(id)!))

  for (const group of [methods, elements, pages]) for (const node of group) nodes.set(node.id, node)

  const { fields, edges: fieldEdges } = deriveFields(spec, state)
  for (const field of fields) nodes.set(field.id, field)

  const model: Model = { id: spec.id, pages, elements, methods, backends, state, fields, edges: fieldEdges, nodes, columns: new Map() }
  model.columns = pageColumns(model)
  return model
}

export function pageOf(model: Model, id: string): string | undefined {
  const node = model.nodes.get(id)
  return node?.type === 'element' ? node.page : undefined
}

/** Methods reached by at least one trigger. */
export function calledMethods(model: Model): Set<string> {
  return new Set(model.edges.filter((e) => e.kind === 'methodCall').map((e) => e.to))
}

/** Page columns: BFS depth over page-to-page navigation from the entry page; unreachable pages go last. */
function pageColumns(model: Model): Map<string, number> {
  const columns = new Map<string, number>()
  if (model.pages.length === 0) return columns
  const entry = model.pages[0].name
  columns.set(entry, 0)
  const queue = [entry]
  while (queue.length > 0) {
    const page = queue.shift()!
    for (const edge of model.edges) {
      if (edge.kind !== 'nav' || pageOf(model, edge.from) !== page || !edge.to.startsWith('p:')) continue
      const target = edge.to.slice(2)
      if (!columns.has(target)) {
        columns.set(target, columns.get(page)! + 1)
        queue.push(target)
      }
    }
  }
  const last = Math.max(...columns.values()) + 1
  for (const page of model.pages) if (!columns.has(page.name)) columns.set(page.name, last)
  return columns
}

/* ---------- inner fields of content state ---------- */

export const fieldId = (state: string, path: string[]) => `f:${state.slice(2)}/${path.join('/')}`

/** `chat_transcript[].role`: dots between names, `[]` attached to the array. */
export function fieldPath(stateName: string, path: string[]): string {
  return path.reduce((text, segment) => segment === '[]' ? `${text}[]` : `${text}.${segment}`, stateName)
}

/**
 * Inner fields come from the initialization literal (read here, not stored in the spec) and from the paths on
 * dataflow edges that read a variable (`chat_settings.limits.max_tokens`, or `entry.role` inside
 * `for entry in chat_transcript`, which reads `chat_transcript[].role`). Each such edge starts at its field.
 */
function deriveFields(spec: Spec, state: StateNode[]): { fields: FieldNode[]; edges: Edge[] } {
  const byId = new Map<string, FieldNode>()
  const fields: FieldNode[] = []
  const stateById = new Map(state.map((s) => [s.id, s]))
  const ensure = (stateNodeId: string, path: string[], declared: boolean): FieldNode => {
    let parent = null as FieldNode | null
    for (let i = 1; i <= path.length; i++) {
      const sub = path.slice(0, i)
      const id = fieldId(stateNodeId, sub)
      let node = byId.get(id)
      if (!node) {
        node = { type: 'field', id, name: sub[sub.length - 1], state: stateNodeId, path: sub, parent: parent?.id ?? null, children: [], derived: false, declared, valueType: 'unknown', reads: [], writes: [] }
        byId.set(id, node)
        fields.push(node)
        if (parent) parent.children.push(id)
        else stateById.get(stateNodeId)!.fields.push(id)
      }
      parent = node
    }
    return parent!
  }

  for (const variable of spec.contentState.variables) {
    const declare = (list: LiteralField[], path: string[]) => {
      for (const declared of list) {
        const field = ensure(variable.id, [...path, declared.name], true)
        field.valueType = declared.type === 'null' ? 'unknown' : declared.type
        if (declared.value !== undefined) field.value = declared.value
        declare(declared.fields ?? [], field.path)
      }
    }
    declare(literalFields(variable.initialization), [])
  }

  // References as written, for the inspector: element and full field path -> text. Also each element's read
  // paths per variable, for specs written before edges carried a path.
  const written = new Map<string, Set<string>>()
  const readPaths = new Map<string, string[][]>()
  const visit = (page: string, items: Element[], bindings: ReadonlyMap<string, { state: string; path: string[] }>) => {
    for (const element of items) {
      if (element.kind === 'for') {
        const c = element.collection
        const base = c.kind === 'state' ? { state: c.root, path: [] as string[] } : bindings.get(c.root)!
        visit(page, element.children, new Map(bindings).set(element.loopVariable, { state: base.state, path: [...base.path, ...(c.path ?? []), '[]'] }))
      } else {
        if (element.kind === 'container') visit(page, element.children ?? [], bindings)
        for (const item of [...(element.content ?? []), ...(element.derived_content ?? [])]) {
          if (item.kind === 'literal') continue
          const base = item.kind === 'state' ? { state: item.root, path: [] as string[] } : bindings.get(item.root)
          if (!base) continue
          const fullPath = [...base.path, ...(item.path ?? [])]
          const pathsKey = `${base.state}|${elementId(page, element.id)}`
          const paths = readPaths.get(pathsKey) ?? []
          if (!paths.some((p) => p.join('/') === fullPath.join('/'))) paths.push(fullPath)
          readPaths.set(pathsKey, paths)
          const key = `${elementId(page, element.id)}|${fieldId(base.state, fullPath)}`
          const text = [item.kind === 'state' ? stateById.get(item.root)?.name ?? item.root : item.root, ...(item.path ?? [])].join('.')
          written.set(key, (written.get(key) ?? new Set()).add(text))
        }
      }
    }
  }
  for (const [name, page] of Object.entries(spec.pages)) visit(name, page.elements, new Map())

  // An edge without a path (a spec written before edges carried one) takes the paths its element reads.
  const withPaths = spec.relationships.flatMap((edge): Edge[] => {
    if (edge.path !== undefined || edge.kind !== 'dataflow' || !stateById.has(edge.from)) return [edge]
    const paths = readPaths.get(`${edge.from}|${edge.to}`)
    if (!paths?.length) return [edge]
    return paths.map((path) => path.length > 0 ? { ...edge, path } : edge)
  })
  const edges = withPaths.map((edge) => {
    if (edge.path === undefined) return edge
    // A write into a field (`snapshot.sheetName = ...`) ends at the field's row.
    if (stateById.has(edge.to) && !stateById.has(edge.from)) {
      const field = ensure(edge.to, edge.path, false)
      if (!field.writes.includes(edge.from)) field.writes.push(edge.from)
      const { path: _path, ...rest } = edge
      return { ...rest, to: field.id }
    }
    if (!stateById.has(edge.from)) return edge
    const field = ensure(edge.from, edge.path, false)
    for (const text of written.get(`${edge.to}|${field.id}`) ?? [field.name]) {
      if (!field.reads.some((r) => r.element === edge.to && r.text === text)) field.reads.push({ element: edge.to, text })
    }
    const { path: _path, ...rest } = edge
    return { ...rest, from: field.id }
  })

  // Inferred containers: a field with an item is an array, one with named children is an object.
  // `length` read on an array is a built-in property.
  for (const field of fields) {
    if (!field.declared && field.children.length) field.valueType = field.children.some((id) => byId.get(id)!.name === '[]') ? 'array' : 'object'
  }
  for (const variable of state) {
    const type = literalType(variable.source)
    variable.valueType = type !== 'unknown' && type !== 'null' ? type
      : variable.fields.some((id) => byId.get(id)!.name === '[]') ? 'array' : variable.fields.length > 0 ? 'object' : 'unknown'
  }
  for (const field of fields) {
    if (field.name !== 'length' || field.declared) continue
    const parentType = field.parent ? byId.get(field.parent)!.valueType : stateById.get(field.state)!.valueType
    if (parentType === 'array') {
      field.derived = true
      field.valueType = 'number'
    }
  }
  return { fields, edges }
}
