import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface RendererHandle {
  readonly renderer: THREE.WebGLRenderer;
  readonly pmrem: THREE.PMREMGenerator;
  dispose: () => void;
}

export interface CreateRendererOptions {
  readonly canvas: HTMLCanvasElement;
  readonly usePostProcessingToneMapping?: boolean;
  readonly exposure?: number;
  readonly onContextLost?: () => void;
  readonly onContextRestored?: () => void;
}

export function createProductionRenderer(options: CreateRendererOptions): RendererHandle {
  const usesComposer = options.usePostProcessingToneMapping ?? false;
  const renderer = new THREE.WebGLRenderer({
    canvas: options.canvas,
    antialias: !usesComposer,
    powerPreference: 'high-performance',
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Never double tone-map when EffectComposer owns the ToneMapping pass.
  renderer.toneMapping = usesComposer ? THREE.NoToneMapping : THREE.AgXToneMapping;
  renderer.toneMappingExposure = options.exposure ?? 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.transmissionResolutionScale = 0.5;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const handleLost = (event: Event) => {
    event.preventDefault();
    options.onContextLost?.();
  };
  const handleRestored = () => {
    options.onContextRestored?.();
  };

  options.canvas.addEventListener('webglcontextlost', handleLost, false);
  options.canvas.addEventListener('webglcontextrestored', handleRestored, false);

  return {
    renderer,
    pmrem,
    dispose() {
      options.canvas.removeEventListener('webglcontextlost', handleLost, false);
      options.canvas.removeEventListener('webglcontextrestored', handleRestored, false);
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

export async function loadHdriEnvironment(
  url: string,
  scene: THREE.Scene,
  pmrem: THREE.PMREMGenerator,
  intensity = 1.0,
): Promise<THREE.WebGLRenderTarget> {
  const loader = new RGBELoader();
  const hdrTexture = await loader.loadAsync(url);
  hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
  const envTarget = pmrem.fromEquirectangular(hdrTexture);
  hdrTexture.dispose();
  scene.environment = envTarget.texture;
  scene.environmentIntensity = intensity;
  return envTarget;
}

const SCRATCH_LIGHT_DIR = new THREE.Vector3();
const SCRATCH_RIGHT = new THREE.Vector3();
const SCRATCH_UP = new THREE.Vector3();
const SCRATCH_SNAPPED = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Updates key DirectionalLight while snapping its target to integer shadow-map
 * texel increments in light-view space to eliminate shadow-edge shimmering.
 */
export function updateTexelSnappedShadowLight(
  light: THREE.DirectionalLight,
  focusCenter: THREE.Vector3,
  sunDirectionNormalized: THREE.Vector3,
  shadowExtent = 20,
  distance = 40,
  mapSize = 2048,
): void {
  const cam = light.shadow.camera;
  cam.left = -shadowExtent;
  cam.right = shadowExtent;
  cam.top = shadowExtent;
  cam.bottom = -shadowExtent;
  cam.near = 1;
  cam.far = distance * 2.5;
  cam.updateProjectionMatrix();

  SCRATCH_LIGHT_DIR.copy(sunDirectionNormalized).normalize();
  SCRATCH_RIGHT.crossVectors(WORLD_UP, SCRATCH_LIGHT_DIR);
  if (SCRATCH_RIGHT.lengthSq() < 1e-6) SCRATCH_RIGHT.set(1, 0, 0);
  SCRATCH_RIGHT.normalize();
  SCRATCH_UP.crossVectors(SCRATCH_LIGHT_DIR, SCRATCH_RIGHT).normalize();

  const worldUnitsPerTexel = (shadowExtent * 2) / mapSize;
  const u = Math.round(focusCenter.dot(SCRATCH_RIGHT) / worldUnitsPerTexel) * worldUnitsPerTexel;
  const v = Math.round(focusCenter.dot(SCRATCH_UP) / worldUnitsPerTexel) * worldUnitsPerTexel;
  const w = focusCenter.dot(SCRATCH_LIGHT_DIR);

  SCRATCH_SNAPPED.set(0, 0, 0)
    .addScaledVector(SCRATCH_RIGHT, u)
    .addScaledVector(SCRATCH_UP, v)
    .addScaledVector(SCRATCH_LIGHT_DIR, w);

  light.target.position.copy(SCRATCH_SNAPPED);
  light.position.copy(SCRATCH_SNAPPED).addScaledVector(SCRATCH_LIGHT_DIR, distance);
  light.target.updateMatrixWorld();
}

export class AssetLoaderSingleton {
  private readonly gltfLoader: GLTFLoader;
  private readonly dracoLoader: DRACOLoader;
  private readonly ktx2Loader: KTX2Loader;
  private readonly cache = new Map<string, Promise<GLTF>>();

  public constructor(renderer: THREE.WebGLRenderer, decoderBase = '/assets/decoders') {
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath(`${decoderBase}/draco/`);

    this.ktx2Loader = new KTX2Loader();
    this.ktx2Loader.setTranscoderPath(`${decoderBase}/basis/`);
    this.ktx2Loader.detectSupport(renderer);

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);
  }

  public loadGltf(url: string): Promise<GLTF> {
    const existing = this.cache.get(url);
    if (existing) return existing;
    const pending = this.gltfLoader.loadAsync(url).catch((err) => {
      this.cache.delete(url);
      throw err;
    });
    this.cache.set(url, pending);
    return pending;
  }

  public dispose(): void {
    this.cache.clear();
    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();
  }
}

export function applyAnisotropy(
  root: THREE.Object3D,
  renderer: THREE.WebGLRenderer,
  maxCap = 8,
): void {
  const anisotropy = Math.min(maxCap, renderer.capabilities.getMaxAnisotropy());
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      const slots = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap];
      for (const tex of slots) {
        if (tex) tex.anisotropy = anisotropy;
      }
    }
  });
}

export function disposeSceneResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    geometries.add(obj.geometry);
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of list) {
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}
