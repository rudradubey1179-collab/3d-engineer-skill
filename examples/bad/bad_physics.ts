// Synthetic intentionally flawed fixture for testing scripts/audit-3d-project.mjs.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export function initBadPhysics(geometry: THREE.BufferGeometry, delta: number, renderer: THREE.WebGLRenderer) {
  renderer.setPixelRatio(window.devicePixelRatio);
  const uv = geometry.attributes.uv2;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
  const col = RAPIER.ColliderDesc.trimesh(new Float32Array(9), new Uint32Array([0, 1, 2]));
  world.createCollider(col, body);
  world.step();
  const pmrem = new THREE.PMREMGenerator(renderer);
  void delta;
  void uv;
  void pmrem;
}
