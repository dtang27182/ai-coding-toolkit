import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import Ajv2020 from 'ajv/dist/2020.js'
import { parseSpec } from '../common/ui-spec/parser/parser.ts'

const examplePath = new URL('../common/ui-spec/ui-root.example.ui.dsl', import.meta.url)
const expected = JSON.parse(readFileSync(new URL('../common/ui-spec/ui-root.example.ui.json', import.meta.url), 'utf8'))
const schema = JSON.parse(readFileSync(new URL('../common/ui-spec/ui-spec.schema.json', import.meta.url), 'utf8'))
const validate = new Ajv2020().compile(schema)

test('the example DSL produces the existing JSON spec', () => {
  assert.deepEqual(parseSpec(readFileSync(examplePath, 'utf8')), expected)
})

test('parsed JSON contains state nodes and every relationship layer', () => {
  const spec = parseSpec(readFileSync(examplePath, 'utf8'))
  assert.deepEqual(spec.contentState.variables.map((variable) => variable.name), ['authenticated_provider', 'chat_transcript'])
  assert.equal(Object.hasOwn(spec, 'external_links'), false)
  assert.ok(spec.relationships.some((edge) => edge.kind === 'nav' && edge.to === 'p:chat_page'))
  assert.ok(spec.relationships.some((edge) => edge.kind === 'nav' && edge.to === 'x:https://www.openworkbookai.org/help'))
  assert.deepEqual(new Set(spec.relationships.map((edge) => edge.kind)), new Set(['nav', 'methodCall', 'dataflow']))
  assert.ok(spec.relationships.some((edge) => edge.kind === 'methodCall' && edge.to === 'm:chat_manager.send_message'))
  assert.ok(spec.relationships.some((edge) => edge.kind === 'dataflow' && edge.from === 'e:chat_page/message' && edge.to === 'm:chat_manager.send_message'))
  assert.ok(spec.relationships.some((edge) => edge.kind === 'dataflow' && edge.from === 'm:chat_manager.send_message' && edge.to === 'e:chat_page/send'))
  assert.ok(spec.relationships.some((edge) => edge.kind === 'dataflow' && edge.from === 's:chat_transcript' && edge.to === 'e:chat_page/transcript'))
  assert.ok(spec.relationships.some((edge) => edge.kind === 'dataflow' && edge.from === 'e:chat_page/send' && edge.to === 's:chat_transcript'))
})

test('direct and derived content preserve ordered literals and state references', () => {
  const spec = parseSpec(`app example {
    page home {
      button status { content "mode", mode, ""; }
      custom summary { derived_content '<strong>', status_text, "</strong>"; }
    }
    content_state { mode = 'on'; status_text = 'Ready'; }
  }`)
  const [status, summary] = spec.pages.home.elements
  assert.ok(status.kind === 'button' && summary.kind === 'custom')
  assert.deepEqual(status.content, [
    { kind: 'literal', value: 'mode' },
    { kind: 'state', root: spec.contentState.variables[0].id },
    { kind: 'literal', value: '' },
  ])
  assert.deepEqual(summary.derived_content, [
    { kind: 'literal', value: '<strong>' },
    { kind: 'state', root: spec.contentState.variables[1].id },
    { kind: 'literal', value: '</strong>' },
  ])
  assert.deepEqual(spec.relationships, [
    { kind: 'dataflow', from: spec.contentState.variables[0].id, to: 'e:home/status' },
    { kind: 'dataflow', from: spec.contentState.variables[1].id, to: 'e:home/summary' },
  ])
})

test('serializes an outer loop with one row template and resolves dotted references', () => {
  const spec = parseSpec(`app revisions {
    page history {
      text current { content "Current", chatSnapshot.status.label; }
      for point in chatSnapshot.restorePoints {
        container restorePointRow {
          text acceptanceTime { derived_content point.metadata.acceptedAt; }
          text sheet { content point.sheetName; }
          button restore { on_click { chatSession.restoreToPoint(point.id); } }
        }
      }
    }
    backend chatSession { restoreToPoint(id: number): void; }
    content_state { chatSnapshot = getSnapshot(); }
  }`)
  const [current, loop] = spec.pages.history.elements
  const [{ id: snapshot }] = spec.contentState.variables
  assert.ok(current.kind === 'text')
  assert.deepEqual(current.content, [
    { kind: 'literal', value: 'Current' },
    { kind: 'state', root: snapshot, path: ['status', 'label'] },
  ])
  assert.deepEqual(loop, {
    kind: 'for', loopVariable: 'point', collection: { kind: 'state', root: snapshot, path: ['restorePoints'] },
    children: [{ kind: 'container', id: 'restorePointRow', children: [
      { kind: 'text', id: 'acceptanceTime', io: 'output', derived_content: [{ kind: 'loopVariable', root: 'point', path: ['metadata', 'acceptedAt'] }] },
      { kind: 'text', id: 'sheet', io: 'output', content: [{ kind: 'loopVariable', root: 'point', path: ['sheetName'] }] },
      { kind: 'button', id: 'restore', io: 'input', on_click: 'chatSession.restoreToPoint(point.id);' },
    ] }],
  })
  assert.deepEqual(spec.relationships, [
    { kind: 'dataflow', from: snapshot, to: 'e:history/current', path: ['status', 'label'] },
    { kind: 'dataflow', from: snapshot, to: 'e:history/acceptanceTime', path: ['restorePoints', '[]', 'metadata', 'acceptedAt'] },
    { kind: 'dataflow', from: snapshot, to: 'e:history/sheet', path: ['restorePoints', '[]', 'sheetName'] },
    { kind: 'methodCall', from: 'e:history/restore', to: 'm:chatSession.restoreToPoint' },
  ])
  assert.equal(validate(spec), true, JSON.stringify(validate.errors))
})

test('nested loops use the enclosing scope for their source and can shadow a binding in their body', () => {
  const spec = parseSpec(`app example {
    content_state { primary = {}; secondary = {}; }
    backend row { read(): void; }
    page home {
      for row in primary.rows {
        for row in row.children { text child { content row.label; } }
        for row in secondary.rows { text secondaryRow { content row.label; } }
        text primaryRow { derived_content row; }
        button readRow { on_click { row.read(); } }
      }
    }
  }`)
  const [outer] = spec.pages.home.elements
  assert.ok(outer.kind === 'for')
  const [inner] = outer.children
  assert.ok(inner.kind === 'for')
  assert.deepEqual(inner.collection, { kind: 'loopVariable', root: 'row', path: ['children'] })
  const [{ id: primary }, { id: secondary }] = spec.contentState.variables
  assert.deepEqual(spec.relationships, [
    { kind: 'dataflow', from: primary, to: 'e:home/child', path: ['rows', '[]', 'children', '[]', 'label'] },
    { kind: 'dataflow', from: secondary, to: 'e:home/secondaryRow', path: ['rows', '[]', 'label'] },
    { kind: 'dataflow', from: primary, to: 'e:home/primaryRow', path: ['rows', '[]'] },
  ])
})

test('each dotted read of Content State is its own edge with the field path', () => {
  const spec = parseSpec(`app example {
    content_state { settings = { model: 'terra', limits: { max_tokens: 1024 } }; messages = []; }
    page home {
      text model { content settings.model, settings.limits.max_tokens; }
      text count { derived_content messages.length; }
      for message in messages { text body { derived_content message.role, message.content, message; } }
      text whole { content settings; }
    }
  }`)
  const [settings, messages] = spec.contentState.variables
  assert.equal(Object.hasOwn(settings, 'fields'), false)
  assert.deepEqual(spec.relationships, [
    { kind: 'dataflow', from: settings.id, to: 'e:home/model', path: ['model'] },
    { kind: 'dataflow', from: settings.id, to: 'e:home/model', path: ['limits', 'max_tokens'] },
    { kind: 'dataflow', from: messages.id, to: 'e:home/count', path: ['length'] },
    { kind: 'dataflow', from: messages.id, to: 'e:home/body', path: ['[]', 'role'] },
    { kind: 'dataflow', from: messages.id, to: 'e:home/body', path: ['[]', 'content'] },
    { kind: 'dataflow', from: messages.id, to: 'e:home/body', path: ['[]'] },
    { kind: 'dataflow', from: settings.id, to: 'e:home/whole' },
  ])
  assert.equal(validate(spec), true, JSON.stringify(validate.errors))
})

test('schema accepts change types on leaves and edges, but not containers', () => {
  const spec = structuredClone(expected)
  spec.contentState.variables[0].changeType = 'modified'
  spec.backends.chat_manager.methods.auth_open_ai.changeType = 'added'
  spec.pages.provider_selection.elements[0].changeType = 'unchanged'
  spec.pages.chat_page.elements[0].children[0].changeType = 'deleted'
  for (const edge of spec.relationships) edge.changeType = 'unchanged'
  assert.equal(validate(spec), true, JSON.stringify(validate.errors))
  spec.contentState.variables[0].initialization = "let authenticated_provider = 'none';"
  assert.equal(validate(spec), false)
  spec.contentState.variables[0].initialization = "authenticated_provider = 'none';"
  for (const container of [spec.pages.chat_page, spec.pages.chat_page.elements[0], spec.backends.chat_manager]) {
    container.changeType = 'modified'
    assert.equal(validate(spec), false)
    delete container.changeType
  }
  spec.relationships[0].changeType = 'renamed'
  assert.equal(validate(spec), false)
  spec.relationships[0].changeType = 'unchanged'
  spec.pages.chat_page.unexpected = true
  assert.equal(validate(spec), false)
  delete spec.pages.chat_page.unexpected
  spec.changeType = 'modified'
  assert.equal(validate(spec), false)
  delete spec.changeType
  const dataflow = spec.relationships.find((edge) => edge.kind === 'dataflow')!
  dataflow.role = 'arg'
  assert.equal(validate(spec), false)
  delete dataflow.role
  dataflow.kind = 'read'
  assert.equal(validate(spec), false)
  dataflow.kind = 'dataflow'
  delete spec.relationships[0].from
  assert.equal(validate(spec), false)
})

test('embedded code preserves strings, regexes, templates, nested blocks, and comments', () => {
  const handler = [
    'const value = { text: "};", nested: { count: 1 } };',
    'const pattern = /[{}]/;',
    'const message = `value: ${value.text}`;',
    '// Keep the next statement on its own line: }',
    'if (pattern.test(message)) { value.nested.count++; }',
    'record(value)',
    'record(message)',
  ].join('\n')
  const spec = parseSpec(`app example {
    content_state { values = [{ text: "}" }]; }
    page home { button run { on_click { ${handler}\n } } }
  }`)
  const [run] = spec.pages.home.elements
  assert.ok(run.kind === 'button' && run.on_click !== undefined)
  const output = run.on_click
  assert.deepEqual(spec.contentState.variables, [{ id: 's:values', name: 'values', initialization: 'values = [{ text: "}" }];' }])
  assert.ok(output.includes('const pattern = /[{}]/;'))
  assert.ok(output.includes('`value: ${value.text}`'))
  assert.ok(output.includes('// Keep the next statement on its own line: }\n'))
  assert.ok(output.includes('record(value)\nrecord(message)'))
  // Execute this test fixture only, to verify that serialization preserves behavior.
  const recorded: unknown[] = []
  new Function('record', output)((value: unknown) => recorded.push(value))
  assert.deepEqual(recorded, [{ text: '};', nested: { count: 2 } }, 'value: };'])
})

test('doc comments attach to declarations and backend signatures keep nested type syntax', () => {
  const spec = parseSpec(`app example {
    content_state { first = 1; second = 2; }
    /** Storage API. */
    backend storage {
      /** Return a record. */
      get(key: string): { value: string; metadata: { version: number } };
    }
    page home {
      container body {
        /**
         * Render both values.
         * Keep them readable.
         */
        custom summary { derived_content first, second; }
        // An ordinary comment does not become documentation.
        text_field input;
      }
    }
  }`)
  assert.deepEqual(spec.backends.storage, {
    description: 'Storage API.',
    methods: {
      get: {
        signature: 'get(key: string): { value: string; metadata: { version: number } }',
        description: 'Return a record.',
      },
    },
  })
  const [body] = spec.pages.home.elements
  assert.ok(body.kind === 'container')
  assert.deepEqual(body.children, [
    {
      id: 'summary', kind: 'custom', io: 'input_output', description: 'Render both values.\nKeep them readable.',
      derived_content: spec.contentState.variables.map(({ id }) => ({ kind: 'state', root: id })),
    },
    { id: 'input', kind: 'text_field', io: 'input' },
  ])
})

test('leaf elements get an io direction from their kind alone', () => {
  const spec = parseSpec(`app example {
    content_state {}
    page home {
      container body {
        button go;
        text_field name;
        text_area notes;
        link help { url "https://example.com"; }
        text label;
        custom widget;
      }
    }
  }`)
  const body = spec.pages.home.elements[0]
  assert.ok(body.kind === 'container')
  assert.equal(body.io, undefined)
  assert.deepEqual(body.children!.map(element => [element.kind, 'io' in element ? element.io : undefined]), [
    ['button', 'input'],
    ['text_field', 'input'],
    ['text_area', 'input'],
    ['link', 'input_output'],
    ['text', 'output'],
    ['custom', 'input_output'],
  ])
})

test('invalid syntax and duplicate declarations report source locations', () => {
  const cases: [string, RegExp][] = [
    ['app example { content_state { value = ; } }', /Unexpected token/],
    ['app example { content_state { let value = 1; } }', /Expected a content-state initialization assignment/],
    ['app example { content_state { const value = 1; } }', /Expected a content-state initialization assignment/],
    ['app example { content_state { var value = 1; } }', /Expected a content-state initialization assignment/],
    ['app example { content_state { record(value); } }', /Expected a content-state initialization assignment/],
    ['app example { content_state {} page home { button go { on_click { let x = ; } } } }', /Unexpected token/],
    ['app example { content_state {} page home { mystery item; } }', /Unknown element kind/],
    ['app example { content_state {} page home { button go { unknown value; } } }', /Unknown element property/],
    ['app example { content_state {} page home { text label { content missing; } } }', /Unknown Content State variable 'missing'/],
    ['app example { content_state {} page home { text label { derived_content "label",; } } }', /Expected a string literal, Content State reference, or loop item reference/],
    ['app example { content_state {} page home { for row in row.children {} } }', /Unknown Content State variable 'row'/],
    ['app example { content_state { rows = []; } page home { for row in rows {} text label { content row.label; } } }', /Unknown Content State variable 'row'/],
    ['app example { content_state { rows = []; } page home { for row in rows. {} } }', /Expected an unquoted identifier/],
    ['app example { content_state {} page "home" {} }', /unquoted identifier/],
    ['app example { content_state {} backend api { call(value: ): void; } }', /Unexpected token/],
    ['app example { content_state {} backend api { call(): void } }', /after backend method signature/],
    ['app example { content_state {} content_state {} }', /Duplicate content_state/],
    ['app example { content_state {} page home {} page home {} }', /Duplicate declaration/],
    ['app example { content_state {}', /Expected content_state, backend, or page/],
    ['app example { content_state {} } extra', /Unexpected content after app/],
  ]
  for (const [source, message] of cases) {
    assert.throws(() => parseSpec(source), error => {
      assert.ok(error instanceof SyntaxError)
      assert.match(error.message, message)
      assert.match(error.message, /at \d+:\d+$/)
      return true
    }, source)
  }
  assert.throws(() => parseSpec('app example {\n  unknown\n}'), /at 2:3$/)
})

test('the CLI writes JSON to stdout or an output file and fails on invalid input', () => {
  const cliPath = new URL('../common/ui-spec/parser/parse-spec.ts', import.meta.url)
  const directory = mkdtempSync(join(tmpdir(), 'spec-parser-'))
  try {
    const stdout = spawnSync(process.execPath, [cliPath.pathname, examplePath.pathname], { encoding: 'utf8' })
    assert.equal(stdout.status, 0, stdout.stderr)
    assert.deepEqual(JSON.parse(stdout.stdout), expected)

    const outputPath = join(directory, 'spec.ui.json')
    const file = spawnSync(process.execPath, [cliPath.pathname, examplePath.pathname, outputPath], { encoding: 'utf8' })
    assert.equal(file.status, 0, file.stderr)
    assert.deepEqual(JSON.parse(readFileSync(outputPath, 'utf8')), expected)

    const invalid = spawnSync(process.execPath, [cliPath.pathname, outputPath], { encoding: 'utf8' })
    assert.equal(invalid.status, 1)
    assert.match(invalid.stderr, /Expected 'app'.*at 1:1/)
    assert.equal(invalid.stdout, '')
  } finally {
    rmSync(directory, { recursive: true })
  }
})

test('a dotted assignment writes the inner field', () => {
  const spec = parseSpec(`app example {
    content_state { settings = { model: 'terra', limits: { max_tokens: 1024 } }; }
    page home {
      button pick { on_click { settings.model = 'luna'; settings.limits.max_tokens = 2048; settings = {}; } }
    }
  }`)
  const [settings] = spec.contentState.variables
  assert.deepEqual(spec.relationships, [
    { kind: 'dataflow', from: 'e:home/pick', to: settings.id, path: ['model'] },
    { kind: 'dataflow', from: 'e:home/pick', to: settings.id, path: ['limits', 'max_tokens'] },
    { kind: 'dataflow', from: 'e:home/pick', to: settings.id },
  ])
  assert.equal(validate(spec), true, JSON.stringify(validate.errors))
})
