/**
 * Original SAVO 3D proximity-repulsion sphere physics engine powered by Rapier3D.
 *
 * Interaction & physics model:
 * - Zero-gravity Rapier3D world: gravity = (0, 0, 0)
 * - Dynamic RigidBody per sphere: linearDamping, angularDamping, friction, crisp restitution
 * - Primary BallCollider(scale) + offset CylinderCollider bumper driving organic 3D tumbling
 * - Anisotropic centralizing return impulse relative to a configurable anchor cluster point
 * - Kinematic pointer BallCollider smoothly lerped toward active mouse/touch coordinates
 *   plus a radial proximity force-field impulse for natural hover parting
 * - Soft viewport containment impulse so spheres can scatter widely across the viewport
 *   without ever disappearing permanently off-screen
 */

import RAPIER from '@dimforge/rapier3d-compat';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface MoncyViewportBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ?: number;
  maxZ?: number;
}

export interface MoncySphereInit {
  scale: number;
  position: [number, number, number];
  rotation?: [number, number, number, number];
  /** Optional relative offset from anchor used when homeBias > 0 to keep outer logos visible at rest */
  homeOffset?: [number, number, number];
}

export interface MoncySphereBodyState {
  translation: Vec3Like;
  rotation: { x: number; y: number; z: number; w: number };
}

export interface MoncySphereVelocityState {
  linvel: Vec3Like;
  angvel: Vec3Like;
}

export interface MoncyPhysicsOptions {
  pointerRadius?: number;
  pointerLerp?: number;
  anchor?: Vec3Like;
  bounds?: MoncyViewportBounds | null;
  forceFieldRadius?: number;
  forceFieldStrength?: number;
  wakeStrength?: number;
  homeBias?: number;
  linearDamping?: number;
  angularDamping?: number;
  restitution?: number;
  friction?: number;
  useMassNormalizedImpulse?: boolean;
  returnStrength?: number;
  maxLinearSpeed?: number;
  maxAngularSpeed?: number;
  containmentStrength?: number;
}

export interface MoncySpherePhysicsInstance {
  step: (deltaSec: number, impulseScale?: number) => void;
  setPointerTarget: (x: number, y: number, z?: number) => void;
  parkPointer: () => void;
  isPointerActive: () => boolean;
  getPointerPosition: () => Vec3Like;
  setAnchor: (x: number, y: number, z: number) => void;
  getAnchor: () => Vec3Like;
  setBounds: (bounds: MoncyViewportBounds | null) => void;
  getBodyState: (index: number) => MoncySphereBodyState | null;
  getBodyVelocity: (index: number) => MoncySphereVelocityState | null;
  setBodyRotation: (
    index: number,
    rotation: { x: number; y: number; z: number; w: number },
  ) => void;
  resetBodies: (spheres: MoncySphereInit[]) => void;
  dispose: () => void;
}

export const MONCY_PHYSICS_CONSTANTS = {
  GRAVITY: { x: 0, y: 0, z: 0 },
  LINEAR_DAMPING: 0.75,
  ANGULAR_DAMPING: 0.15,
  FRICTION: 0.2,
  RESTITUTION: 0.28,
  IMPULSE_X: -50,
  IMPULSE_Y: -150,
  IMPULSE_Z: -50,
  MAX_DELTA: 0.1,
  POINTER_LERP: 0.2,
  POINTER_RADIUS: 2,
  POINTER_PARK: { x: 100, y: 100, z: 100 },
  FORCE_FIELD_RADIUS: 0.9,
  FORCE_FIELD_STRENGTH: 0,
  WAKE_STRENGTH: 0,
  HOME_BIAS: 0,
  CONTAINMENT_STRENGTH: 26,
  MAX_LINEAR_SPEED: 16,
  MAX_ANGULAR_SPEED: 9,
  // 90° X rotation quaternion matching [Math.PI / 2, 0, 0]
  CYLINDER_ROTATION: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 },
} as const;

let rapierInitPromise: Promise<void> | null = null;

function ensureRapierInitialized(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().catch((err) => {
      rapierInitPromise = null;
      throw err;
    });
  }
  return rapierInitPromise;
}

/**
 * Computes the anisotropic centralizing return impulse vector relative to origin (or anchor offset).
 * Exported as a pure helper so physics behavior can be unit-tested independently.
 */
export function computeMoncyReturnImpulse(
  tx: number,
  ty: number,
  tz: number,
  scale: number,
  deltaSec: number,
  impulseScale = 1,
): Vec3Like {
  const dt = Math.min(MONCY_PHYSICS_CONSTANTS.MAX_DELTA, Math.max(0, deltaSec));
  const lenSq = tx * tx + ty * ty + tz * tz;
  if (lenSq < 1e-6) {
    return { x: 0, y: 0, z: 0 };
  }
  const invLen = 1 / Math.sqrt(lenSq);
  const nx = tx * invLen;
  const ny = ty * invLen;
  const nz = tz * invLen;
  const k = dt * scale * impulseScale;

  return {
    x: nx * MONCY_PHYSICS_CONSTANTS.IMPULSE_X * k,
    y: ny * MONCY_PHYSICS_CONSTANTS.IMPULSE_Y * k,
    z: nz * MONCY_PHYSICS_CONSTANTS.IMPULSE_Z * k,
  };
}

/**
 * Computes a smooth radial force-field impulse pushing a sphere away from an active pointer.
 * Quadratic falloff keeps nearby spheres lively while distant spheres stay undisturbed.
 */
export function computeProximityRepulsionImpulse(
  bodyX: number,
  bodyY: number,
  bodyZ: number,
  pointerX: number,
  pointerY: number,
  pointerZ: number,
  sphereRadius: number,
  forceRadius: number,
  strength: number,
  deltaSec: number,
  mass = 1,
  pointerVelX = 0,
  pointerVelY = 0,
  wakeStrength = 0,
): Vec3Like {
  if ((strength <= 0 && wakeStrength <= 0) || forceRadius <= 0 || deltaSec <= 0) {
    return { x: 0, y: 0, z: 0 };
  }
  const dx = bodyX - pointerX;
  const dy = bodyY - pointerY;
  const dz = (bodyZ - pointerZ) * 0.55;
  const distSq = dx * dx + dy * dy + dz * dz;
  const effectiveRadius = Math.max(0.1, forceRadius + sphereRadius);
  if (distSq >= effectiveRadius * effectiveRadius) {
    return { x: 0, y: 0, z: 0 };
  }

  const dist = Math.sqrt(distSq);
  let nx = 1;
  let ny = 0;
  let nz = 0;
  if (dist > 1e-4) {
    nx = dx / dist;
    ny = dy / dist;
    nz = dz / dist;
  }

  const t = 1 - dist / effectiveRadius;
  const falloff = t * t * (0.45 + 0.55 * t);
  const dt = Math.min(MONCY_PHYSICS_CONSTANTS.MAX_DELTA, Math.max(0, deltaSec));
  const mag = strength * falloff * mass * dt;
  const wakeFactor = wakeStrength * falloff * mass;

  return {
    x: nx * mag + pointerVelX * wakeFactor,
    y: ny * mag + pointerVelY * wakeFactor,
    z: nz * mag * 0.45,
  };
}

/**
 * Computes a soft inward containment impulse when a sphere reaches or crosses viewport edges.
 * Ensures spheres can scatter freely across the viewport while never vanishing off-screen.
 */
export function computeViewportContainmentImpulse(
  x: number,
  y: number,
  z: number,
  radius: number,
  bounds: MoncyViewportBounds,
  strength: number,
  deltaSec: number,
  mass = 1,
): Vec3Like {
  if (strength <= 0 || deltaSec <= 0) {
    return { x: 0, y: 0, z: 0 };
  }
  const dt = Math.min(MONCY_PHYSICS_CONSTANTS.MAX_DELTA, Math.max(0, deltaSec));
  const k = strength * mass * dt;
  let ix = 0;
  let iy = 0;
  let iz = 0;

  const minX = bounds.minX + radius;
  const maxX = bounds.maxX - radius;
  const minY = bounds.minY + radius;
  const maxY = bounds.maxY - radius;

  if (x < minX) {
    ix += (minX - x) * k;
  } else if (x > maxX) {
    ix -= (x - maxX) * k;
  }

  if (y < minY) {
    iy += (minY - y) * k;
  } else if (y > maxY) {
    iy -= (y - maxY) * k;
  }

  if (bounds.minZ !== undefined && z < bounds.minZ + radius) {
    iz += (bounds.minZ + radius - z) * k;
  } else if (bounds.maxZ !== undefined && z > bounds.maxZ - radius) {
    iz -= (z - (bounds.maxZ - radius)) * k;
  }

  return { x: ix, y: iy, z: iz };
}

/**
 * Initializes an isolated Rapier3D physics world with kinematic pointer repulsion,
 * realistic sphere-to-sphere collisions, anchor-relative return forces, and viewport containment.
 */
export async function createMoncySpherePhysics(
  initialSpheres: MoncySphereInit[],
  options?: MoncyPhysicsOptions,
): Promise<MoncySpherePhysicsInstance> {
  await ensureRapierInitialized();

  const world = new RAPIER.World(MONCY_PHYSICS_CONSTANTS.GRAVITY);
  const linearDamping = options?.linearDamping ?? MONCY_PHYSICS_CONSTANTS.LINEAR_DAMPING;
  const angularDamping = options?.angularDamping ?? MONCY_PHYSICS_CONSTANTS.ANGULAR_DAMPING;
  const friction = options?.friction ?? MONCY_PHYSICS_CONSTANTS.FRICTION;
  const restitution = options?.restitution ?? MONCY_PHYSICS_CONSTANTS.RESTITUTION;
  const useMassNormalized = options?.useMassNormalizedImpulse ?? false;
  const returnStrength = options?.returnStrength ?? 1;
  const pointerLerp = options?.pointerLerp ?? MONCY_PHYSICS_CONSTANTS.POINTER_LERP;
  const forceFieldRadius = options?.forceFieldRadius ?? MONCY_PHYSICS_CONSTANTS.FORCE_FIELD_RADIUS;
  const forceFieldStrength =
    options?.forceFieldStrength ?? MONCY_PHYSICS_CONSTANTS.FORCE_FIELD_STRENGTH;
  const wakeStrength = options?.wakeStrength ?? MONCY_PHYSICS_CONSTANTS.WAKE_STRENGTH;
  const homeBias = Math.min(1, Math.max(0, options?.homeBias ?? MONCY_PHYSICS_CONSTANTS.HOME_BIAS));
  const containmentStrength =
    options?.containmentStrength ?? MONCY_PHYSICS_CONSTANTS.CONTAINMENT_STRENGTH;
  const maxLinearSpeed = options?.maxLinearSpeed ?? MONCY_PHYSICS_CONSTANTS.MAX_LINEAR_SPEED;
  const maxAngularSpeed = options?.maxAngularSpeed ?? MONCY_PHYSICS_CONSTANTS.MAX_ANGULAR_SPEED;

  const anchor: Vec3Like = {
    x: options?.anchor?.x ?? 0,
    y: options?.anchor?.y ?? 0,
    z: options?.anchor?.z ?? 0,
  };
  let bounds: MoncyViewportBounds | null = options?.bounds ? { ...options.bounds } : null;

  const bodyEntries: Array<{
    body: RAPIER.RigidBody;
    scale: number;
    mass: number;
    homeOffset: [number, number, number];
  }> = [];

  for (const s of initialSpheres) {
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setLinearDamping(linearDamping)
      .setAngularDamping(angularDamping)
      .setTranslation(s.position[0], s.position[1], s.position[2]);

    if (s.rotation) {
      rbDesc.setRotation({
        x: s.rotation[0],
        y: s.rotation[1],
        z: s.rotation[2],
        w: s.rotation[3],
      });
    }

    const body = world.createRigidBody(rbDesc);

    // Primary sphere collider
    const ballDesc = RAPIER.ColliderDesc.ball(s.scale)
      .setFriction(friction)
      .setRestitution(restitution);
    world.createCollider(ballDesc, body);

    // Offset cylinder bumper collider driving natural 3D tumbling on collisions
    const cylDesc = RAPIER.ColliderDesc.cylinder(0.15 * s.scale, 0.275 * s.scale)
      .setTranslation(0, 0, 1.2 * s.scale)
      .setRotation(MONCY_PHYSICS_CONSTANTS.CYLINDER_ROTATION)
      .setFriction(friction)
      .setRestitution(restitution * 0.75);
    world.createCollider(cylDesc, body);

    const homeOffset: [number, number, number] = s.homeOffset ?? [
      s.position[0] - anchor.x,
      s.position[1] - anchor.y,
      s.position[2] - anchor.z,
    ];
    bodyEntries.push({ body, scale: s.scale, mass: Math.max(body.mass(), 0.01), homeOffset });
  }

  // Kinematic pointer collider parked far off-screen when inactive
  const pointerBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      MONCY_PHYSICS_CONSTANTS.POINTER_PARK.x,
      MONCY_PHYSICS_CONSTANTS.POINTER_PARK.y,
      MONCY_PHYSICS_CONSTANTS.POINTER_PARK.z,
    ),
  );
  const pointerRadius = options?.pointerRadius ?? MONCY_PHYSICS_CONSTANTS.POINTER_RADIUS;
  world.createCollider(
    RAPIER.ColliderDesc.ball(pointerRadius).setRestitution(restitution * 1.2).setFriction(0.15),
    pointerBody,
  );

  let pointerActive = false;
  let pointerTargetX: number = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.x;
  let pointerTargetY: number = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.y;
  let pointerTargetZ: number = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.z;
  let pointerCurrX: number = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.x;
  let pointerCurrY: number = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.y;
  let pointerCurrZ: number = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.z;
  let disposed = false;

  const setPointerTarget = (x: number, y: number, z = anchor.z) => {
    if (!pointerActive) {
      // Snap directly on initial entry so the collider doesn't sweep through from (100,100,100)
      pointerCurrX = x;
      pointerCurrY = y;
      pointerCurrZ = z;
      pointerActive = true;
      if (!disposed) {
        pointerBody.setTranslation({ x, y, z }, true);
      }
    }
    pointerTargetX = x;
    pointerTargetY = y;
    pointerTargetZ = z;
  };

  const parkPointer = () => {
    pointerActive = false;
    pointerTargetX = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.x;
    pointerTargetY = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.y;
    pointerTargetZ = MONCY_PHYSICS_CONSTANTS.POINTER_PARK.z;
    pointerCurrX = pointerTargetX;
    pointerCurrY = pointerTargetY;
    pointerCurrZ = pointerTargetZ;
    if (!disposed) {
      pointerBody.setTranslation(
        {
          x: pointerCurrX,
          y: pointerCurrY,
          z: pointerCurrZ,
        },
        true,
      );
    }
  };

  const setAnchor = (x: number, y: number, z: number) => {
    anchor.x = x;
    anchor.y = y;
    anchor.z = z;
  };

  const getAnchor = (): Vec3Like => ({ x: anchor.x, y: anchor.y, z: anchor.z });

  const setBounds = (nextBounds: MoncyViewportBounds | null) => {
    bounds = nextBounds ? { ...nextBounds } : null;
  };

  const step = (deltaSec: number, impulseScale = 1) => {
    if (disposed) return;
    const clampedDelta = Math.min(MONCY_PHYSICS_CONSTANTS.MAX_DELTA, Math.max(0.008, deltaSec));

    let pointerVelX = 0;
    let pointerVelY = 0;
    // Smooth kinematic pointer lerp toward cursor world coordinates
    if (pointerActive) {
      const prevX = pointerCurrX;
      const prevY = pointerCurrY;
      pointerCurrX += (pointerTargetX - pointerCurrX) * pointerLerp;
      pointerCurrY += (pointerTargetY - pointerCurrY) * pointerLerp;
      pointerCurrZ += (pointerTargetZ - pointerCurrZ) * pointerLerp;
      // Clamp wake velocity so sudden teleports don't launch spheres off-screen
      pointerVelX = Math.max(-14, Math.min(14, (pointerCurrX - prevX) / clampedDelta));
      pointerVelY = Math.max(-14, Math.min(14, (pointerCurrY - prevY) / clampedDelta));
      pointerBody.setNextKinematicTranslation({
        x: pointerCurrX,
        y: pointerCurrY,
        z: pointerCurrZ,
      });
    }

    for (let i = 0; i < bodyEntries.length; i += 1) {
      const { body, scale, mass, homeOffset } = bodyEntries[i];
      const pos = body.translation();
      const targetX = anchor.x + homeOffset[0] * homeBias;
      const targetY = anchor.y + homeOffset[1] * homeBias;
      const targetZ = anchor.z + homeOffset[2] * homeBias;
      const dx = pos.x - targetX;
      const dy = pos.y - targetY;
      const dz = pos.z - targetZ;

      let impX = 0;
      let impY = 0;
      let impZ = 0;

      if (useMassNormalized) {
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist > 1e-4) {
          // Balanced spring attraction keeps outer platform logos spread cleanly at rest
          const invDist = 1 / dist;
          const ramp = Math.min(1, dist / 1.15);
          const k = clampedDelta * mass * impulseScale * returnStrength * ramp;
          impX += dx * invDist * -9.2 * k;
          impY += dy * invDist * -10.8 * k;
          impZ += dz * invDist * -8.5 * k;
        }
      } else {
        const imp = computeMoncyReturnImpulse(
          dx,
          dy,
          dz,
          scale,
          clampedDelta,
          impulseScale * returnStrength,
        );
        impX += imp.x;
        impY += imp.y;
        impZ += imp.z;
      }

      if (pointerActive && (forceFieldStrength > 0 || wakeStrength > 0)) {
        const rep = computeProximityRepulsionImpulse(
          pos.x,
          pos.y,
          pos.z,
          pointerCurrX,
          pointerCurrY,
          pointerCurrZ,
          scale,
          forceFieldRadius,
          forceFieldStrength,
          clampedDelta,
          useMassNormalized ? mass : scale,
          pointerVelX,
          pointerVelY,
          wakeStrength,
        );
        impX += rep.x;
        impY += rep.y;
        impZ += rep.z;
      }

      if (bounds) {
        const cont = computeViewportContainmentImpulse(
          pos.x,
          pos.y,
          pos.z,
          scale,
          bounds,
          containmentStrength,
          clampedDelta,
          useMassNormalized ? mass : scale,
        );
        impX += cont.x;
        impY += cont.y;
        impZ += cont.z;
      }

      if (impX !== 0 || impY !== 0 || impZ !== 0) {
        body.applyImpulse({ x: impX, y: impY, z: impZ }, true);
      }
    }

    // Clamp physics step for numerical stability across 60Hz/120Hz GPUs and software WebGL
    world.timestep = Math.min(clampedDelta, 1 / 30);
    world.step();

    // Prevent runaway tunneling or extreme spin while keeping lively scatter
    const maxLinSq = maxLinearSpeed * maxLinearSpeed;
    const maxAngSq = maxAngularSpeed * maxAngularSpeed;
    for (let i = 0; i < bodyEntries.length; i += 1) {
      const { body } = bodyEntries[i];
      const lv = body.linvel();
      const linSq = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z;
      if (linSq > maxLinSq) {
        const f = maxLinearSpeed / Math.sqrt(linSq);
        body.setLinvel({ x: lv.x * f, y: lv.y * f, z: lv.z * f }, true);
      }
      const av = body.angvel();
      const angSq = av.x * av.x + av.y * av.y + av.z * av.z;
      if (angSq > maxAngSq) {
        const f = maxAngularSpeed / Math.sqrt(angSq);
        body.setAngvel({ x: av.x * f, y: av.y * f, z: av.z * f }, true);
      }
    }
  };

  const getBodyState = (index: number): MoncySphereBodyState | null => {
    if (disposed) return null;
    const entry = bodyEntries[index];
    if (!entry) return null;
    return {
      translation: entry.body.translation(),
      rotation: entry.body.rotation(),
    };
  };

  const getBodyVelocity = (index: number): MoncySphereVelocityState | null => {
    if (disposed) return null;
    const entry = bodyEntries[index];
    if (!entry) return null;
    return {
      linvel: entry.body.linvel(),
      angvel: entry.body.angvel(),
    };
  };

  const setBodyRotation = (
    index: number,
    rotation: { x: number; y: number; z: number; w: number },
  ) => {
    if (disposed) return;
    const entry = bodyEntries[index];
    if (!entry) return;
    entry.body.setRotation(rotation, true);
  };

  const resetBodies = (spheres: MoncySphereInit[]) => {
    if (disposed) return;
    for (let i = 0; i < Math.min(bodyEntries.length, spheres.length); i += 1) {
      const { body } = bodyEntries[i];
      const s = spheres[i];
      body.setTranslation(
        { x: s.position[0], y: s.position[1], z: s.position[2] },
        true,
      );
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      if (s.rotation) {
        body.setRotation(
          {
            x: s.rotation[0],
            y: s.rotation[1],
            z: s.rotation[2],
            w: s.rotation[3],
          },
          true,
        );
      }
    }
    parkPointer();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    world.free();
  };

  return {
    step,
    setPointerTarget,
    parkPointer,
    isPointerActive: () => pointerActive,
    getPointerPosition: () => ({ x: pointerCurrX, y: pointerCurrY, z: pointerCurrZ }),
    setAnchor,
    getAnchor,
    setBounds,
    getBodyState,
    getBodyVelocity,
    setBodyRotation,
    resetBodies,
    dispose,
  };
}
