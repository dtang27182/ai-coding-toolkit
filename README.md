# AI Coding Toolkit

This directory contains portable skills and scripts that help developers work with AI coding agents. Codex is the first supported agent.

## Install

Keep this toolkit checkout anywhere on your machine. From this directory, install its dependencies and pass the target code repository path:

```sh
cd ai-coding-toolkit
npm install
npm run install:all -- /path/to/code-repo
```

Run `npm install` in this toolkit checkout before using any installer command; the installer copies its `node_modules` into the target repository. If an earlier attempt stopped with a missing `node_modules` error, install the dependencies and rerun the same installer command to finish the installation.

The default installer installs `feature-design` (including `feature-redesign`), `impl-design`, `enrich-diff`, and `ui-design` for Codex, along with the Advanced Diff Viewer (`adv-diff`). To install only the feature design skills, run:

```sh
npm run install:feature-design -- /path/to/code-repo
```

To install only the `$enrich-diff` skill, run:

```sh
npm run install:enrich-diff -- /path/to/code-repo
```

To install the Advanced Diff Viewer independently, run:

```sh
npm run install:adv-diff -- /path/to/code-repo
```

In either this toolkit checkout or an installed target repository, open the viewer with:

```sh
npm run adv-diff
```

The viewer generates `adv-diff/enriched-patch.json` automatically from current staged, unstaged, deleted, and untracked changes against `HEAD`. It updates as files change and provides a Refresh button. The generated enriched patch and, in installed repositories, the copied `ai-coding-toolkit` runtime and the output directory configured in `ai-coding-toolkit/config.json` are excluded from the comparison and do not trigger refreshes. You can open or drag in another enriched patch from the viewer.

The design skills are invoked as `$feature-design`, `$impl-design`, and `$ui-design`.

Skills install for Codex by default. To install them for Claude Code, where they are invoked as `/feature-design`, `/impl-design`, `/enrich-diff`, and `/ui-design`, pass `--agent claude`, or `--agent codex,claude` for both:

```sh
npm run install:all -- /path/to/code-repo --agent claude
```

Claude Code skills install under `.claude/skills/` with Claude-only frontmatter added: their toolkit scripts are pre-approved, and `enrich-diff` runs in a forked subagent context.

The target directory must already exist. Relative target paths are resolved from the current working directory. For the HLD and enrich-diff tools, the output directory defaults to `docs/plans/features` under the target repository root. To choose another repository-relative directory, run:

```sh
node scripts/init.mjs ../code-repo --output-dir architecture/plans
```

In the target repository, the installer records the selection in `ai-coding-toolkit/config.json`, copies the selected design tools and installed dependencies into `ai-coding-toolkit`, installs their skills under `.agents/skills/` (Codex) or `.claude/skills/` (Claude Code), and adds supported npm commands when the repository has a root `package.json`.

Each target repository has its own files and output configuration and works independently of this checkout. Rerun the installer to update its installed copies; this overwrites files in directories marked as toolkit installations. It will not replace unrelated existing directories or npm scripts. Links created by the earlier installer to this checkout are replaced with copies.

## Design a UI Change

Use `$ui-design` with a UI mockup you provide and an existing codebase to produce before and after `.ui.dsl` designs, a unified `.ui.diff`, a change-annotated `.diff.ui.json`, a manifest, and a UI design document. The skill and supporting format live in `ui-design/` and `common/ui-spec/`. Install them alone with:

```sh
npm run install:ui-design -- /path/to/code-repo
```

To build the uploadable skill for Claude Desktop Chat or Cowork, run these commands from this checkout.

```sh
npm install
npm run package:ui-design
```

This writes `ui-design.zip` in the current directory. To use another existing directory, run `npm run package:ui-design -- /path/to/directory`. Upload the ZIP through **Plugins → Add → Upload plugin**, or **Customize → Skills → + → Create skill → Upload a skill** if your sidebar shows Customize. Enable the skill and provide a mockup plus the relevant source files in Chat or a shared project folder in Cowork. The ZIP bundles the parser and its dependencies. The skill uses Node.js and Git in Claude’s code execution environment. [Claude skill installation guide](https://support.claude.com/en/articles/12512180-use-skills-in-claude)

Parse a spec to `.ui.json` and open the viewer with:

```sh
npm run parse-ui-spec -- /path/to/app.ui.dsl /path/to/app.ui.json
npm run ui-spec-viewer
```

The parser includes content-state variables and `nav`, `dataflow`, and `methodCall` relationships in the JSON. The viewer reads those relationships from the file.

Compare two `.ui.dsl` files with Git and open the full-context unified diff in VS Code.

```sh
npm run diff-ui-spec -- before.ui.dsl after.ui.dsl changes.diff
```

VS Code highlights `.diff` and `.patch` files automatically. Identical inputs produce an empty diff file.

Use `content "Signed in as ", authenticated_provider;` for values an element displays directly. Use `derived_content chat_transcript;` for inputs to stateless display logic. Both declarations accept comma-separated lists of quoted strings and references to Content State or loop items, including dotted paths.

Use an outer `for` block to repeat its elements once per item in a collection.

```text
for point in chatSnapshot.restorePoints {
  container restorePointRow {
    text acceptanceTime { derived_content point.acceptedAt; }
  }
}
```

The viewer opens the bundled example by default and accepts another `.ui.json` through its Open spec control or by dropping the file onto the canvas. Build the viewer with `npm run ui-spec-viewer:build`. The UI DSL syntax extension source is in `common/ui-spec/vscode-extension/`; see its README to try or package it for VS Code. Installing the toolkit does not install a VS Code extension.

## Generate a High-Level Design

Start `$feature-design` at any point in a conversation about a feature. Before generating the design, the agent drafts requirements in the HLD, presents its understanding of the desired behavior, scope, and user journeys, asks the user to confirm or correct all three, and waits for explicit approval.

`common/hld/hld-quality.md` defines qualitative guidance for generating one design. The goal is to minimize end-state complexity, then minimize change complexity wherever doing so does not increase end-state complexity.

`feature-design` defines and confirms requirements, including User Journeys, then calls `feature-design/generate/gen-design.md` to fill the HLD's Design section and generate its dataflow artifacts and manifest. `impl-design` uses its own high-level requirements template covering Desired Behavior and Scope and Assumptions, then generates the Implementation Dataflow directly. Shared confirmation instructions, quality guidance, manifest writer, and visualizer live in `common/hld`.

Ask the agent:

```text
Use $feature-design to develop a design from our workbook-import conversation so far.
```

`feature-design` produces an HLD doc (`<feature>.hld.md`), a proposed System Dataflow (`<feature>.sys-dataflow.json`), and an Implementation Dataflow (`<feature>.impl-dataflow.json`), in that order. The Implementation Dataflow JSON is the working design artifact; its paths then inform the HLD narrative. The System Dataflow is generated directly from User Journeys; the HLD has no separate User Flows section. Detailed Requirements are captured separately in `<feature>.detailed-requirements.md` for implementation after design handoff. The HLD links to that file and gets `<feature>.hld-manifest.json` with absolute paths to all four artifacts. `sys-dataflow` is shorthand for System Dataflow.

The skill generates one design and validates its dataflow artifacts, without candidate comparison, quantitative quality evaluation, or automatic improvement iterations. All artifacts are grouped directly in `<feature>/` under the configured output directory. Requirements and clarification questions live in the HLD; there is no separate iteration summary.

Use `$impl-design` for the same feature-design workflow when you want only `<feature>.impl-dataflow.json`. It starts with requirements confirmation, derives the graph directly from the confirmed High Level Requirements and current code, writes an HLD without Design Guidelines or System Dataflow sections, and creates a manifest without `sysDataflow`. Install it alone with `npm run install:impl-design -- /path/to/code-repo`.

The final artifacts are ready for human review; application implementation is a separate step.

Use `$feature-redesign` with an existing HLD whose Design Guidelines and Requirements are filled out to start directly at design generation. It regenerates the Design section, both dataflows, and manifest, overwriting existing design output while preserving the guidelines and requirements. It installs alongside `feature-design` for Codex and Claude Code, where it is invoked as `/feature-redesign`.

The shared dataflow validation scripts remain available independently. Run `npm run hld-visualizer` to view an HLD's dataflows. Feature designs have System Dataflow and Implementation Dataflow views; implementation and refactoring designs have only the Implementation Dataflow view. The visualizer loads the newest HLD manifest under the configured output directory. You can open or drag in another HLD manifest. Referenced dataflows refresh when they change; manifests chosen with a browser file handle refresh too.

## Enrich the Current Diff

After `feature-design` produces `<feature>.hld.md`, invoke `$enrich-diff`. You can ask it to compare the working tree with the latest commit, the latest commit with its parent, or any two commits; it uses the older commit as the base regardless of the order you name them. Without a selection, it uses the working tree when staged, unstaged, or untracked changes exist; otherwise it compares `HEAD^` with `HEAD`. The skill writes the selected diff to `<feature>.patch` and `<feature>.enriched-patch.json` beside the HLD. The enriched patch embeds the selected patch alongside locations for changed files, classes, and methods. `<feature>.rich-diff.json` contains absolute paths to the enriched patch and code-review Implementation Dataflow JSON for the combined visualizer.

The skill also generates `<feature>.cr.impl-dataflow.json` using three passes: identify changed entities and required endpoints throughout the diff, write direct relationships, and validate diff coverage and implementation accuracy. The HLD's High Level Requirements and User Journeys provide behavior context without limiting which changes appear in the graph. Schema version 20 records a flat array of typed nodes and class/module containers, with explicit IDs for membership and relationship endpoints. Classes and modules own functions and state variables; static data may record a declaring `containerName` and `containerPath` without becoming a member. Every function, state variable, static-data node, class, and module requires a repository-relative `sourceFile` path using forward slashes: use the intended final path, or the last existing path for a deleted entity. UI components, system inputs and outputs, and external dependencies require a `location` naming their concrete system location rather than a source-code file or line. An optional `renamedFrom` records the original name only when a node is renamed; code nodes and containers also record the original source path, and functions moved from an unrelated owner may record the original `containerName`. Every added, modified, or deleted node requires a `changeSummary` with an optional `existingBehavior` field and a required `newBehavior` field; the latter describes the planned change in the HLD or the actual change in code review. Unchanged nodes may omit `changeSummary`. Each node also has an `initialization` boolean identifying constructor code, one-time initialization, callback plumbing, or object/dependency graph construction. Function-to-function dataflows require `transferType: "arguments"` or `"return"`; corresponding flows render as one arrow with a return ring. Relevant diff hunks support changed nodes and relationships; containers may also reference hunks, with their status derived from all owned nodes: `new` when all are added, `deleted` when all are deleted, `unchanged` when all are unchanged or there are no owned nodes, and `changed` otherwise. The skill reports the generated JSON path alongside the combined visualizer input.

After enriching the patch, `transfer-function-diff-ranges.mjs` copies each changed function's declaration, changed-line ranges, and enriched-patch element ID into the code-review dataflow. The inspector colors diff lines and offers a button to open function evidence at its method in the combined visualizer's Code Diff view; other evidence opens at its file.

`generate-enriched-patch.mjs` can currently identify class and method entities only in JavaScript and TypeScript files because it uses a deterministic AST parser. Future work could add an LLM-based entity-identification path for broader language support.

Run the combined visualizer from the target repository, then switch between the Implementation Dataflow and Enriched Patch views:

```sh
npm run diff-visualizer
```

The combined visualizer opens the newest `rich-diff.json` under the configured output directory, then loads both JSON files named in it. You can open or drag in another rich-diff manifest to switch both views together.

In the combined visualizer, the diff view derives its directory tree from indexed file paths and exposes the indexed files, classes, and methods. Selecting one opens its full-file diff and scrolls to the indexed declaration.
