# 0001 Desktop WebGL2, Jolt WASM, and 128³ Volumetric Clouds

**Status**: accepted

We will build *Sword Odyssey* as a standalone desktop-first WebGL2 application (targeting 1080p at 60 fps with keyboard/mouse and gamepad), explicitly dropping WeChat/Douyin Mini-Game bundle and zero-WASM restrictions. We adopt Jolt Physics (WASM) for rigid/hover-surface simulation and pack collisions, alongside a 128³ half-resolution ray-marched volumetric cloud system for pass-through cloud banks and storm fronts.

## Considered Options

- **Keep mini-game portability (custom lightweight JS physics + billboard clouds)**: Preserves small bundle size (already achieved in sibling project `sword-cultivator`), but severely caps pack collision fidelity, high-density close foliage, post-processing, and real pass-through 3D clouds.
- **Desktop WebGL2 + Jolt WASM + 128³ volumetric clouds (chosen)**: Unlocks true physical rubbing/bumping among 12–16 high-speed racers and immersive volumetric cloud traversal without compromising visual ceiling.

## Consequences

- Mobile touch layouts and sub-6 MB asset budgets are out of scope for the initial release; `sword-cultivator` remains the lightweight cross-platform/mini-game build.
- Cold-start WASM initialization and shader compilation must be staged cleanly behind an immediate loading/title flow.
