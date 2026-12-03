/**
 * Inner fields declared by a content-state initialization literal, such as
 * `settings = { model: 'terra', limits: { max: 10 } };`. Viewer-only: the spec stores the initialization as text.
 * Reads object and array literals; anything else (a call, an identifier, a spread) is a value of unknown type.
 * Pure, no DOM.
 */

export type LiteralType = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null' | 'unknown'

/** An inner field. An array's item is named `[]`; its fields merge the fields of the literal's items. */
export interface LiteralField {
  name: string
  type: LiteralType
  /** The initial value as written, for a primitive literal. */
  value?: string
  fields?: LiteralField[]
}

interface Value {
  type: LiteralType
  raw?: string
  fields: LiteralField[]
}

/** Fields declared by the right side of `name = <literal>;`, or none when it is not an object or array literal. */
export function literalFields(initialization: string): LiteralField[] {
  const match = initialization.match(/^\s*\w+\s*=(?!=|>)([\s\S]*)$/)
  if (!match) return []
  try {
    return new Reader(match[1]).value().fields
  } catch {
    return []
  }
}

/** Type of the right side of `name = <value>;`. */
export function literalType(initialization: string): LiteralType {
  const match = initialization.match(/^\s*\w+\s*=(?!=|>)([\s\S]*)$/)
  if (!match) return 'unknown'
  try {
    return new Reader(match[1]).value().type
  } catch {
    return 'unknown'
  }
}

class Reader {
  private i = 0
  private source: string

  constructor(source: string) {
    this.source = source
  }

  private skipSpace() {
    for (;;) {
      while (this.i < this.source.length && /\s/.test(this.source[this.i])) this.i++
      if (this.source.startsWith('//', this.i)) {
        const end = this.source.indexOf('\n', this.i)
        this.i = end === -1 ? this.source.length : end + 1
      } else if (this.source.startsWith('/*', this.i)) {
        const end = this.source.indexOf('*/', this.i + 2)
        this.i = end === -1 ? this.source.length : end + 2
      } else {
        return
      }
    }
  }

  private peek(): string {
    this.skipSpace()
    return this.source[this.i] ?? ''
  }

  /** Skip a quoted string or template literal starting at the cursor; returns its source text. */
  private quoted(): string {
    const start = this.i
    const quote = this.source[this.i++]
    while (this.i < this.source.length) {
      const char = this.source[this.i++]
      if (char === '\\') this.i++
      else if (char === quote) return this.source.slice(start, this.i)
      else if (quote === '`' && char === '$' && this.source[this.i] === '{') {
        this.i++
        this.skip('}')
        this.i++
      }
    }
    throw new SyntaxError('Unterminated string')
  }

  /** Skip an expression up to a top-level stop character (not consumed). */
  private skip(stops: string) {
    let depth = 0
    while (this.i < this.source.length) {
      const char = this.source[this.i]
      if (char === '"' || char === "'" || char === '`') {
        this.quoted()
        continue
      }
      if (depth === 0 && stops.includes(char)) return
      if ('([{'.includes(char)) depth++
      else if (')]}'.includes(char)) depth--
      this.i++
    }
  }

  value(stops = ';'): Value {
    const char = this.peek()
    const start = this.i
    let value: Value
    if (char === '{') {
      value = { type: 'object', fields: this.object() }
    } else if (char === '[') {
      value = this.array()
    } else if (char === '"' || char === "'" || char === '`') {
      value = { type: 'string', raw: this.quoted(), fields: [] }
    } else if (char === '(') {
      this.i++
      value = this.value(')')
      if (this.peek() !== ')') throw new SyntaxError("Expected ')'")
      this.i++
    } else {
      this.skip(stops + ',]}')
      const raw = this.source.slice(start, this.i).trim()
      const type: LiteralType = /^-?(\d|\.\d)[\w.]*$/.test(raw) ? 'number' : raw === 'true' || raw === 'false' ? 'boolean' : raw === 'null' ? 'null' : 'unknown'
      return type === 'unknown' ? { type, fields: [] } : { type, raw, fields: [] }
    }
    // A literal followed by more expression (`[] as Item[]`, `'a' + b`) is still that literal for its fields.
    const end = this.i
    this.skip(stops + ',]}')
    if (this.source.slice(end, this.i).trim() !== '' && value.type !== 'object' && value.type !== 'array') return { type: 'unknown', fields: [] }
    return value
  }

  private object(): LiteralField[] {
    this.i++
    const fields: LiteralField[] = []
    while (this.peek() !== '}') {
      if (this.i >= this.source.length) throw new SyntaxError("Expected '}'")
      let name: string | undefined
      const char = this.peek()
      if (char === '"' || char === "'") {
        name = this.quoted().slice(1, -1)
      } else if (/[\w$]/.test(char)) {
        const start = this.i
        while (/[\w$]/.test(this.source[this.i] ?? '')) this.i++
        name = this.source.slice(start, this.i)
      }
      if (name !== undefined && this.peek() === ':') {
        this.i++
        const value = this.value(',}')
        const field: LiteralField = { name, type: value.type }
        if (value.raw !== undefined) field.value = value.raw
        if (value.fields.length > 0) field.fields = value.fields
        fields.push(field)
      } else {
        // Spread, computed key, shorthand or method: not a declared field.
        this.skip(',}')
      }
      if (this.peek() === ',') this.i++
    }
    this.i++
    return fields
  }

  private array(): Value {
    this.i++
    const items: Value[] = []
    while (this.peek() !== ']') {
      if (this.i >= this.source.length) throw new SyntaxError("Expected ']'")
      if (this.source.startsWith('...', this.i)) this.skip(',]')
      else if (this.peek() !== ',') items.push(this.value(',]'))
      if (this.peek() === ',') this.i++
    }
    this.i++
    if (items.length === 0) return { type: 'array', fields: [] }
    const types = new Set(items.map((item) => item.type))
    const item: LiteralField = { name: '[]', type: types.size === 1 ? [...types][0] : 'unknown' }
    const fields = merge(items.map((value) => value.fields))
    if (fields.length > 0) item.fields = fields
    return { type: 'array', fields: [item] }
  }
}

/** Fields of several array items, merged by name in first-seen order. */
function merge(lists: LiteralField[][]): LiteralField[] {
  const merged: LiteralField[] = []
  for (const list of lists) {
    for (const field of list) {
      const existing = merged.find((candidate) => candidate.name === field.name)
      if (!existing) {
        merged.push(structuredClone(field))
      } else {
        if (existing.type !== field.type) existing.type = 'unknown'
        if (existing.value !== field.value) delete existing.value
        const inner = merge([existing.fields ?? [], field.fields ?? []])
        if (inner.length > 0) existing.fields = inner
      }
    }
  }
  return merged
}
