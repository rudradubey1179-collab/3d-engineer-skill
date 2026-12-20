# Photorealistic Rendering, PBR & Post-Processing Specification

WebGL2 via Three.js (`r165+`) is the default production target, with a clear
progressive-enhancement path to WebGPU/TSL. Every lighting, color-space,
material, and post-processing decision must obey physical energy conservation.

---

## 1. Renderer & Color Pipeline (Zero Double Tone-Mapping)

| Setting | Standalone Renderer (no EffectComposer) | With `EffectComposer` + `<ToneMapping />` |
| :--- | :--- | :--- |
| `outputColorSpace` | `THREE.SRGBColorSpace` | `THREE.SRGBColorSpace` |
| `toneMapping` | `THREE.AgXToneMapping` (preferred) or `THREE.ACESFilmicToneMapping` | **`THREE.NoToneMapping`** (composer owns tone mapping!) |
| `toneMappingExposure` | `0.85–1.25` (default `1.0`) | Controlled on ToneMapping pass / exposure uniform |
| `antialias` | `true` | `false` (`EffectComposer multisampling={4}` owns MSAA) |
| `shadowMap.enabled` | `true` (`THREE.PCFSoftShadowMap`) | `true` (`THREE.PCFSoftShadowMap`) |
| `powerPreference` | `'high-performance'` | `'high-performance'` |
| `pixelRatio` | `Math.min(window.devicePixelRatio, 2)` | `Math.min(window.devicePixelRatio, 2)` |

> **Never double tone-map.** Applying `AgX` on both `WebGLRenderer` and
> `EffectComposer` crushes shadow contrast, desaturates highlights, and breaks
> HDR emissive bloom thresholds.

### WebGL Context Loss Recovery

Every manually created `THREE.WebGLRenderer` must attach listeners to its
canvas for `webglcontextlost` (`event.preventDefault()`, pause animation loop,
surface recovery UI) and `webglcontextrestored` (rebuild render targets/PMREM
if needed, resume loop).

---

## 2. Physically Based Lighting & Contact Grounding

1. **HDRI Image-Based Lighting (Mandatory):**
   - Load a 2K equirectangular `.hdr` or `.exr` using `RGBELoader` / `EXRLoader`.
   - Set `hdr.mapping = THREE.EquirectangularReflectionMapping`.
   - Pre-filter via `const pmrem = new THREE.PMREMGenerator(renderer)` and
     `pmrem.compileEquirectangularShader()`.
   - Assign `scene.environment = pmrem.fromEquirectangular(hdr).texture` and
     set `scene.environmentIntensity` (`0.7–1.2`; rotate with
     `scene.environmentRotation` on r162+).
   - Immediately call `hdr.dispose()` after generating the PMREM target, and
     dispose the `envRT` and `pmrem` on scene unmount.
2. **Primary Key `DirectionalLight` (Texel-Snapped Shadows):**
   - Resolution: `2048 × 2048` (never default `512 × 512`; avoid `4096 × 4096`
     on mobile/integrated GPUs unless required for hero stills).
   - Tightly fit orthographic frustum (`left/right/top/bottom`, `near/far`) to
     the active focus area.
   - **Kill shadow shimmering during camera motion:** Snap the light's target
     position in light-view space to integer multiples of
     `worldUnitsPerTexel = (frustumWidth) / shadowMapSize`.
   - Tune `shadow.bias = -0.0003` and `shadow.normalBias = 0.02–0.04` (adjust
     proportionally to frustum depth and object scale to prevent both shadow
     acne and detached "peter-panning").
3. **Fill & Indirect Bounce:**
   - Subtle `HemisphereLight` (`intensity: 0.2–0.4`) or Blender-baked HDR
     `lightMap` on `uv1` so occluded recesses hold sky/ground color bounce.
4. **Contact Grounding:**
   - Combine Blender-baked `aoMap` (`uv1`, `channel = 1`) with screen-space
     `N8AO` (`halfRes: true`).
   - For studio/product showcases using R3F `<ContactShadows>`, **always set
     `frames={1}`** (bake once) or trigger invalidation only when props move.
     Leaving default `frames={Infinity}` re-renders the entire scene from below
     every frame and destroys 60 FPS.

---

## 3. PBR Material & Texture Color-Space Contract

**Banned on physical real-world geometry:** `MeshBasicMaterial` (emissive
indicators/sky domes only), `MeshLambertMaterial`, `MeshPhongMaterial`, and
untextured flat color materials.

| Texture Slot | Required `colorSpace` | Typical Format / Compression | UV Channel |
| :--- | :--- | :--- | :--- |
| `map` (Base Color / Albedo) | `THREE.SRGBColorSpace` | KTX2 ETC1S or WebP | `uv` (`0`) |
| `emissiveMap` | `THREE.SRGBColorSpace` | KTX2 ETC1S or WebP | `uv` (`0`) |
| `normalMap` | `THREE.NoColorSpace` | KTX2 **UASTC** (never ETC1S!) | `uv` (`0`) |
| `roughnessMap` | `THREE.NoColorSpace` | KTX2 **UASTC** (ORM `G` channel) | `uv` (`0`) |
| `metalnessMap` | `THREE.NoColorSpace` | KTX2 **UASTC** (ORM `B` channel) | `uv` (`0`) |
| `aoMap` | `THREE.NoColorSpace` | KTX2 **UASTC** (ORM `R` channel or baked AO) | `uv1` (`1`) when baked |
| `lightMap` | `THREE.NoColorSpace` (linear HDR) | `.hdr` / `.exr` / RGBM | `uv1` (`1`) |
| `displacementMap` | `THREE.NoColorSpace` | PNG/EXR 16-bit or WebP | `uv` (`0`) |

- Set `texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())`
  on floors, ground planes, roads, walls, and grazing surfaces.
- Keep `texture.flipY = false` on glTF-loaded textures (handled by `GLTFLoader`).
- **Three.js r152+ UV rename:** Always reference `geometry.attributes.uv1`,
  never legacy `geometry.attributes.uv2`.

### `MeshPhysicalMaterial` Recipes & Performance Traps

| Surface Type | Key Parameters | Performance Note |
| :--- | :--- | :--- |
| Car paint / lacquer / ceramic | `clearcoat: 1.0`, `clearcoatRoughness: 0.04–0.12` | Cheap single extra specular lobe |
| Hero glass / liquid / crystal | `transmission: 0.9–1.0`, `ior: 1.5` (glass) / `1.33` (water), `thickness` in meters, `roughness: 0.02–0.08` | **Expensive:** triggers an extra full scene render pass! Cap `renderer.transmissionResolutionScale = 0.5` |
| Architectural window glazing | `transparent: true`, `opacity: 0.22–0.35`, `roughness: 0.05`, `ior: 1.5`, `envMapIntensity: 1.3`, `depthWrite: false` | Fast Fresnel-like glazing without extra transmission pass |
| Fabric / velvet / upholstery | `sheen: 0.6–1.0`, `sheenRoughness: 0.5–0.8`, `roughness: 0.85+`, `metalness: 0.0` | Cheap; always pair with woven normal map |
| Wet floors / puddles | Roughness-masked reflections (`MeshReflectorMaterial` at `0.5x` res) or local `CubeCamera` probe | Never use a 100% flat mirror floor |
| Foliage / grass cards | `alphaTest: 0.5`, `side: THREE.DoubleSide`, custom wind vertex displacement + matching `customDepthMaterial` | Never `transparent: true` on dense foliage (sorting artifacts + overdraw); `customDepthMaterial` keeps wind-swaying shadows aligned |
| Decals (bullet holes, tire marks, dirt) | `polygonOffset: true`, `polygonOffsetFactor: -1`, `polygonOffsetUnits: -1`, `depthWrite: false` | Prevents z-fighting |

---

## 4. Atmosphere & Post-Processing Stack

Configure `EffectComposer` with `frameBufferType={THREE.HalfFloatType}` and
`multisampling={4}` (drop to `multisampling={0}` + SMAA/FXAA only on
low-end mobile GPUs where MSAA renderbuffers exceed budget):

1. **Atmospheric Depth (Outdoor / Large Scenes):** `THREE.FogExp2` or height-fog
   shader color-matched to the HDRI horizon luminance.
2. **Screen-Space Ambient Occlusion (`N8AO`):** `halfRes: true`,
   `aoRadius: 0.5–1.0`, `intensity: 1.4–2.0`. Verify alpha/HalfFloat stability
   across desktop and mobile GPUs.
3. **Selective HDR Bloom:** `mipmapBlur: true`, `luminanceThreshold: 1.1`,
   `intensity: 0.3–0.55`. Only true HDR emissive materials
   (`emissiveIntensity > 1.5`, `toneMapped: false`) should cross the threshold;
   normal lit white walls must never bloom.
4. **Tone Mapping Pass:** Final color pass in `ToneMappingMode.AGX` (or
   `ACES_FILMIC`).
5. **Optical Finish:** Subtle `Vignette` (`offset: 0.35`, `darkness: 0.35–0.45`).
   Avoid heavy chromatic aberration, saturated lens flares, or film-grain noise
   unless artistically requested.

---

## 5. WebGPU / TSL Progressive Path (Three.js r165+)

- Keep **WebGL2** as the default baseline for maximum browser/driver coverage
  (especially Safari/older Android).
- When targeting **WebGPU** (`three/webgpu` + TSL `MeshStandardNodeMaterial` /
  `MeshPhysicalNodeMaterial`):
  - Guard feature detection via `navigator.gpu` and provide an automatic WebGL2
    fallback path.
  - Author custom procedural shaders in **TSL** rather than raw GLSL
    `onBeforeCompile` string patches so shaders compile cleanly across both
    WGSL and GLSL backends.
  - Note that `postprocessing` (`pmndrs`) EffectComposer targets WebGL2; use
    Three.js's built-in `PostProcessing` node pipeline for WebGPU paths.
