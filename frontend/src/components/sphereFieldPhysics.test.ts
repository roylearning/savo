import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeAnchorWorldFromRect,
  computeViewportWorldMetrics,
  createInitialSphereBodies,
  stepMagneticSpheres,
  type SphereFieldConfig,
} from './sphereFieldPhysics.ts';

const SAMPLE_CONFIGS: SphereFieldConfig[] = [
  {
    id: 'yt',
    radius: 0.46,
    restOffset: [-0.2, 0.2, 0.4],
    freqX: 0.4,
    freqY: 0.5,
    freqZ: 0.3,
    ampX: 0.04,
    ampY: 0.05,
    ampZ: 0.03,
    phase: 0.2,
    basePitch: 0,
    baseYaw: 0,
  },
  {
    id: 'ig',
    radius: 0.44,
    restOffset: [0.65, 0.3, 0.2],
    freqX: 0.36,
    freqY: 0.44,
    freqZ: 0.32,
    ampX: 0.04,
    ampY: 0.05,
    ampZ: 0.03,
    phase: 1.4,
    basePitch: 0,
    baseYaw: 0,
  },
];

test('idle spheres remain grouped near right-side hero anchor and never scatter automatically', () => {
  const metrics = computeViewportWorldMetrics(10.6, 37, 1440 / 900);
  const anchor = computeAnchorWorldFromRect(1140, 302, 1440, 900, metrics);
  const bodies = createInitialSphereBodies(SAMPLE_CONFIGS, anchor);

  for (let i = 0; i < 300; i += 1) {
    stepMagneticSpheres({
      bodies,
      configs: SAMPLE_CONFIGS,
      anchor,
      hoveredIndex: -1,
      dragIndex: -1,
      dragTargetX: 0,
      dragTargetY: 0,
      dragTargetZ: 0,
      speedMult: 1,
      elapsedSec: i / 60,
      dt: 1 / 60,
      reduceMotion: false,
    });
  }

  for (let i = 0; i < bodies.length; i += 1) {
    const homeX = anchor.x + SAMPLE_CONFIGS[i].restOffset[0];
    const homeY = anchor.y + SAMPLE_CONFIGS[i].restOffset[1];
    assert.ok(Math.abs(bodies[i].x - homeX) < 0.08, `sphere ${i} drifted too far in X`);
    assert.ok(Math.abs(bodies[i].y - homeY) < 0.08, `sphere ${i} drifted too far in Y`);
  }
});

test('dragging one sphere moves it closely across the viewport while leaving other spheres undisturbed', () => {
  const anchor = { x: 2.8, y: 0.4, z: 0 };
  const bodies = createInitialSphereBodies(SAMPLE_CONFIGS, anchor);
  const otherStartX = bodies[1].x;
  const otherStartY = bodies[1].y;

  // Grab sphere 0 and drag all the way to the far-left bottom of viewport
  for (let i = 0; i < 40; i += 1) {
    stepMagneticSpheres({
      bodies,
      configs: SAMPLE_CONFIGS,
      anchor,
      hoveredIndex: 0,
      dragIndex: 0,
      dragTargetX: -4.2,
      dragTargetY: -1.8,
      dragTargetZ: 1.5,
      speedMult: 1,
      elapsedSec: i / 60,
      dt: 1 / 60,
      reduceMotion: false,
    });
  }

  assert.ok(Math.abs(bodies[0].x - -4.2) < 0.05, `expected dragged sphere near -4.2, got ${bodies[0].x}`);
  assert.ok(Math.abs(bodies[0].y - -1.8) < 0.05, `expected dragged sphere near -1.8, got ${bodies[0].y}`);
  assert.ok(bodies[0].scaleMult > 1.09, 'expected picked-up scale boost while dragging');
  assert.ok(bodies[0].isDragging, 'expected isDragging true');

  // Sphere 1 must remain calmly anchored at its own cluster position
  assert.ok(Math.abs(bodies[1].x - otherStartX) < 0.08, 'other sphere should not be dragged');
  assert.ok(Math.abs(bodies[1].y - otherStartY) < 0.08, 'other sphere should not be dragged');
});

test('releasing a dragged sphere magnetically returns it smoothly to its exact home without excessive bounce', () => {
  const anchor = { x: 2.8, y: 0.4, z: 0 };
  const bodies = createInitialSphereBodies(SAMPLE_CONFIGS, anchor);
  const homeX = anchor.x + SAMPLE_CONFIGS[0].restOffset[0];
  const homeY = anchor.y + SAMPLE_CONFIGS[0].restOffset[1];
  const homeZ = anchor.z + SAMPLE_CONFIGS[0].restOffset[2];

  // Place sphere far left as if released after a drag
  bodies[0].x = -4.5;
  bodies[0].y = -2.0;
  bodies[0].z = 1.6;
  bodies[0].vx = 0;
  bodies[0].vy = 0;
  bodies[0].vz = 0;

  let maxOvershootX = 0;
  for (let i = 0; i < 150; i += 1) {
    stepMagneticSpheres({
      bodies,
      configs: SAMPLE_CONFIGS,
      anchor,
      hoveredIndex: -1,
      dragIndex: -1,
      dragTargetX: 0,
      dragTargetY: 0,
      dragTargetZ: 0,
      speedMult: 1,
      elapsedSec: i / 60,
      dt: 1 / 60,
      reduceMotion: false,
    });
    if (bodies[0].x > homeX) {
      maxOvershootX = Math.max(maxOvershootX, bodies[0].x - homeX);
    }
  }

  assert.ok(Math.abs(bodies[0].x - homeX) < 0.08, `expected return to homeX ${homeX}, got ${bodies[0].x}`);
  assert.ok(Math.abs(bodies[0].y - homeY) < 0.08, `expected return to homeY ${homeY}, got ${bodies[0].y}`);
  assert.ok(Math.abs(bodies[0].z - homeZ) < 0.08, `expected return to homeZ ${homeZ}, got ${bodies[0].z}`);
  assert.ok(maxOvershootX < 0.25, `expected damped return without excessive bounce, got overshoot ${maxOvershootX}`);
  assert.ok(bodies[0].scaleMult < 1.02, 'expected scale to settle back to 1.0');
});

test('reduceMotion snaps idle spheres to exact home positions with zero drift', () => {
  const anchor = { x: 2.8, y: 0.4, z: 0 };
  const bodies = createInitialSphereBodies(SAMPLE_CONFIGS, anchor);
  bodies[0].x = -3;
  bodies[0].vx = 8;

  stepMagneticSpheres({
    bodies,
    configs: SAMPLE_CONFIGS,
    anchor,
    hoveredIndex: -1,
    dragIndex: -1,
    dragTargetX: 0,
    dragTargetY: 0,
    dragTargetZ: 0,
    speedMult: 1,
    elapsedSec: 5,
    dt: 1 / 60,
    reduceMotion: true,
  });

  assert.equal(bodies[0].x, anchor.x + SAMPLE_CONFIGS[0].restOffset[0]);
  assert.equal(bodies[0].vx, 0);
});
