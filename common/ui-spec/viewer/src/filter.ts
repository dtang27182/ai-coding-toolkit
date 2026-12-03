import { isElementGroup, type Model } from './model.ts'

/** Keep changed leaves, their directly connected unchanged leaves, and changed ancestor groups. */
export function visibleModel(model: Model, showUnchanged: boolean): Model {
  if (showUnchanged) return model

  const changed = new Set([...model.pages, ...model.elements, ...model.methods, ...model.state, ...model.backends]
    .filter((node) => node.changeType !== undefined && node.changeType !== 'unchanged').map((node) => node.id))
  const connected = new Set(changed)
  // An inner field stands for its variable.
  const owner = (id: string) => { const node = model.nodes.get(id); return node?.type === 'field' ? node.state : id }
  for (const edge of model.edges) {
    if (changed.has(owner(edge.from))) connected.add(owner(edge.to))
    if (changed.has(owner(edge.to))) connected.add(owner(edge.from))
  }

  const pages = model.pages.filter((page) => changed.has(page.id))
  const pageNames = new Set(pages.map((page) => page.name))
  const elementIds = new Set<string>()
  for (const element of model.elements) {
    if (!pageNames.has(element.page) || (element.parent !== null && !elementIds.has(element.parent))) continue
    if (isElementGroup(element.kind) ? changed.has(element.id) : connected.has(element.id)) elementIds.add(element.id)
  }
  const elements = model.elements.filter((element) => elementIds.has(element.id))
    .map((element) => ({ ...element, children: element.children.filter((id) => elementIds.has(id)) }))
  const state = model.state.filter((node) => connected.has(node.id))
  const methods = model.methods.filter((node) => connected.has(node.id) && changed.has(`b:${node.backend}`))
  const methodIds = new Set(methods.map((method) => method.id))
  const backends = model.backends.filter((backend) => changed.has(backend.id))
    .map((backend) => ({ ...backend, methods: backend.methods.filter((id) => methodIds.has(id)) }))
  const fields = model.fields.filter((field) => state.some((s) => s.id === field.state))
  const visibleIds = new Set([...pages.map((page) => page.id), ...elementIds, ...state.map((node) => node.id), ...fields.map((field) => field.id), ...methodIds])
  const edges = model.edges.filter((edge) => visibleIds.has(edge.from) && visibleIds.has(edge.to))
  const nodes = new Map([...state, ...fields, ...methods, ...elements, ...pages].map((node) => [node.id, node]))
  return {
    ...model,
    pages: pages.map((page) => ({ ...page, children: page.children.filter((id) => elementIds.has(id)) })),
    elements, methods, backends, state, fields, edges, nodes,
  }
}

/** Keep only inner fields with a drawn edge, and the groups above them; a variable with none shows as a cylinder. */
export function connectedFields(model: Model): Model {
  const keep = new Set<string>()
  for (const edge of model.edges) {
    for (const id of [edge.from, edge.to]) {
      for (let node = model.nodes.get(id); node?.type === 'field'; node = node.parent ? model.nodes.get(node.parent) : undefined) keep.add(node.id)
    }
  }
  const fields = model.fields.filter((field) => keep.has(field.id)).map((field) => ({ ...field, children: field.children.filter((id) => keep.has(id)) }))
  const state = model.state.map((node) => ({ ...node, fields: node.fields.filter((id) => keep.has(id)) }))
  const nodes = new Map(model.nodes)
  for (const field of model.fields) nodes.delete(field.id)
  for (const node of [...state, ...fields]) nodes.set(node.id, node)
  return { ...model, state, fields, nodes }
}
