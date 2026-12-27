export interface LiquidEdgeState {
  left: number;
  right: number;
  leftVel: number;
  rightVel: number;
  /** Direction of the latest jump: 1 = moving right, -1 = moving left, 0 = idle */
  direction: -1 | 0 | 1;
  /** Initial distance of the latest jump (used to normalize bridge neck pinch) */
  jumpDistance: number;
  /** Center X when the current jump started (used to derive smooth colour blend progress) */
  startCenter: number;
  /** Smoothed 0..1 progress of the current jump (drives live tint interpolation) */
  colorProgress: number;
  /** True when both edges have converged onto target within sub-pixel epsilon */
  settled: boolean;
}

export interface LiquidMetaballGeometry {
  /** Leading droplet (rides the fast forward wave edge) */
  leadCx: number;
  leadRx: number;
  leadRy: number;
  /** Trailing droplet (drags behind with viscous lag) */
  trailCx: number;
  trailRx: number;
  trailRy: number;
  /** Connecting organic neck rectangle/bridge spanning between trail and lead */
  bridgeX: number;
  bridgeY: number;
  bridgeWidth: number;
  bridgeHeight: number;
  /** Overall bounding box covering the whole deforming liquid body */
  spanLeft: number;
  spanRight: number;
  spanWidth: number;
  /** Center Y of the droplet */
  cy: number;
  /** Normalized 0..1 stretch intensity (0 at rest, >0 while flowing) */
  stretchRatio: number;
  /** Normalized 0..1 horizontal crest position for moving specular sheen */
  crestPct: number;
  /** Extra middle-waist organic swell/pinch offset */
  midBulgeY: number;
  midBulgeRy: number;
  midBulgeCx: number;
  midBulgeRx: number;
  /** Signed chromatic dispersion offset in px (fades to 0 at rest) */
  dispersionOffset: number;
  /** Signed compression metric (>0 when squashing into destination, <0 while stretching) */
  compressionRatio: number;
  /** Monotonic smooth 0..1 blend factor for destination glass tint */
  colorProgress: number;
  /** Scoped SVG displacement scale in px for subtle organic liquid-edge ripple (0 at rest) */
  rippleScale: number;
  /** Slowly evolving noise frequency modifier for subtle animated water-edge refraction */
  turbulenceFreqX: number;
}

// Asymmetric spring constants tuned so water rushes forward at the leading edge,
// the trailing edge drags viscously behind, and the droplet performs a subtle
// controlled liquid squash-and-settle upon reaching the destination.
const LEAD_STIFFNESS = 340;
const LEAD_DAMPING = 20.8;
const LEAD_MASS = 0.62;

const TRAIL_STIFFNESS = 114;
const TRAIL_DAMPING = 17.4;
const TRAIL_MASS = 1.18;

const MAX_DT = 0.04;
const SETTLE_POS_EPS = 0.16;
const SETTLE_VEL_EPS = 0.55;

export function createLiquidState(left: number, right: number): LiquidEdgeState {
  return {
    left,
    right,
    leftVel: 0,
    rightVel: 0,
    direction: 0,
    jumpDistance: 0,
    startCenter: (left + right) * 0.5,
    colorProgress: 1,
    settled: true,
  };
}

function stepSpring(
  value: number,
  velocity: number,
  target: number,
  stiffness: number,
  damping: number,
  mass: number,
  dt: number,
): [number, number] {
  const force = (target - value) * stiffness - velocity * damping;
  const accel = force / mass;
  const nextVel = velocity + accel * dt;
  const nextVal = value + nextVel * dt;
  return [nextVal, nextVel];
}

/**
 * Initiates a new liquid flow transition toward [targetLeft, targetRight],
 * recording jump direction so the forward edge leads and the rear edge lags.
 * Safe to invoke mid-flight during rapid switching — preserves current position & velocity.
 */
export function startLiquidFlow(
  state: LiquidEdgeState,
  targetLeft: number,
  targetRight: number,
): LiquidEdgeState {
  const prevCenter = (state.left + state.right) * 0.5;
  const nextCenter = (targetLeft + targetRight) * 0.5;
  const delta = nextCenter - prevCenter;

  if (
    Math.abs(delta) < 0.5 &&
    Math.abs(state.right - state.left - (targetRight - targetLeft)) < 0.5
  ) {
    return { ...state };
  }

  return {
    ...state,
    direction: delta >= 0 ? 1 : -1,
    jumpDistance: Math.max(Math.abs(delta), Math.abs(targetRight - targetLeft) * 0.4),
    startCenter: prevCenter,
    // Start slightly seeded at 0.08 so destination colour hints appear immediately on launch
    colorProgress: 0.08,
    settled: false,
  };
}

/**
 * Advances both asymmetric liquid edges using sub-stepped spring integration
 * for frame-rate-independent, silky organic water flow.
 */
export function stepLiquidWaterState(
  state: LiquidEdgeState,
  targetLeft: number,
  targetRight: number,
  rawDtSec: number,
): LiquidEdgeState {
  const totalDt = Math.min(MAX_DT, Math.max(0, rawDtSec));
  if (totalDt === 0) return state;

  const targetCenter = (targetLeft + targetRight) * 0.5;
  const currentCenter = (state.left + state.right) * 0.5;
  const direction: -1 | 0 | 1 =
    state.direction !== 0
      ? state.direction
      : targetCenter >= currentCenter
        ? 1
        : -1;

  // Assign fast spring to whichever edge faces the direction of flow,
  // and heavier viscous lag to the trailing edge so the droplet stretches organically.
  const movingRight = direction >= 0;
  const leftStiffness = movingRight ? TRAIL_STIFFNESS : LEAD_STIFFNESS;
  const leftDamping = movingRight ? TRAIL_DAMPING : LEAD_DAMPING;
  const leftMass = movingRight ? TRAIL_MASS : LEAD_MASS;

  const rightStiffness = movingRight ? LEAD_STIFFNESS : TRAIL_STIFFNESS;
  const rightDamping = movingRight ? LEAD_DAMPING : TRAIL_DAMPING;
  const rightMass = movingRight ? LEAD_MASS : TRAIL_MASS;

  // Two sub-steps keep spring integration unconditionally stable across 30–144 Hz screens.
  const subSteps = 2;
  const dt = totalDt / subSteps;

  let { left, right, leftVel, rightVel } = state;
  for (let i = 0; i < subSteps; i += 1) {
    [left, leftVel] = stepSpring(
      left,
      leftVel,
      targetLeft,
      leftStiffness,
      leftDamping,
      leftMass,
      dt,
    );
    [right, rightVel] = stepSpring(
      right,
      rightVel,
      targetRight,
      rightStiffness,
      rightDamping,
      rightMass,
      dt,
    );

    // Prevent inversion while contracting across very short widths.
    const minWidth = Math.min(24, (targetRight - targetLeft) * 0.58);
    if (right - left < minWidth) {
      const mid = (left + right) * 0.5;
      left = mid - minWidth * 0.5;
      right = mid + minWidth * 0.5;
    }
  }

  // Responsive destination colour blend locked directly to travel progress
  // with a crisp time floor so the target tint is unmistakably visible mid-flight.
  const nextCenter = (left + right) * 0.5;
  const totalSpan = Math.abs(targetCenter - state.startCenter);
  const spatialProgress =
    totalSpan > 1
      ? Math.max(0, Math.min(1, 1 - Math.abs(targetCenter - nextCenter) / totalSpan))
      : 1;
  const targetBlend = Math.max(
    state.colorProgress,
    Math.min(1, state.colorProgress + totalDt * 3.8),
    Math.min(1, spatialProgress * 1.15),
  );
  const colorProgress =
    state.colorProgress + (targetBlend - state.colorProgress) * Math.min(1, totalDt * 22);

  const settled =
    Math.abs(left - targetLeft) < SETTLE_POS_EPS &&
    Math.abs(right - targetRight) < SETTLE_POS_EPS &&
    Math.abs(leftVel) < SETTLE_VEL_EPS &&
    Math.abs(rightVel) < SETTLE_VEL_EPS;

  if (settled) {
    return {
      left: targetLeft,
      right: targetRight,
      leftVel: 0,
      rightVel: 0,
      direction: 0,
      jumpDistance: 0,
      startCenter: targetCenter,
      colorProgress: 1,
      settled: true,
    };
  }

  return {
    left,
    right,
    leftVel,
    rightVel,
    direction,
    jumpDistance: state.jumpDistance,
    startCenter: state.startCenter,
    colorProgress: Math.min(0.999, Math.max(0, colorProgress)),
    settled: false,
  };
}

/**
 * Maps current asymmetric liquid edge bounds into coupled metaball geometry:
 * a plump leading droplet, a draining trailing droplet, a curved connecting bridge,
 * subtle arrival compression/swell, and restrained directional dispersion metrics.
 */
export function computeMetaballGeometry(
  state: LiquidEdgeState,
  targetWidth: number,
  trackHeight: number,
  padY = 2,
): LiquidMetaballGeometry {
  const safeTargetW = Math.max(24, targetWidth);
  const spanLeft = state.left;
  const spanRight = Math.max(state.right, state.left + 20);
  const spanWidth = spanRight - spanLeft;
  const baseH = Math.max(20, trackHeight - padY * 2);
  const baseRy = baseH * 0.5;
  const cy = trackHeight * 0.5;

  // How much wider (or narrower) the droplet currently is compared to its destination width.
  const widthDelta = spanWidth - safeTargetW;
  const extraStretch = Math.max(0, widthDelta);
  const stretchRatio = Math.min(1, extraStretch / Math.max(safeTargetW * 0.9, 36));
  const compressionRatio = Math.max(
    -1,
    Math.min(1, -widthDelta / Math.max(safeTargetW * 0.55, 28)),
  );

  // Relative motion velocity adds subtle fluid surface-tension swell even on same-width jumps.
  const relativeSpeed = Math.abs(state.rightVel - state.leftVel);
  const centerSpeed = Math.abs(state.rightVel + state.leftVel) * 0.5;
  const flowEnergy = Math.min(1, stretchRatio * 0.88 + relativeSpeed / 820);

  const movingRight = state.direction >= 0;

  // Arrival compression adds a whisper of vertical plumpness as the blob settles into place.
  const arriveSwell = Math.max(0, compressionRatio) * 0.045;

  // Resting pill stays crisp and fills the exact option height.
  // While flowing, the leading droplet swells subtly (+5.5% max) while staying inside
  // the glass track rails, and the trailing tail tapers into a smooth organic stream.
  const leadScaleY = 1 + flowEnergy * 0.055 + arriveSwell;
  const trailScaleY = 1 - flowEnergy * 0.18 + arriveSwell * 0.6;

  const leadRy = baseRy * leadScaleY;
  const trailRy = Math.max(baseRy * 0.68, baseRy * trailScaleY);

  // Bulb horizontal radii: elongated like a sleek flowing water droplet.
  const leadRx = Math.min(
    spanWidth * 0.48,
    Math.max(leadRy * (1.14 + flowEnergy * 0.26), safeTargetW * 0.28),
  );
  const trailRx = Math.min(
    spanWidth * 0.42,
    Math.max(trailRy * (1.0 + flowEnergy * 0.16), safeTargetW * 0.22),
  );

  const leadCx = movingRight ? spanRight - leadRx : spanLeft + leadRx;
  const trailCx = movingRight ? spanLeft + trailRx : spanRight - trailRx;

  // Connecting water bridge between trailing and leading bulbs.
  // Gently thins into a sleek curved liquid waist while stretched across options,
  // avoiding cartoonish dumbbell pinching.
  const bridgeLeft = Math.min(trailCx, leadCx);
  const bridgeRight = Math.max(trailCx, leadCx);
  const bridgeWidth = Math.max(4, bridgeRight - bridgeLeft);
  const neckFactor = 1 - flowEnergy * 0.34 + arriveSwell * 0.4;
  const bridgeHeight = Math.max(baseH * 0.52, Math.min(baseH * 1.03, baseH * neckFactor));
  const bridgeY = cy - bridgeHeight * 0.5;

  // Gentle flowing wave crest between tail and head keeps the silhouette organic.
  const midFactor = movingRight ? 0.54 : 0.46;
  const midBulgeCx = spanLeft + spanWidth * midFactor;
  const midBulgeRx = Math.max(leadRy * 0.6, bridgeWidth * 0.34);
  const midBulgeRy = bridgeHeight * (0.54 + flowEnergy * 0.09);
  const midBulgeY = cy - Math.sin(flowEnergy * Math.PI) * 0.75;

  // Specular highlight crest travels forward ahead of center while water rushes across.
  const crestPct = movingRight ? 52 + flowEnergy * 24 : 48 - flowEnergy * 24;

  // Restrained chromatic dispersion shift in px proportional to live velocity/stretch.
  const dispersionMag = Math.min(2.2, flowEnergy * 1.55 + Math.min(0.7, centerSpeed / 950));
  const dispersionOffset = movingRight ? dispersionMag : -dispersionMag;

  // Scoped organic liquid-edge displacement ripple (strictly 0 when settled so resting edges stay crisp).
  const rippleScale = state.settled ? 0 : Math.min(2.2, flowEnergy * 1.9 + Math.min(0.3, centerSpeed / 1800));
  const turbulenceFreqX = 0.009 + flowEnergy * 0.006;

  return {
    leadCx,
    leadRx,
    leadRy,
    trailCx,
    trailRx,
    trailRy,
    bridgeX: bridgeLeft,
    bridgeY,
    bridgeWidth,
    bridgeHeight,
    spanLeft,
    spanRight,
    spanWidth,
    cy,
    stretchRatio: flowEnergy,
    crestPct,
    midBulgeY,
    midBulgeRy,
    midBulgeCx,
    midBulgeRx,
    dispersionOffset,
    compressionRatio,
    colorProgress: state.colorProgress,
    rippleScale,
    turbulenceFreqX,
  };
}
