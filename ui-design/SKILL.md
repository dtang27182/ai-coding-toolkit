---
name: ui-design
description: Design a change to an existing UI from a user-provided UI mockup and the codebase, producing before and after UI DSL, a unified diff, a change-annotated UI JSON, a manifest, and a design document.
---

# UI Design

A user-provided UI mockup is required. If it is missing or inaccessible, ask the user for an accessible copy before drafting the design.

Use the mockup to identify the affected UI and the intended end state. Keep the design at the level of pages, elements, content state, navigation, and backend interactions.

## Workflow

Choose one stable `<feature>` slug and write the design artifacts together under one directory. Use the user's requested destination, or write them under `<outputDirectory>/<feature>/` with `outputDirectory` from `ai-coding-toolkit/config.json` when present and `docs/plans/features` otherwise. Read `ai-coding-toolkit/common/ui-spec/ui-spec.schema.json` and `ai-coding-toolkit/ui-design/generate/ui-design-manifest.schema.json` before writing the structured outputs.

1. Inspect the mockup and the relevant UI code, state, navigation, and backend interfaces. Ask the user about any unresolved behavior that would materially change the design. Write the old DSL from current code and the new DSL for the end state shown in the mockup. Use the same level of detail in both. Refer to `ai-coding-toolkit/common/ui-spec/ui-root.example.ui.dsl` for syntax and `ai-coding-toolkit/common/ui-spec/ui-spec.schema.json` for the parsed JSON format. Declare repeated elements inside a `for item in state.collection { ... }` block and refer to item properties with dotted paths such as `item.label`.
2. Parse both DSL files with `node ai-coding-toolkit/common/ui-spec/parser/parse-spec.ts <input.ui.dsl> <output.ui.json>` into temporary JSON files. Check that navigation targets, content-state references, backend methods, and relationship endpoints resolve; parsing does not validate those references.
3. Build the diff JSON from the two parsed graphs. Use the proposed graph as the base and include old-only nodes and edges so deletions remain visible. Match nodes by their explicit IDs or keyed names, and edges by kind and endpoints. Mark every leaf element, content-state variable, backend method, and edge relative to the current code; classify edges independently of their endpoints. Use new properties for retained and added entries, old properties for deleted entries, and treat a rename or move as deletion plus addition when no reliable identity links the two. Preserve the enclosing loop bindings for repeated elements, including deleted elements.
4. Create `<feature>.ui-design-doc.md` from `ai-coding-toolkit/ui-design/generate/ui-design-doc-template.md` in the chosen artifact directory, substituting `<feature>` in the title and paths. Link the supplied mockup under UI Mockup Reference and the three graph artifacts in their corresponding sections. In Current UI Architecture and Proposed UI Architecture, use names from the corresponding UI DSL to explain how the relevant pages and elements are organized, how they read or update content state, and how they connect through navigation and backend calls. In Planned Changes, explain how the changes shown in the diff realize the mockup. Refer readers to the mockup for visual details. Check the diff JSON against the UI spec schema.
5. Run `node ai-coding-toolkit/common/ui-spec/diff-ui-spec.mjs <path/to/feature.old.ui.dsl> <path/to/feature.new.ui.dsl> <path/to/feature.ui.diff>`, then run `node ai-coding-toolkit/ui-design/generate/write-ui-design-manifest.mjs <path/to/feature.old.ui.dsl>` and check the manifest against its schema. Review the six artifacts for consistency.

Deliver the six artifacts for design review and do not implement the design
