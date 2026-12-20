import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {
  COLLISION_GROUP,
  type PhysicsWorldController,
  packInteractionGroups,
} from './physics-world';

interface MaterialPreset {
  readonly density: number;
  readonly friction: number;
  readonly restitution: number;
  readonly linearDamping: number;
  readonly angularDamping: number;
}

const MATERIAL_PRESETS: Record<string, MaterialPreset> = {
  softwood_pine: { density: 500, friction: 0.55, restitution: 0.15, linearDamping: 0.08, angularDamping: 0.10 },
  hardwood_oak: { density: 720, friction: 0.50, restitution: 0.12, linearDamping: 0.08, angularDamping: 0.10 },
  concrete: { density: 2400, friction: 0.85, restitution: 0.08, linearDamping: 0.05, angularDamping: 0.08 },
  steel: { density: 7850, friction: 0.40, restitution: 0.30, linearDamping: 0.05, angularDamping: 0.06 },
  rubber: { density: 1100, friction: 0.95, restitution: 0.65, linearDamping: 0.06, angularDamping: 0.08 },
  glass: { density: 2500, friction: 0.35, restitution: 0.20, linearDamping: 0.05, angularDamping: 0.06 },
};

const COL_PREFIX_RE = /^(COL|SENSOR)_(BOX|SPHERE|CAPSULE|CONVEX|TRIMESH)_(.+)$/;
const ANCHOR_PREFIX_RE = /^(PIVOT|SOCKET)_(.+)$/;

const SCRATCH_INV_ROOT = new THREE.Matrix4();
const SCRATCH_REL = new THREE.Matrix4();
const SCRATCH_POS = new THREE.Vector3();
const SCRATCH_QUAT = new THREE.Quaternion();
const SCRATCH_SCALE = new THREE.Vector3();
const SCRATCH_SIZE = new THREE.Vector3();
const SCRATCH_CENTER = new THREE.Vector3();
const SCRATCH_OFFSET = new THREE.Vector3();

export interface BoundAssetResult {
  readonly body: RAPIER.RigidBody;
  readonly colliders: RAPIER.Collider[];
  readonly pivots: Map<string, THREE.Vector3>;
  readonly sockets: Map<string, THREE.Object3D>;
}

function resolveBodyType(raw: unknown): 'fixed' | 'dynamic' | 'kinematicPosition' | 'kinematicVelocity' {
  if (raw === 'dynamic' || raw === 'kinematicPosition' || raw === 'kinematicVelocity') return raw;
  return 'fixed';
}

function resolveGroupMask(groupName: unknown, isSensor: boolean): number {
  if (isSensor) {
    return packInteractionGroups(
      COLLISION_GROUP.TRIGGER_SENSOR,
      COLLISION_GROUP.PLAYER_AGENT | COLLISION_GROUP.DYNAMIC_PROP,
    );
  }
  switch (groupName) {
    case 'WORLD':
      return packInteractionGroups(
        COLLISION_GROUP.WORLD | COLLISION_GROUP.CAMERA_BLOCKER,
        COLLISION_GROUP.ALL,
      );
    case 'PROJECTILE':
      return packInteractionGroups(
        COLLISION_GROUP.PROJECTILE,
        COLLISION_GROUP.WORLD | COLLISION_GROUP.DYNAMIC_PROP | COLLISION_GROUP.PLAYER_AGENT,
      );
    default:
      return packInteractionGroups(COLLISION_GROUP.DYNAMIC_PROP, COLLISION_GROUP.ALL);
  }
}

function extractLocalBounds(mesh: THREE.Mesh, outCenter: THREE.Vector3, outSize: THREE.Vector3): void {
  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox;
  if (!box) {
    outCenter.set(0, 0, 0);
    outSize.set(0.5, 0.5, 0.5);
    return;
  }
  box.getCenter(outCenter);
  box.getSize(outSize);
}

function buildColliderDesc(
  shape: string,
  mesh: THREE.Mesh,
  bodyType: 'fixed' | 'dynamic' | 'kinematicPosition' | 'kinematicVelocity',
  scale: THREE.Vector3,
): RAPIER.ColliderDesc {
  extractLocalBounds(mesh, SCRATCH_CENTER, SCRATCH_SIZE);
  const hx = Math.max(0.005, SCRATCH_SIZE.x * Math.abs(scale.x) * 0.5);
  const hy = Math.max(0.005, SCRATCH_SIZE.y * Math.abs(scale.y) * 0.5);
  const hz = Math.max(0.005, SCRATCH_SIZE.z * Math.abs(scale.z) * 0.5);

  if (shape === 'SPHERE') {
    return RAPIER.ColliderDesc.ball(Math.max(hx, hy, hz));
  }
  if (shape === 'CAPSULE') {
    const radius = Math.max(hx, hz);
    const halfHeight = Math.max(0.005, hy - radius);
    return RAPIER.ColliderDesc.capsule(halfHeight, radius);
  }
  if (shape === 'CONVEX') {
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (pos && pos.count >= 4) {
      const scaled = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i += 1) {
        scaled[i * 3] = pos.getX(i) * scale.x;
        scaled[i * 3 + 1] = pos.getY(i) * scale.y;
        scaled[i * 3 + 2] = pos.getZ(i) * scale.z;
      }
      const hull = RAPIER.ColliderDesc.convexHull(scaled);
      if (hull) return hull;
    }
    console.warn(`[PhysicsAssetBinder] Degenerate convex hull on "${mesh.name}"; falling back to cuboid.`);
    return RAPIER.ColliderDesc.cuboid(hx, hy, hz);
  }
  if (shape === 'TRIMESH') {
    if (bodyType !== 'fixed') {
      throw new Error(
        `[PhysicsAssetBinder] Illegal COL_TRIMESH "${mesh.name}" on non-fixed bodyType="${bodyType}". Use COL_CONVEX_* or compound primitives.`,
      );
    }
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const vertices = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i += 1) {
      vertices[i * 3] = pos.getX(i) * scale.x;
      vertices[i * 3 + 1] = pos.getY(i) * scale.y;
      vertices[i * 3 + 2] = pos.getZ(i) * scale.z;
    }
    const indexAttr = mesh.geometry.index;
    const indices = indexAttr
      ? Uint32Array.from(indexAttr.array)
      : Uint32Array.from({ length: pos.count }, (_, idx) => idx);
    return RAPIER.ColliderDesc.trimesh(vertices, indices);
  }
  return RAPIER.ColliderDesc.cuboid(hx, hy, hz);
}

function disposeHiddenColliderMesh(mesh: THREE.Mesh): void {
  mesh.visible = false;
  mesh.geometry.dispose();
  if (Array.isArray(mesh.material)) {
    for (const mat of mesh.material) mat.dispose();
  } else {
    mesh.material.dispose();
  }
  mesh.parent?.remove(mesh);
}

export function bindPhysicsAsset(
  physics: PhysicsWorldController,
  root: THREE.Object3D,
  contactForceThreshold = 1.5,
): BoundAssetResult {
  root.updateMatrixWorld(true);
  SCRATCH_INV_ROOT.copy(root.matrixWorld).invert();

  const extras = root.userData ?? {};
  const bodyType = resolveBodyType(extras.bodyType);
  const preset = MATERIAL_PRESETS[String(extras.materialClass)] ?? MATERIAL_PRESETS.hardwood_oak;

  root.getWorldPosition(SCRATCH_POS);
  root.getWorldQuaternion(SCRATCH_QUAT);

  const bodyDesc =
    bodyType === 'dynamic'
      ? RAPIER.RigidBodyDesc.dynamic()
      : bodyType === 'kinematicPosition'
        ? RAPIER.RigidBodyDesc.kinematicPositionBased()
        : bodyType === 'kinematicVelocity'
          ? RAPIER.RigidBodyDesc.kinematicVelocityBased()
          : RAPIER.RigidBodyDesc.fixed();

  bodyDesc
    .setTranslation(SCRATCH_POS.x, SCRATCH_POS.y, SCRATCH_POS.z)
    .setRotation({ x: SCRATCH_QUAT.x, y: SCRATCH_QUAT.y, z: SCRATCH_QUAT.z, w: SCRATCH_QUAT.w })
    .setLinearDamping(preset.linearDamping)
    .setAngularDamping(preset.angularDamping);

  if (extras.ccd === true && bodyType === 'dynamic') {
    bodyDesc.setCcdEnabled(true);
  }

  const body = physics.world.createRigidBody(bodyDesc);
  const colliders: RAPIER.Collider[] = [];
  const pivots = new Map<string, THREE.Vector3>();
  const sockets = new Map<string, THREE.Object3D>();
  const meshesToStrip: THREE.Mesh[] = [];

  root.traverse((node) => {
    const anchorMatch = ANCHOR_PREFIX_RE.exec(node.name);
    if (anchorMatch) {
      SCRATCH_REL.multiplyMatrices(SCRATCH_INV_ROOT, node.matrixWorld);
      SCRATCH_REL.decompose(SCRATCH_POS, SCRATCH_QUAT, SCRATCH_SCALE);
      if (anchorMatch[1] === 'PIVOT') {
        pivots.set(anchorMatch[2], SCRATCH_POS.clone());
      } else {
        sockets.set(anchorMatch[2], node);
      }
      return;
    }

    const colMatch = COL_PREFIX_RE.exec(node.name);
    if (!colMatch || !(node instanceof THREE.Mesh)) return;

    const isSensor = colMatch[1] === 'SENSOR';
    const shape = colMatch[2];
    SCRATCH_REL.multiplyMatrices(SCRATCH_INV_ROOT, node.matrixWorld);
    SCRATCH_REL.decompose(SCRATCH_POS, SCRATCH_QUAT, SCRATCH_SCALE);

    const colDesc = buildColliderDesc(shape, node, bodyType, SCRATCH_SCALE);
    const usesBoundsCenter = shape === 'BOX' || shape === 'SPHERE' || shape === 'CAPSULE';
    if (usesBoundsCenter) {
      SCRATCH_OFFSET.copy(SCRATCH_CENTER).multiply(SCRATCH_SCALE).applyQuaternion(SCRATCH_QUAT);
    } else {
      SCRATCH_OFFSET.set(0, 0, 0);
    }
    colDesc
      .setTranslation(
        SCRATCH_POS.x + SCRATCH_OFFSET.x,
        SCRATCH_POS.y + SCRATCH_OFFSET.y,
        SCRATCH_POS.z + SCRATCH_OFFSET.z,
      )
      .setRotation({ x: SCRATCH_QUAT.x, y: SCRATCH_QUAT.y, z: SCRATCH_QUAT.z, w: SCRATCH_QUAT.w })
      .setSensor(isSensor)
      .setFriction(typeof extras.friction === 'number' ? extras.friction : preset.friction)
      .setRestitution(typeof extras.restitution === 'number' ? extras.restitution : preset.restitution)
      .setDensity(typeof extras.density === 'number' ? extras.density : preset.density)
      .setCollisionGroups(resolveGroupMask(extras.collisionGroup, isSensor));

    if (isSensor) {
      colDesc.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    } else if (bodyType === 'dynamic') {
      colDesc
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(contactForceThreshold);
    }

    colliders.push(physics.world.createCollider(colDesc, body));
    meshesToStrip.push(node);
  });

  for (const mesh of meshesToStrip) {
    disposeHiddenColliderMesh(mesh);
  }

  if (bodyType === 'dynamic') {
    physics.registerDynamicBody(root.name || 'dynamic_body', body, root);
  }

  return { body, colliders, pivots, sockets };
}
