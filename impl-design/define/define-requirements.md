# Define Requirements

Read the feature context from chat, relevant code, and repository guidance.

Use the current code to understand existing behavior and constraints, not to choose an implementation. Preserve explicit requirements and decisions without adding design choices that the request does not require. The confirmed high-level requirements are the source of truth for the design; detailed requirements guide implementation after design handoff.

Use concise bullets for intended outcomes, behavior, scope, and constraints across all sections. Keep clarification questions equally concise.

## Define High Level Requirements

Replace `<high level requirements section>` under the HLD's `Requirements` section with the contents of `ai-coding-toolkit/impl-design/define/high-level-requirements-template.md`, preserving the template's heading levels. Fill its `Desired Behavior` and `Scope and Assumptions` subsections using the guidance below.

### Desired Behavior

- Describe intended outcomes, core use cases, and externally observable behavior.
- Do not mention existing behavior that should stay unchanged. Existing behavior not mentioned here is implicitly assumed to remain as is.

### Scope and Assumptions

- State what is beyond the scope of the design as it relates to the Desired Behavior.
- Identify related existing behaviors that are in scope for modification and those that must remain unchanged while realizing the Desired Behavior.
- State assumptions needed to interpret the Desired Behavior that the user did not explicitly provide. Keep assumptions independent of design choices, and ask the user to resolve any uncertainty that could materially change the behavior or scope.

## Define Detailed Requirements

Write `<outputDirectory>/<feature>/<feature>.detailed-requirements.md` and link to it from the `Detailed Requirements` subsection under `Requirements` in the HLD.

- Title the separate file `# <feature> Detailed Requirements`.
- Record explicit requirements for implementation after design handoff, such as UI controls, copy, formatting, validation rules, and error handling. Preserve requirements from the user request and supplied references.
- Group related requirements as needed. Preserve required details without repeating the higher-level sections or adding unspecified behavior or implementation choices.
- Write `None` when no detailed requirements are specified.

## Record Clarification Questions

- Record only unresolved questions about High Level Requirements in the HLD's top-level `Clarification Questions` section, as a numbered list. Write `None` when no questions remain.
