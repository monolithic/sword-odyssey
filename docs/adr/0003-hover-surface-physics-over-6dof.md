# 0003 Hover-Surface Flight Physics over Free 6-DOF

**Status**: accepted

Player and AI cultivators use a Jolt-backed hover-surface flight model (spring-damped surface tracking at 0.4–1.2 m altitude with active jumping, cliff ballistic dives/glides, and banked wall-riding) rather than unconstrained 6-DOF aircraft flight.

## Considered Options

- **Unconstrained 6-DOF flight**: Allows flying arbitrarily high above terrain, which weakens ground-skimming speed sensation and makes dense pack racing and corner-apex jostling hard to read or balance.
- **Hover-surface flight + cliff air phases (chosen)**: Keeps vegetation, rocks, and rivals within 1–2 meters of the camera for intense speed perception while enabling dramatic cliff launches, cloud dives, and physical pack bumping.

## Consequences

- Every course segment must provide continuous collision surfaces (terrain ribbons, tunnel walls, cliff ramps) with clean parallel-transport normals so hover springs stay smooth across rapid pitch and roll transitions.
