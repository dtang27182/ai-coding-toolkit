# UI spec viewer

A browser view of a ui-spec JSON document (`../ui-spec.schema.json`). The DSL parser writes state variables and relationships into that JSON; the viewer reads them and derives external display nodes from link URLs. It draws content-state variables at the top, pages in the middle and backend API methods at the bottom, plus three edge kinds:

- **Navigation** (rail edges): `navigate('page')` in an element's `on_click`, and a link element's `url` to an external node.
- **Method calls** (solid): an element invoking a backend method in `on_click`.
- **Dataflow** (solid, dot tail): values passed to or returned from backend methods, assignments to content-state variables, and state values read by elements.

Pages start collapsed; click a page (or its `+N` toggle) to expand just that page, and `−` to collapse it. A content-state variable with inner fields is drawn as an outline card: one row per field, indented under its parent object or array item (`[ ] item`), with a type glyph and the initial value when the literal declares one. Only fields with a drawn dataflow edge under the active filters are shown, with the groups above them; a variable with none is drawn as a cylinder. Fields come from the initialization literal, which the viewer reads itself (`src/literal-fields.ts`), and from the `path` on dataflow edges that read or write the variable, so a dotted read such as `entry.role` starts at the `chat_transcript[].role` row, and an assignment such as `settings.model = ...` in an `on_click` ends at the `settings.model` row. Each connected row has a port dot on the card edge, level with the row; every edge to or from the row runs level with it out to a vertical lane of its own beside the card (rows higher up take lanes further out), so you can tell which row an arrow belongs to without following it into the card. When no clear route exists from the lane, the edge curves from the lane to its other end. A group row's caret folds its fields into that row, and the card's `−` (or **Collapse state**) folds the variable back to a cylinder with a `+N` toggle; edges from hidden fields move to the row or cylinder that stands for them. Edges of the same kind between the same two drawn nodes merge into one, and two-way dataflow edges get a hollow back arrowhead. A two-way navigation pair becomes one rail with arrowheads at both ends. Edges carry no labels. Every edge is drawn as a curve; when the curve would pass through another node, the edge is routed around it with rounded corners instead (`src/route.ts`). Merging is reapplied whenever a page is collapsed or expanded. With nothing selected, hovering a node, an outline row or an edge traces it: everything it connects to stays lit and the rest dims. Click a node to keep that focus; click empty canvas to clear. Click an edge to select it. The inspector on the right shows only spec details the graph doesn't draw: descriptions, a method's full signature, a content-state variable's full initialization, an external link's full URL, an element's full `on_click`, and both ends of the selected edge (every member edge when it is merged). Drag its left border to resize it, or collapse it to a rail. Right-drag the canvas to pan, and use the mouse wheel to zoom.

The palette follows the OS appearance the same way impl-dataflow does: dark by default, light under `prefers-color-scheme: light`.

## Run

```sh
npm run ui-spec-viewer        # dev server, opens the newest UI design manifest when available
npm run ui-spec-viewer:build  # static build into common/ui-spec/viewer/dist
```

The dev server searches recursively under `outputDirectory` in `config.json` for `ui-design-manifest.json` and opens the newest by modification time. The header has three tabs: **Old UI**, **New UI**, and **Diff**. The **Graph** / **Text** switch at the left of the toolbar picks how the tab is shown, and the choice is kept when you switch tabs. Old UI and New UI draw the graph from their `.ui.dsl` file and show that file's source, with line numbers, as text. Diff draws the `.diff.ui.json` graph and shows the generated `.ui.diff` as text: unchanged lines as well as additions and deletions, with old and new line numbers, previous and next change controls, a minimap, and line wrapping. The toolbar shows the controls for the current mode. A tab appears when at least one of its files is available, and a mode whose file is missing is disabled. An opened `.ui.dsl` file can also be shown as text; an opened `.ui.json` is graph only, and a `.diff` or `.patch` is text only. If no manifest exists, the viewer opens the newest `.ui.diff.json` or `.diff.ui.json`, then the bundled example. Use **Open file** or drag and drop to open a manifest, an individual `.ui.json` or `.ui.dsl` spec, or a `.diff` or `.patch` file. The viewer converts DSL through the existing parser when served by Vite. The static build opens individual JSON and diff files.

The dev server reloads the open manifest, its referenced files, and any open default JSON spec when they change. Manifest references can be outside `outputDirectory`. Files selected with **Open file** or dropped onto the viewer also reload when the browser provides a file handle.

## Code

- `src/model.ts`: builds display nodes and page columns from the spec's explicit nodes and relationships. Pure, no DOM.
- `src/literal-fields.ts`: reads inner fields and their types from a content-state initialization literal. Pure, no DOM.
- `src/edges.ts`: reroutes edges into collapsed pages and merges them. Pure, no DOM.
- `src/route.ts`: obstacle-aware edge routing. Pure, no DOM.
- `src/inspector.ts`: inspector panel markup for a selected node or edge. Pure, no DOM.
- `src/main.ts`: tabs, the graph/text switch, layout, SVG edge drawing, collapse, focus, inspector, pan and zoom.
- `src/dsl-diff.ts`: the text view, for a `.ui.diff` or a single `.ui.dsl` file.
- `src/manifest.ts`: reads a UI design manifest and maps its files to the Old UI, New UI and Diff tabs.

Tests are in `scripts/ui-spec-viewer.test.ts`.
