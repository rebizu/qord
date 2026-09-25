# General Code Style Principles

This document outlines general coding principles that apply across all languages
and frameworks used in this project.

## Readability

-   Code should be easy to read and understand by humans.
-   Avoid overly clever or obscure constructs.

## Consistency

-   Follow existing patterns in the codebase.
-   Maintain consistent formatting, naming, and structure.

## Simplicity

-   Prefer simple solutions over complex ones.
-   Break down complex problems into smaller, manageable parts.

## Maintainability

-   Write code that is easy to modify and extend.
-   Minimize dependencies and coupling.

## Documentation

-   Document *why* something is done, not just *what*.
-   Keep documentation up-to-date with code changes.

## Modularization (standing requirement, owner directive 2026-09-25)

- **Never accrete features into a monolithic file.** Before adding a
  feature to a file that already carries several concerns, split the file
  by concern first, then implement the feature in its own module.
- One module, one concern, one narrow typed surface. Cross-module access
  goes through the surface, not shared mutable state or shared canvases.
- Composition shells (entry points) stay thin: wiring only, no feature
  logic.
- Workspace packages stay framework-free and node-tested; pure math lives
  in packages, DOM/canvas/IO glue in the app layer.
- Rough guardrail: a source file drifting past ~500 lines or accumulating
  a second concern is due for a split.
