# 0002 True 3D Arbitrary-Curvature Spline with Dynamic Shader World Curvature

**Status**: accepted

Course paths are authored on a true 3D arbitrary-curvature spline supporting steep dives (-55°), sharp cliff climbs (+65°), banked canyon walls (90°), and hollow-tree tunnels, while the overhead inverted-city/sky spectacle ("太虚穹顶") is driven by a dynamically weighted world-curvature vertex shader plus an inverted celestial skyline.

## Considered Options

- **True geometric O'Neill cylinder interior**: Produces physically exact inward-curved horizons, but constrains cliff drops, floating islands, and free vertical climbs to a single cylinder radius.
- **Uncurved natural 3D terrain only**: Maximizes realism, but sacrifices the signature upward-curving sky vertigo inspired by inverted-world downhill visuals.
- **Hybrid 3D spline + per-section shader world curvature (chosen)**: Delivers the inverted celestial vault where dramatic while smoothly dialing curvature down for vertical cliff ascents and floating-island underpasses.

## Consequences

- All world-space terrain, foliage, and prop shaders must include the shared curvature transform chunk so foreground geometry bends consistently with the skyline, while Jolt collision runs in unbent spline/world coordinates to keep physics stable.
