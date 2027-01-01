# Sword Odyssey (御剑太虚) — Agent Guidelines

- **Domain Glossary**: Always follow canonical terms in `CONTEXT.md`. Never use `_Avoid_` aliases in UI copy, docs, or comments.
- **Architectural Decisions**: Respect all accepted ADRs under `docs/adr/` (desktop WebGL2, Jolt WASM, 3D spline + shader world curvature, hover-surface physics, no-death momentum collision racing).
- **Verification Commands**:
  - Typecheck: `npm run typecheck`
  - Unit tests: `npm test`
  - Production build: `npm run build`
  - Preview: `npx vite preview --host --port 4174`
- **Visual Audit Workflow**: Follow the `3d-scene-directing` skill (human playbook: `../3D 场景导演工作流.md`) for Taste Lock, Physical Briefs (zero shader/code recipes in scene briefs), and regression control:
  1. **Per-Pass Archive & Render Sanity**: Capture full-resolution headless screenshots across all acts (both Chase View and Blade View) from deterministic track progress points, archiving each pass in a separate versioned folder (never overwrite prior passes). On frame 1, verify core render features (shadows, triplanar terrain, volumetric clouds, tone mapping) and frame-time budget are genuinely active.
  2. **Staged Gates**: Validate bare-proportion/framing changes before heavy shading, check normal-speed motion playback when modifying camera/particles/speed feel (stills lie about motion), and inspect tight close-up hero crops on key surfaces (cliffs, water, chains, ark deck).
  3. **Five-Axis Critique & Protect List**: Rank defects worst-first across Architecture/Form, Ecology/Ground, Weathering/Anti-Uniformity, Lighting/Contrast, and Cinematography/Motion. Before repairing the top 3, write an explicit **Protect List** of working visual elements to keep untouched.
  4. **Locked-Camera Diff & Dedicated Asset Pass**: When fixing a single plastic/CG asset class, freeze camera, lighting, atmosphere, and audio for a dedicated asset pass. Always verify repairs via locked-camera side-by-side comparison against the previous best pass before concluding.
