import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export const COLLISION_GROUP = {
  WORLD: 1 << 0,
  DYNAMIC_PROP: 1 << 1,
  PLAYER_AGENT: 1 << 2,
  TRIGGER_SENSOR: 1 << 3,
  CAMERA_BLOCKER: 1 << 4,
  PROJECTILE: 1 << 5,
  ALL: 0xffff,
} as const;

export function packInteractionGroups(membership: number, filter: number): number {
  return (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
}

export interface BoundDynamicBody {
  readonly id: string;
  readonly body: RAPIER.RigidBody;
  readonly object3D: THREE.Object3D;
  readonly spawnPos: THREE.Vector3;
  readonly spawnQuat: THREE.Quaternion;
  readonly prevPos: THREE.Vector3;
  readonly prevQuat: THREE.Quaternion;
  readonly currPos: THREE.Vector3;
  readonly currQuat: THREE.Quaternion;
}

export interface ImpactEvent {
  readonly handleA: number;
  readonly handleB: number;
  readonly magnitude: number;
  readonly point: THREE.Vector3;
  readonly normal: THREE.Vector3;
}

export interface PhysicsWorldOptions {
  readonly gravity?: { readonly x: number; readonly y: number; readonly z: number };
  readonly fixedDt?: number;
  readonly maxSubsteps?: number;
  readonly maxFrameDelta?: number;
  readonly minY?: number;
  readonly impactDebounceMs?: number;
  readonly onImpact?: (event: ImpactEvent) => void;
  readonly onSensorChange?: (handleA: number, handleB: number, started: boolean) => void;
}

// Pre-allocated scratch values — zero heap allocations inside frame loop.
const SCRATCH_POS = new THREE.Vector3();
const SCRATCH_QUAT = new THREE.Quaternion();
const SCRATCH_POINT = new THREE.Vector3();
const SCRATCH_NORMAL = new THREE.Vector3();

export class PhysicsWorldController {
  public readonly world: RAPIER.World;
  public readonly eventQueue: RAPIER.EventQueue;
  private readonly fixedDt: number;
  private readonly maxSubsteps: number;
  private readonly maxFrameDelta: number;
  private readonly minY: number;
  private readonly impactDebounceMs: number;
  private readonly onImpact?: (event: ImpactEvent) => void;
  private readonly onSensorChange?: (handleA: number, handleB: number, started: boolean) => void;
  private readonly dynamicBodies: BoundDynamicBody[] = [];
  private readonly pairCooldownMs = new Map<string, number>();
  private accumulator = 0;
  private disposed = false;

  private constructor(
    world: RAPIER.World,
    eventQueue: RAPIER.EventQueue,
    options: PhysicsWorldOptions,
  ) {
    this.world = world;
    this.eventQueue = eventQueue;
    this.fixedDt = options.fixedDt ?? 1 / 60;
    this.maxSubsteps = options.maxSubsteps ?? 4;
    this.maxFrameDelta = options.maxFrameDelta ?? 0.05;
    this.minY = options.minY ?? -100;
    this.impactDebounceMs = options.impactDebounceMs ?? 100;
    this.onImpact = options.onImpact;
    this.onSensorChange = options.onSensorChange;
    this.world.timestep = this.fixedDt;
  }

  /**
   * Async WASM initializer safe under React 18/19 StrictMode double-mounts.
   * Pass an AbortSignal canceled in effect cleanup to avoid leaking a World.
   */
  public static async create(
    options: PhysicsWorldOptions = {},
    signal?: AbortSignal,
  ): Promise<PhysicsWorldController | null> {
    await RAPIER.init();
    if (signal?.aborted) return null;
    const gravity = options.gravity ?? { x: 0, y: -9.81, z: 0 };
    const world = new RAPIER.World(gravity);
    const eventQueue = new RAPIER.EventQueue(true);
    return new PhysicsWorldController(world, eventQueue, options);
  }

  public registerDynamicBody(
    id: string,
    body: RAPIER.RigidBody,
    object3D: THREE.Object3D,
  ): BoundDynamicBody {
    const t = body.translation();
    const r = body.rotation();
    const entry: BoundDynamicBody = {
      id,
      body,
      object3D,
      spawnPos: new THREE.Vector3(t.x, t.y, t.z),
      spawnQuat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
      prevPos: new THREE.Vector3(t.x, t.y, t.z),
      prevQuat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
      currPos: new THREE.Vector3(t.x, t.y, t.z),
      currQuat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
    };
    this.dynamicBodies.push(entry);
    return entry;
  }

  /** Teleports a dynamic body cleanly without interpolation streak artifacts. */
  public snapBody(entry: BoundDynamicBody, position: THREE.Vector3, rotation: THREE.Quaternion): void {
    entry.body.setTranslation(position, true);
    entry.body.setRotation(rotation, true);
    entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    entry.prevPos.copy(position);
    entry.currPos.copy(position);
    entry.prevQuat.copy(rotation);
    entry.currQuat.copy(rotation);
    entry.object3D.position.copy(position);
    entry.object3D.quaternion.copy(rotation);
  }

  public step(rawDeltaSeconds: number, nowMs: number = performance.now()): void {
    if (this.disposed) return;
    const clampedDelta = Math.min(Math.max(rawDeltaSeconds, 0), this.maxFrameDelta);
    this.accumulator += clampedDelta;

    let substeps = 0;
    while (this.accumulator >= this.fixedDt && substeps < this.maxSubsteps) {
      this.snapshotPrevious();
      this.world.step(this.eventQueue);
      this.captureCurrentAndGuard();
      this.drainEvents(nowMs);
      this.accumulator -= this.fixedDt;
      substeps += 1;
    }

    if (substeps === this.maxSubsteps) {
      this.accumulator = 0;
    }

    const alpha = this.accumulator / this.fixedDt;
    for (let i = 0; i < this.dynamicBodies.length; i += 1) {
      const entry = this.dynamicBodies[i];
      SCRATCH_POS.lerpVectors(entry.prevPos, entry.currPos, alpha);
      SCRATCH_QUAT.slerpQuaternions(entry.prevQuat, entry.currQuat, alpha);
      entry.object3D.position.copy(SCRATCH_POS);
      entry.object3D.quaternion.copy(SCRATCH_QUAT);
    }
  }

  private snapshotPrevious(): void {
    for (let i = 0; i < this.dynamicBodies.length; i += 1) {
      const entry = this.dynamicBodies[i];
      entry.prevPos.copy(entry.currPos);
      entry.prevQuat.copy(entry.currQuat);
    }
  }

  private captureCurrentAndGuard(): void {
    for (let i = 0; i < this.dynamicBodies.length; i += 1) {
      const entry = this.dynamicBodies[i];
      const t = entry.body.translation();
      const r = entry.body.rotation();
      const valid =
        Number.isFinite(t.x) &&
        Number.isFinite(t.y) &&
        Number.isFinite(t.z) &&
        Number.isFinite(r.x) &&
        Number.isFinite(r.y) &&
        Number.isFinite(r.z) &&
        Number.isFinite(r.w) &&
        t.y >= this.minY;
      if (!valid) {
        this.snapBody(entry, entry.spawnPos, entry.spawnQuat);
        entry.body.sleep();
        continue;
      }
      entry.currPos.set(t.x, t.y, t.z);
      entry.currQuat.set(r.x, r.y, r.z, r.w);
    }
  }

  private drainEvents(nowMs: number): void {
    if (this.onSensorChange) {
      const cb = this.onSensorChange;
      this.eventQueue.drainCollisionEvents((handleA, handleB, started) => {
        cb(handleA, handleB, started);
      });
    }

    if (this.onImpact) {
      const cb = this.onImpact;
      this.eventQueue.drainContactForceEvents((event) => {
        const a = event.collider1();
        const b = event.collider2();
        const pairKey = a < b ? `${a}:${b}` : `${b}:${a}`;
        const last = this.pairCooldownMs.get(pairKey) ?? -Infinity;
        if (nowMs - last < this.impactDebounceMs) return;
        this.pairCooldownMs.set(pairKey, nowMs);

        const dir = event.maxForceDirection();
        SCRATCH_NORMAL.set(dir.x, dir.y, dir.z);
        SCRATCH_POINT.set(0, 0, 0);
        const colA = this.world.getCollider(a);
        if (colA) {
          const p = colA.translation();
          SCRATCH_POINT.set(p.x, p.y, p.z);
        }
        cb({
          handleA: a,
          handleB: b,
          magnitude: event.maxForceMagnitude(),
          point: SCRATCH_POINT,
          normal: SCRATCH_NORMAL,
        });
      });
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.dynamicBodies.length = 0;
    this.pairCooldownMs.clear();
    this.eventQueue.free();
    this.world.free();
  }
}
