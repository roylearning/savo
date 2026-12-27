/**
 * Pure, decoupled physics & coordinate controller for SAVO's
 * full-viewport draggable magnetic 3D floating sphere system.
 *
 * Behavior:
 * - Each sphere owns an immutable home position (anchor + restOffset).
 * - Idle spheres stay calmly grouped in the right-side hero cluster with subtle
 *   organic floating motion and never scatter automatically.
 * - Grabbing an individual sphere drags it responsively across the full viewport
 *   with a gentle picked-up Z lift and scale boost, leaving all other spheres undisturbed.
 * - Releasing a sphere returns ONLY that sphere smoothly to its exact home position
 *   via a critically-damped magnetic spring (smooth deceleration, zero excessive bounce).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface SphereFieldConfig {
  id: string;
  radius: number;
  /** Offset from hero cluster anchor center (world units at z = 0). */
  restOffset: [number, number, number];
  /** Independent subtle idle floating frequencies & amplitudes. */
  freqX: number;
  freqY: number;
  freqZ: number;
  ampX: number;
  ampY: number;
  ampZ: number;
  phase: number;
  /** Base orientation bias keeping embedded platform logos upright & readable. */
  basePitch: number;
  baseYaw: number;
}

export interface SphereSimBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  /** Smoothly damped visual scale multiplier (1.0 idle, 1.05 hover, 1.13 grabbed). */
  scaleMult: number;
  /** Smoothly damped hover/active glow intensity in [0, 1]. */
  highlight: number;
  /** True while actively held by the pointer/finger. */
  isDragging: boolean;
}

export interface ViewportWorldMetrics {
  cameraZ: number;
  fovDeg: number;
  aspect: number;
  halfH0: number;
  halfW0: number;
}

export function computeViewportWorldMetrics(
  cameraZ: number,
  fovDeg: number,
  aspect: number,
): ViewportWorldMetrics {
  const safeAspect = Math.max(0.25, aspect);
  const halfH0 = Math.tan((fovDeg * 0.5 * Math.PI) / 180) * cameraZ;
  const halfW0 = halfH0 * safeAspect;
  return { cameraZ, fovDeg, aspect: safeAspect, halfH0, halfW0 };
}

export function computeAnchorWorldFromRect(
  rectCenterX: number,
  rectCenterY: number,
  viewportW: number,
  viewportH: number,
  metrics: ViewportWorldMetrics,
): Vec3 {
  const w = Math.max(1, viewportW);
  const h = Math.max(1, viewportH);
  const ndcX = (rectCenterX / w) * 2 - 1;
  const ndcY = -((rectCenterY / h) * 2 - 1);
  return {
    x: ndcX * metrics.halfW0,
    y: ndcY * metrics.halfH0,
    z: 0,
  };
}

/** Smooth exponential damping (frame-rate independent). */
export function expDamp(current: number, target: number, lambda: number, dt: number): number {
  const t = 1 - Math.exp(-lambda * Math.max(0, dt));
  return current + (target - current) * t;
}

export function createInitialSphereBodies(
  configs: SphereFieldConfig[],
  anchor: Vec3,
): SphereSimBody[] {
  return configs.map((c) => ({
    x: anchor.x + c.restOffset[0],
    y: anchor.y + c.restOffset[1],
    z: anchor.z + c.restOffset[2],
    vx: 0,
    vy: 0,
    vz: 0,
    rotX: c.basePitch,
    rotY: c.baseYaw,
    rotZ: 0,
    scaleMult: 1,
    highlight: 0,
    isDragging: false,
  }));
}

export interface StepMagneticParams {
  bodies: SphereSimBody[];
  configs: SphereFieldConfig[];
  anchor: Vec3;
  /** Index of the currently hovered sphere (-1 if none). */
  hoveredIndex: number;
  /** Index of the currently dragged sphere (-1 if none). */
  dragIndex: number;
  /** Desired world position for the dragged sphere (computed on drag plane). */
  dragTargetX: number;
  dragTargetY: number;
  dragTargetZ: number;
  /** Speed multiplier (e.g. slightly brisker idle shimmer while analyzing). */
  speedMult: number;
  elapsedSec: number;
  dt: number;
  reduceMotion: boolean;
}

// Critically-damped magnetic spring parameters (zeta ≈ 0.90 -> smooth return, minimal bounce)
const MAGNETIC_SPRING_K = 62;
const MAGNETIC_DAMPING_C = 14.2;

/**
 * Advances all spheres one simulation step with zero allocations.
 *
 * - Idle spheres orbit gently around their own exact home position (never scatter).
 * - The dragged sphere tracks dragTarget closely with lifted scale & tactile tilt.
 * - Released spheres glide back to their exact original position via magnetic spring.
 */
export function stepMagneticSpheres(params: StepMagneticParams): void {
  const {
    bodies,
    configs,
    anchor,
    hoveredIndex,
    dragIndex,
    dragTargetX,
    dragTargetY,
    dragTargetZ,
    speedMult,
    elapsedSec,
    dt: rawDt,
    reduceMotion,
  } = params;

  const dt = Math.min(0.04, Math.max(0.004, rawDt));
  const t = elapsedSec * speedMult;

  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    const c = configs[i];
    const homeX = anchor.x + c.restOffset[0];
    const homeY = anchor.y + c.restOffset[1];
    const homeZ = anchor.z + c.restOffset[2];

    const isDragged = i === dragIndex;
    const isHovered = i === hoveredIndex && dragIndex === -1;
    b.isDragging = isDragged;

    if (reduceMotion) {
      if (isDragged) {
        // Still honor direct user dragging when requested, with crisp instant tracking
        b.x = dragTargetX;
        b.y = dragTargetY;
        b.z = dragTargetZ;
        b.scaleMult = 1.06;
        b.highlight = 0.6;
      } else {
        b.x = homeX;
        b.y = homeY;
        b.z = homeZ;
        b.scaleMult = isHovered ? 1.03 : 1;
        b.highlight = isHovered ? 0.35 : 0;
      }
      b.vx = 0;
      b.vy = 0;
      b.vz = 0;
      b.rotX = c.basePitch;
      b.rotY = c.baseYaw;
      b.rotZ = 0;
      continue;
    }

    if (isDragged) {
      // Closely follow pointer across the entire viewport with subtle physical inertia
      const prevX = b.x;
      const prevY = b.y;
      const prevZ = b.z;
      b.x = expDamp(b.x, dragTargetX, 24, dt);
      b.y = expDamp(b.y, dragTargetY, 24, dt);
      b.z = expDamp(b.z, dragTargetZ, 18, dt);

      b.vx = (b.x - prevX) / dt;
      b.vy = (b.y - prevY) / dt;
      b.vz = (b.z - prevZ) / dt;

      // Tactile velocity-driven tilt while carrying the sphere
      const dragRotY = c.baseYaw + Math.max(-0.36, Math.min(0.36, b.vx * 0.032));
      const dragRotX = c.basePitch - Math.max(-0.28, Math.min(0.28, b.vy * 0.028));
      const dragRotZ = -Math.max(-0.18, Math.min(0.18, b.vx * 0.015));
      b.rotX = expDamp(b.rotX, dragRotX, 12, dt);
      b.rotY = expDamp(b.rotY, dragRotY, 12, dt);
      b.rotZ = expDamp(b.rotZ, dragRotZ, 12, dt);

      b.scaleMult = expDamp(b.scaleMult, 1.13, 14, dt);
      b.highlight = expDamp(b.highlight, 1.0, 14, dt);
      continue;
    }

    // Idle gentle float strictly anchored around this sphere's exact original position
    const idleX =
      Math.sin(t * c.freqX + c.phase) * c.ampX +
      Math.cos(t * c.freqZ * 0.65 + c.phase * 1.3) * (c.ampX * 0.3);
    const idleY =
      Math.cos(t * c.freqY + c.phase * 0.85) * c.ampY +
      Math.sin(t * c.freqX * 0.55 + c.phase * 1.7) * (c.ampY * 0.28);
    const idleZ = Math.sin(t * c.freqZ + c.phase * 1.2) * c.ampZ;

    const targetX = homeX + idleX;
    const targetY = homeY + idleY;
    const targetZ = homeZ + idleZ;

    // Critically-damped magnetic spring return to exact home position
    // Use 2 substeps for rock-solid numerical stability at lower frame rates (e.g. software WebGL)
    const subDt = dt * 0.5;
    for (let s = 0; s < 2; s += 1) {
      const ax = (targetX - b.x) * MAGNETIC_SPRING_K - b.vx * MAGNETIC_DAMPING_C;
      const ay = (targetY - b.y) * MAGNETIC_SPRING_K - b.vy * MAGNETIC_DAMPING_C;
      const az = (targetZ - b.z) * MAGNETIC_SPRING_K - b.vz * MAGNETIC_DAMPING_C;
      b.vx += ax * subDt;
      b.vy += ay * subDt;
      b.vz += az * subDt;
      b.x += b.vx * subDt;
      b.y += b.vy * subDt;
      b.z += b.vz * subDt;
    }

    // Subtle idle rotation keeping embedded platform logos crisp and forward-facing
    const swayY = Math.sin(t * (0.38 + (i % 5) * 0.06) + c.phase) * 0.14;
    const swayX = Math.cos(t * (0.33 + (i % 4) * 0.05) + c.phase * 1.1) * 0.09;
    const swayZ = Math.sin(t * 0.28 + c.phase * 0.7) * 0.04;

    const targetRotY = c.baseYaw + swayY + Math.max(-0.26, Math.min(0.26, b.vx * 0.025));
    const targetRotX = c.basePitch + swayX - Math.max(-0.22, Math.min(0.22, b.vy * 0.022));
    const targetRotZ = swayZ - Math.max(-0.14, Math.min(0.14, b.vx * 0.012));

    b.rotX = expDamp(b.rotX, targetRotX, 6.5, dt);
    b.rotY = expDamp(b.rotY, targetRotY, 6.5, dt);
    b.rotZ = expDamp(b.rotZ, targetRotZ, 6.5, dt);

    b.scaleMult = expDamp(b.scaleMult, isHovered ? 1.06 : 1.0, 12, dt);
    b.highlight = expDamp(b.highlight, isHovered ? 0.55 : 0.0, 10, dt);
  }
}
