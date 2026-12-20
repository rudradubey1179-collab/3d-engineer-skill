# Adaptive Camera Rigs, Spatial Web Audio & Zero-Rerender UI

Great visuals and physics fall flat if the camera clips through walls, audio
spams on contact jitter, or React re-renders the entire HUD 60 times a second.

---

## 1. Camera Rig Selection Matrix

Match the rig strictly to the project type:

| Project Type | Recommended Rig | Mandatory Safeguards |
| :--- | :--- | :--- |
| Product / Architecture Showcase | Damped `OrbitControls` | `enableDamping`, `dampingFactor: 0.06–0.08`, `minPolarAngle`/`maxPolarAngle` (prevent going underground, e.g. `<= Math.PI / 2 - 0.04`), `minDistance`/`maxDistance`, optional smooth camera-spline presets that immediately yield to user drag |
| Third-Person / Interactive World | Critically damped spring-follow rig | Cast ray or sphere shapecast from pivot to desired camera position against `WORLD | CAMERA_BLOCKER`; pull forward with `0.15m` wall margin on hit; smooth push-in (fast) and pull-out (damped) |
| First-Person / Architectural Walkthrough | `Rapier KinematicCharacterController` | Capsule (`radius = 0.3m`, `halfHeight = 0.6m`, standing eye offset `1.65m`), `enableAutostep(0.32, 0.25, true)`, `enableSnapToGround(0.3)`, `setMaxSlopeClimbAngle(45°)`, `setMinSlopeSlideAngle(30°)`, `applyImpulseToDynamicBodies(true)`, damped head-bob (toggleable for accessibility) |
| Scientific / Mechanical Inspection | CAD-style damped Orbit + orthographic toggle | Fit frustum cleanly to bounding box; preserve focus target when swapping views |

> **Field of View:** Use natural vertical FOV (`38°–48°` for product/arch
> showcases, `55°–68°` for interactive first/third-person worlds). Wide
> `90°+` FOVs distort perspective and make scenes look miniature/synthetic.

---

## 2. Spatial Web Audio Foley

1. **Gesture Unlock:** Never assume `AudioContext` starts running. Create
   lazily (or call `ctx.resume()`) inside the first pointer/key gesture handler.
2. **Physics-Driven Impact Scaling:**
   - Map normalized contact impulse (`clamp((impulse - threshold) / maxImpulse, 0, 1)`)
     to gain curve (`Math.pow(intensity, 1.35)`) and slight pitch jitter
     (`0.94–1.06`) plus low-pass cutoff so soft taps sound dull and hard impacts
     sound crisp.
   - Route through `PannerNode` (`panningModel: 'HRTF'`, inverse distance rolloff)
     synchronized to camera listener orientation (`listener.forward*`, `up*`).
3. **Debounce & Voice Cap:**
   - Track last play timestamp per `(colliderA, colliderB)` pair with a `100ms`
     debounce.
   - Cap concurrent one-shot voices (e.g., `max 12`) to prevent clipping when a
     pile collapses.
4. **Continuous Sliding / Rolling:** Drive a looping filtered noise/grain source
   from relative tangential velocity (`speed > 0.15 m/s`); smoothly ramp gain
   to `0` when bodies stop or separate.
5. **Material Pair Matrix:** Map Blender `materialClass` extras (e.g.,
   `wood_on_concrete`, `steel_on_steel`, `rubber_on_stone`) to distinct foley
   banks under `/public/assets/audio/`.

---

## 3. Zero-Rerender UI / HUD Architecture

React reconciliation inside a 60 FPS loop guarantees frame-time spikes:

- **BANNED:** Calling `setState()`, Redux `dispatch()`, or reactive store
  writes inside `requestAnimationFrame` / `useFrame`.
- **Use instead:**
  1. **Direct DOM Refs:** Mutate `fpsRef.current.textContent`,
     `speedBarRef.current.style.transform = ...` directly on throttled intervals
     (e.g., `10–15 Hz` for numeric text, `60 Hz` only for GPU-composited
     `transform`/`opacity`).
  2. **Transient Store Subscriptions:** With Zustand, call
     `useSimStore.subscribe(selector, callback)` inside `useEffect` (no React
     re-render) or read `useSimStore.getState()` inside `useFrame`.
  3. **2D `<canvas>` Overlays:** Render dense telemetry graphs, radar/minimaps,
     or oscilloscope traces on a separate 2D canvas layer.
- **Accessibility & Controls:** Always support `prefers-reduced-motion` (disable
  head-bob / camera shake), crisp keyboard navigation, and a mute toggle.
