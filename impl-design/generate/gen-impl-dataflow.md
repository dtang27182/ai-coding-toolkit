# Generate Implementation Dataflow JSON and Narrative

Design implementation changes directly from the confirmed High Level Requirements.

## Understand the Requirements and Existing Code

- Read `Desired Behavior` and `Scope and Assumptions` in the HLD.
- Read and apply `ai-coding-toolkit/common/hld/hld-quality.md`. Minimize end-state complexity, and minimize change complexity wherever doing so does not increase end-state complexity.
- Inspect the code affected by the requirements. Use the HLD's `Design Context and Related Workflows` to locate relevant integration points.

## Design the Implementation in impl-dataflow.json

Capture a comprehensive, working implementation-level design in `<feature>.impl-dataflow.json` through concrete dataflows and state accesses between named methods, functions, class or module state, static data, and boundary nodes.

### Initialize impl-dataflow.json

- Read `ai-coding-toolkit/common/impl-dataflow/impl-dataflow.schema.json` and use `ai-coding-toolkit/common/impl-dataflow/impl-dataflow.example.json` as an example.
- Initialize `<feature>.impl-dataflow.json` beside the HLD for the `high-level-design` stage. Omit derived counts; calculate no quantitative quality metrics.

### Design the Implementation

- Build one shared graph. For each required behavior, identify its inputs, outputs, and effects within the confirmed scope.
- Trace the affected paths through current code, including required initialization, background processing, state accesses, static data, and external interactions where applicable.
- Assign required data combinations, transformations, meaningful branches, loops, and algorithms to concrete functions.
- Decide what to reuse or change, recording proposed responsibilities and transfers in the JSON as you inspect code; revise earlier decisions as needed.
- Trim unchanged entities from the graph:
  - Remove unchanged nodes unless they are directly connected to at least one changed node by a dataflow relationship.
  - Retain the containers of all remaining owned nodes, including unchanged context nodes. Remove containers with no remaining owned nodes.
  - Remove relationships whose endpoints refer to removed nodes.

### Evaluate and Correct Design Quality

- Read `ai-coding-toolkit/common/hld/hld-quality.md` again and evaluate the implementation design against its goals and design principles. Identify deficiencies using the confirmed High Level Requirements and actual codebase as evidence.
- Correct the deficiencies in `<feature>.impl-dataflow.json`.

### Verify Coverage and Validate the JSON

- Check each confirmed high-level requirement against the design. For each required effect, trace the data from its source to the function or boundary responsible for that effect. Check constraints against the behavior of the entities they govern.
- Correct gaps by inspecting more code and updating the design.
- Run `node ai-coding-toolkit/common/impl-dataflow/validate-impl-dataflow.mjs <outputDirectory>/<feature>/<feature>.impl-dataflow.json`. Correct errors and rerun after revisions.
- Run `node ai-coding-toolkit/common/impl-dataflow/annotate-helper-functions.mjs <outputDirectory>/<feature>/<feature>.impl-dataflow.json`.

### Write the HLD Narrative from the Design

Write the HLD's `Implementation Dataflow` subsection using the impl-dataflow design:

- High Level Overview: Summarize the design approach.
- Major Design Choices: Explain consequential design choices.
- Under `Required Behavior`, use the graph's named entities to explain how data moves, where state changes, and how the design produces each required effect.
- Under `Supporting Implementation`, describe any required work outside the graph and the requirement it serves.

Keep the narrative concise and use Markdown headings and bullets where useful.
