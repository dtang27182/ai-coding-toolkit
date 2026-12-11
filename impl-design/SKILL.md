---
name: impl-design
description: Generate a feature high-level design and Implementation Dataflow directly from confirmed high-level requirements and current code, without a System Dataflow.
---

# Implementation Design

Generate one design that implements the requested behavior. Preserve explicit requirements, existing behavior, and clear responsibilities.

The design is described by a High Level Design document (`hld-doc`) using the `.hld.md` extension.

## Workflow

Use `outputDirectory` from `ai-coding-toolkit/config.json`, resolved relative to the target repository root, for all generated artifacts. Choose one stable kebab-case feature slug (`<feature>`) for the run. Write all artifacts directly in `<outputDirectory>/<feature>/`.

Create `<outputDirectory>/<feature>/<feature>.hld.md` from `ai-coding-toolkit/impl-design/generate/hld-doc-template.md`, substituting `<feature>` in the title and paths.

1. Follow `ai-coding-toolkit/common/hld/define/define+confirm-requirements.md` to fill and confirm `Requirements`, using `ai-coding-toolkit/impl-design/define/define-requirements.md` as the requirements-definition instructions.
2. Follow `ai-coding-toolkit/impl-design/generate/gen-design.md` to fill the HLD's `Design` section, generate and validate its Implementation Dataflow artifact, and write its manifest.

If information required to define or generate the design is unavailable and cannot be resolved from the request, confirmed behavior and scope, current code, or repository guidance, record what is missing in the HLD's `Clarification Questions` if created, preserve existing artifacts, and stop with `needs-input`. If an execution failure prevents completion, report it and stop with `execution-error`.

## Human Handoff

Link the HLD, Detailed Requirements, Implementation Dataflow, and manifest that were generated. Report generation and artifact validation status, any incomplete artifacts, and the stopping reason.

Hand off the design for human review. Do not implement application code or claim human approval of the generated design as part of this workflow.
