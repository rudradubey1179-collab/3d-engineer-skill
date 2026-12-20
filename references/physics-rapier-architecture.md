# Deterministic Rapier3D Physics & Collision Architecture

All physical motion—gravity, bounces, friction, doors, vehicles, debris,
sensors, and character controllers—runs through a deterministic WASM
physics engine (`@dimforge/rapier3d-compat` or `@react-three/rapier`), never
ad-hoc `mesh.position` hacks.

---

## 1. Fixed-Timestep Accumulator, Spike Clamp & Interpolation

```text
frameDelta = Math.min(rawDelta, 0.05)   // Tab-switch / GC spike clamp
accumulator += frameDelta
substeps = 0
while (accumulator >= FIXED_DT && substeps < MAX_SUBSTEPS):
  snapshotPrevTransforms()
  world.step(eventQueue)
  drainEvents()
  accumulator -= FIXED_DT
  substeps++
if (substeps === MAX_SUBSTEPS):
  accumulator = 0                       // Prevent spiral-of-death backlog
alpha = accumulator / FIXED_DT
interpolateVisuals(prev, curr, alpha)   // Zero allocations!
```

- **Timestep:** `FIXED_DT = 1 / 60` standard; `1 / 120` for high-speed
  projectiles, stiff springs, stacked machinery, or precision ragdolls.
- **Max Substeps:** Cap at `4` per rendered frame (prevents spiral-of-death on
  slow devices).
- **Double-Buffered Interpolation:** Keep pre-allocated `prevPos`/`prevQuat` and
  `currPos`/`currQuat` per dynamic rigid body (no `new THREE.*` per frame).
  Snap `prev = curr` immediately on spawn or teleport so meshes never streak
  across the world.
- **Continuous Collision Detection (CCD):** Call `setCcdEnabled(true)` on fast
  projectiles, small rolling objects, and thin dynamic panels to prevent
  tunneling.

---

## 2. Automatic `PhysicsAssetBinder` Contract

When loading a Blender-authored `.glb`, resolve physics strictly relative to
each logical rigid body's root world matrix:

1. Walk the scene graph to group `COL_BOX_*`, `COL_SPHERE_*`, `COL_CAPSULE_*`,
   `COL_CONVEX_*`, `COL_TRIMESH_*`, `SENSOR_*`, `PIVOT_*`, and `SOCKET_*`.
2. Compute **body-relative transforms**:
   `localMatrix = inverse(bodyRootWorldMatrix) * colliderWorldMatrix`
   Decompose into `(position, quaternion, scale)` using pre-allocated scratch
   objects. **Never** assume `collider.position` is already in body-local space
   when nested under intermediate Blender groups.
3. Read Blender `userData` extras (`bodyType`, `materialClass`, `density`,
   `friction`, `restitution`, `ccd`, `collisionGroup`).
4. Apply the **Body Type Safety Law:**
   - **Dynamic:** `Cuboid`, `Ball`, `Capsule`, `ConvexHull`, or compound
     combinations only. **NEVER** attach a concave `Trimesh` to a dynamic body.
   - **Fixed (Static):** Simplified `Trimesh`, `Heightfield`, or primitive
     colliders.
   - **Kinematic:** `kinematicPositionBased` (animated doors, elevators,
     platforms) or `kinematicVelocityBased` (conveyors, spinning turbines) so
     momentum transfers accurately to resting dynamic bodies.
5. **Handle `convexHull()` returning `null`:** Degenerate/coplanar vertex sets
   cause `RAPIER.ColliderDesc.convexHull(verts)` to return `null`. Check for
   `null`, log a clear warning with the node name, and fall back to a tight
   bounding-box cuboid (never crash with an uncaught null pointer).
6. **Hide & Dispose Visual Collider Buffers:** Set `mesh.visible = false`,
   remove it from the rendering subtree, and call `.dispose()` on its unused
   `BufferGeometry` and material so collider triangles consume zero GPU VRAM.

---

## 3. Physical Density, Friction & Restitution Reference

Prefer `colliderDesc.setDensity(kgPerM3)` so Rapier computes physically accurate
mass **and** inertia tensor from exact shape volume. Use `setMassProperties`
only when shifting center-of-mass (e.g., low-slung vehicles).

| Material Class | Density (`kg/m³`) | Friction | Restitution | Linear / Angular Damping |
| :--- | :---: | :---: | :---: | :---: |
| Softwood (pine) | `500` | `0.55` | `0.15` | `0.08 / 0.10` |
| Hardwood (oak) | `720` | `0.50` | `0.12` | `0.08 / 0.10` |
| Concrete / stone | `2400` | `0.85` | `0.08` | `0.05 / 0.08` |
| Brick / ceramic | `1900` | `0.75` | `0.10` | `0.05 / 0.08` |
| Steel / iron | `7850` | `0.40` | `0.30` | `0.05 / 0.06` |
| Aluminum | `2700` | `0.42` | `0.28` | `0.05 / 0.06` |
| Rubber (tire/ball) | `1100` | `0.95` | `0.65` | `0.06 / 0.08` |
| Glass | `2500` | `0.35` | `0.20` | `0.05 / 0.06` |
| Ice | `917` | `0.05` | `0.10` | `0.01 / 0.02` |

> Add mild damping (`0.05–0.15`) so resting stacks settle cleanly into sleep
> instead of micro-jittering forever.

---

## 4. Exact 32-Bit Collision Bitmask Math

Rapier3D packs **both** 16-bit membership and 16-bit filter masks into **one
unsigned 32-bit integer**:

```ts
export const COLLISION_GROUP = {
  WORLD:          1 << 0,
  DYNAMIC_PROP:   1 << 1,
  PLAYER_AGENT:   1 << 2,
  TRIGGER_SENSOR: 1 << 3,
  CAMERA_BLOCKER: 1 << 4,
  PROJECTILE:     1 << 5,
  ALL:            0xffff,
} as const;

export function packInteractionGroups(membership: number, filter: number): number {
  return (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
}
```

**Symmetry rule:** A collision between collider A and collider B fires **only**
when `(A.membership & B.filter) !== 0 && (B.membership & A.filter) !== 0`.
Document every pair in a matrix to prevent mysterious "ghost pass-through" bugs.

---

## 5. Mechanical Joints & Constraints

Anchor every joint directly to Blender `PIVOT_*` empties (using body-local
anchor coordinates derived via `inverse(bodyWorld) * pivotWorld`):

| Mechanism | Rapier Joint | Key Configuration |
| :--- | :--- | :--- |
| Hinged door / wheel / lever | `revolute` | Explicit axis (`Y` door, `X`/`Z` wheel), angle limits (`setLimits(min, max)`), optional motor with max torque |
| Piston / drawer / elevator rail | `prismatic` | Axis, translation limits (`min`, `max` in meters), velocity/position motor |
| Ball-socket / pendulum | `spherical` | Anchor points on both bodies; angular damping prevents infinite swinging |
| Suspension / damped cable | `spring` | Rest length (meters), stiffness (`N/m`), damping (`N·s/m`) |
| Welded / breakable mount | `fixed` | Monitor contact impulse to remove joint above fracture threshold |

---

## 6. Contact Events, Sensors & Instability Guards

1. **Event Queue Wiring:**
   - Construct `const eventQueue = new RAPIER.EventQueue(true)`.
   - Set `colliderDesc.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)`
     only on interactive bodies (not every static blade of grass).
   - Set `colliderDesc.setContactForceEventThreshold(minImpulse)` so micro-rest
     contacts do not flood JS callbacks.
   - Pass `eventQueue` into `world.step(eventQueue)` and drain with
     `drainCollisionEvents` / `drainContactForceEvents` each substep.
2. **Audio & VFX Debounce:** Key per `(bodyA, bodyB)` handle pair with a
   `100ms` cooldown so sliding objects do not machine-gun hundreds of impact
   sounds.
3. **NaN & Out-of-Bounds Guard:** After each substep, inspect dynamic body
   positions; if `!Number.isFinite(p.x + p.y + p.z)` or `p.y < -100`, reset the
   body to its last valid grounded transform, zero linear/angular velocity, and
   optionally sleep it.

---

## 7. Async WASM Init & React StrictMode Cleanup

In React 18/19 StrictMode, components mount, unmount, and remount immediately
in development. Failing to guard async `RAPIER.init()` leaks WASM `World`
instances or triggers Rust panics (`null pointer passed to rust` / `recursive
use of an object`):

```ts
let cancelled = false;
let world: RAPIER.World | null = null;
let eventQueue: RAPIER.EventQueue | null = null;

RAPIER.init().then(() => {
  if (cancelled) return;
  eventQueue = new RAPIER.EventQueue(true);
  world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // ... populate scene
});

return () => {
  cancelled = true;
  eventQueue?.free();
  world?.free();
  eventQueue = null;
  world = null;
};
```

Never invoke `world.step()` inside a `drain*` callback, and always `.free()`
both `EventQueue` and `World` on unmount.
