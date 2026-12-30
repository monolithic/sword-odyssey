# Sword Odyssey (御剑太虚) — Agent Guidelines

- **Domain Glossary**: Always follow canonical terms in `CONTEXT.md`. Never use `_Avoid_` aliases in UI copy, docs, or comments.
- **Architectural Decisions**: Respect all accepted ADRs under `docs/adr/` (desktop WebGL2, Jolt WASM, 3D spline + shader world curvature, hover-surface physics, no-death momentum collision racing).
- **Verification Commands**:
  - Typecheck: `npm run typecheck`
  - Unit tests: `npm test`
  - Production build: `npm run build`
  - Preview: `npx vite preview --host --port 4174`
- **Visual Audit Workflow**: After visual or camera changes, capture full-resolution screenshots across all 5 acts (both Chase View and Blade View), list the weakest visual points worst-first, repair the top 3, and compare side-by-side before concluding.
