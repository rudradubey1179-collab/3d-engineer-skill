# Performance Budgets, Instancing, Lifecycle & Profiling

Visual realism means nothing if frames stutter below 60 FPS (`16.6ms` budget)
or tabs crash from leaked GPU/WASM memory. Treat these ceilings as hard gates.

---

## 1. Hard Runtime Budgets

| Metric | Desktop Target | Mobile / Integrated Target | Failure Action |
| :--- | :---: | :---: | :--- |
| Frame time (p95) | `<= 16.6 ms` (60 FPS) | `<= 16.6 ms` (or locked 30 FPS fallback) | Profile GPU vs CPU bound before guessing |
| Draw calls / frame | `< 120` | `< 60` | Batch/instance repeated assets, merge static same-material chunks |
| Visible triangles | `< 1.2M` | `< 400K` | Decimate in Blender, add LODs, tighter frustum culling |
| Initial asset bundle | `< 25 MB` | `< 10 MB` | Draco + KTX2 + lazy-load secondary rooms/zones |
| Single `.glb` file | `< 10 MB` | `< 5 MB` | Split zones, cap textures at `2048` hero / `1024` secondary |
| Dynamic rigid bodies | `< 250` active | `< 80` active | Enable sleeping, simplify compound colliders |
| Per-frame JS allocations | `0` `new THREE.*` | `0` `new THREE.*` | Hoist module-level scratch objects |
| `setState` in loop | `0` | `0` | DOM refs / Zustand transient subscriptions |

---

## 2. Singleton Compressed Loader Infrastructure

Initialize `DRACOLoader`, `KTX2Loader`, and `MeshoptDecoder` **once** globally
and share them across all asset loads:

- Ship decoders locally inside `/public/assets/decoders/draco/` and
  `/public/assets/decoders/basis/` — never depend on third-party CDNs that fail
  offline or violate strict CSP rules.
- Call `ktx2Loader.detectSupport(renderer)` exactly once after creating the
  renderer.
- Dispose loader workers only at full application teardown (never after each
  individual `.glb` load).
- Cache in-flight `Promise<GLTF>` by URL so concurrent requests share a single
  fetch and parse; clone scene graphs (`SkeletonUtils.clone` for skinned rigs)
  while reusing shared GPU geometries and materials.

---

## 3. Instancing, Batching & LOD Strategy

1. **`THREE.InstancedMesh`:** Mandatory whenever an identical mesh/material
   appears **`> 10` times** (trees, rocks, chairs, bolts, lamps, bricks, grass).
   - Call `instancedMesh.computeBoundingBox()` / `computeBoundingSphere()` after
     updating instance matrices so frustum culling neither clips visible
     instances nor renders off-screen clusters unnecessarily.
   - Use `instanceColor` or vertex attributes for subtle hue/scale variation so
     repeated objects never look cloned.
2. **`THREE.BatchedMesh` (Three.js r159+):** Ideal for **heterogeneous** static
   geometries sharing one material atlas—reduces hundreds of distinct props to
   a single multi-draw call with per-instance frustum culling.
3. **`THREE.LOD`:** Author 3 levels in Blender (`LOD0` 100%, `LOD1` ~45%,
   `LOD2` ~15%) for large hero foliage, architecture, and props spanning deep
   sightlines.
4. **Adaptive Quality Scaling:** Monitor a rolling frame-time window; if p95
   exceeds `20ms` for 2 seconds, step down DPR (`2 -> 1.5 -> 1.0`), AO
   resolution, or shadow distance before disabling shadows entirely.

---

## 4. Strict GPU & WASM Disposal Checklist

Call on unmount, route transition, or hot-swap teardown:

- Traverse scene graph:
  - `mesh.geometry?.dispose()` (skip if shared cached asset owned by pool)
  - For each material (single or array):
    - Dispose every texture slot (`map`, `normalMap`, `roughnessMap`,
      `metalnessMap`, `aoMap`, `lightMap`, `emissiveMap`, `displacementMap`,
      `alphaMap`, `envMap`) unless owned by a shared cache
    - `material.dispose()`
- Dispose scene-level GPU objects:
  - `scene.environment?.dispose()` (if created via `PMREMGenerator`)
  - `pmremGenerator.dispose()`
  - `effectComposer.dispose()`
  - All standalone `WebGLRenderTarget` instances
  - `controls.dispose()`
  - `renderer.dispose()` (and remove `webglcontextlost`/`restored` listeners)
- Free WASM physics memory:
  - `eventQueue.free()`
  - `world.free()`
  - Remove event listeners and abort pending asset `AbortController`s.

---

## 5. Profiling Verification Workflow

1. Check `renderer.info.render.calls`, `triangles`, `renderer.info.memory.geometries`,
   and `renderer.info.memory.textures` after load **and** after mounting/unmounting
   twice (counts must return to baseline — proving zero leaks!).
2. Record a 5-second Chrome DevTools Performance trace to verify zero repeating
   minor GC sawtooth spikes during camera motion.
3. Inspect draw-pass breakdown (shadow map, N8AO, transmission, bloom, tone map)
   using Spector.js when frame time exceeds `16.6ms`.
