import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MONCY_PHYSICS_CONSTANTS,
  computeMoncyReturnImpulse,
  computeProximityRepulsionImpulse,
  computeViewportContainmentImpulse,
  createMoncySpherePhysics,
} from './moncySpherePhysics.ts';

test('computeMoncyReturnImpulse preserves exact anisotropic -50 / -150 / -50 ratio', () => {
  const imp = computeMoncyReturnImpulse(1, 1, 1, 1, 0.02);
  const invLen = 1 / Math.sqrt(3);
  assert.ok(Math.abs(imp.x - invLen * -50 * 0.02) < 1e-9);
  assert.ok(Math.abs(imp.y - invLen * -150 * 0.02) < 1e-9);
  assert.ok(Math.abs(imp.z - invLen * -50 * 0.02) < 1e-9);
  assert.ok(Math.abs(imp.y / imp.x - 3) < 1e-9);
  assert.ok(Math.abs(imp.z - imp.x) < 1e-9);
});

test('computeMoncyReturnImpulse clamps deltaSec to MAX_DELTA (0.1)', () => {
  const atCap = computeMoncyReturnImpulse(2, 0, 0, 1, MONCY_PHYSICS_CONSTANTS.MAX_DELTA);
  const overCap = computeMoncyReturnImpulse(2, 0, 0, 1, 2.5);
  assert.deepEqual(overCap, atCap);
});

test('computeMoncyReturnImpulse scales linearly with sphere scale and impulseScale', () => {
  const base = computeMoncyReturnImpulse(3, 4, 0, 1, 0.016, 1);
  const scaled = computeMoncyReturnImpulse(3, 4, 0, 0.5, 0.016, 2);
  assert.ok(Math.abs(scaled.x - base.x) < 1e-9);
  assert.ok(Math.abs(scaled.y - base.y) < 1e-9);
  assert.ok(Math.abs(scaled.z - base.z) < 1e-9);
});

test('computeMoncyReturnImpulse returns zero vector near origin', () => {
  const imp = computeMoncyReturnImpulse(0, 0, 0, 1, 0.016);
  assert.deepEqual(imp, { x: 0, y: 0, z: 0 });
});

test('computeProximityRepulsionImpulse pushes outward with smooth distance falloff', () => {
  const near = computeProximityRepulsionImpulse(0.5, 0, 0, 0, 0, 0, 0.4, 1.0, 20, 0.016, 1);
  const mid = computeProximityRepulsionImpulse(1.0, 0, 0, 0, 0, 0, 0.4, 1.0, 20, 0.016, 1);
  const outside = computeProximityRepulsionImpulse(2.0, 0, 0, 0, 0, 0, 0.4, 1.0, 20, 0.016, 1);

  assert.ok(near.x > 0, `expected positive X push, got ${near.x}`);
  assert.ok(near.x > mid.x, `expected closer sphere to receive stronger push`);
  assert.deepEqual(outside, { x: 0, y: 0, z: 0 });

  const wake = computeProximityRepulsionImpulse(
    0.5, 0, 0, 0, 0, 0, 0.4, 1.0, 20, 0.016, 1, -8, 4, 0.25,
  );
  assert.ok(wake.y > 0, `expected +Y wake kick following upward cursor sweep, got ${wake.y}`);
});

test('computeViewportContainmentImpulse pulls spheres inward past viewport bounds', () => {
  const bounds = { minX: -5, maxX: 5, minY: -3, maxY: 3, minZ: -2, maxZ: 2 };
  const inside = computeViewportContainmentImpulse(0, 0, 0, 0.5, bounds, 20, 0.016, 1);
  assert.deepEqual(inside, { x: 0, y: 0, z: 0 });

  const rightOut = computeViewportContainmentImpulse(5.2, 0, 0, 0.5, bounds, 20, 0.016, 1);
  assert.ok(rightOut.x < 0, `expected inward -X force at right edge, got ${rightOut.x}`);

  const bottomOut = computeViewportContainmentImpulse(0, -3.1, 0, 0.5, bounds, 20, 0.016, 1);
  assert.ok(bottomOut.y > 0, `expected inward +Y force at bottom edge, got ${bottomOut.y}`);
});

test('Rapier3D world pulls displaced spheres toward origin and pushes apart on pointer proximity', async () => {
  const physics = await createMoncySpherePhysics([
    { scale: 1.0, position: [3, 0, 0] },
    { scale: 1.0, position: [-3, 0, 0] },
  ]);
  try {
    const start0 = physics.getBodyState(0)!;
    for (let i = 0; i < 12; i += 1) {
      physics.step(1 / 60);
    }
    const pulled0 = physics.getBodyState(0)!;
    assert.ok(
      Math.abs(pulled0.translation.x) < Math.abs(start0.translation.x),
      `expected sphere to move toward origin, got ${pulled0.translation.x} vs ${start0.translation.x}`,
    );

    // Move kinematic pointer collider directly between the two spheres to push them outward
    const beforePush0 = Math.abs(physics.getBodyState(0)!.translation.x);
    physics.setPointerTarget(0, 0, 0);
    for (let i = 0; i < 8; i += 1) {
      physics.step(1 / 60);
    }
    const afterPush0 = Math.abs(physics.getBodyState(0)!.translation.x);
    assert.ok(
      afterPush0 > beforePush0,
      `expected pointer collider to repel sphere outward, got ${afterPush0} vs ${beforePush0}`,
    );

    // Park pointer and confirm sphere regroups inward again
    physics.parkPointer();
    for (let i = 0; i < 16; i += 1) {
      physics.step(1 / 60);
    }
    const regrouped0 = Math.abs(physics.getBodyState(0)!.translation.x);
    assert.ok(
      regrouped0 < afterPush0,
      `expected sphere to regroup after parking pointer, got ${regrouped0} vs ${afterPush0}`,
    );
  } finally {
    physics.dispose();
  }
});

test('Rapier3D world anchors cluster off-origin, chains collisions, and stays inside bounds', async () => {
  const anchor = { x: 3.4, y: 0.9, z: 0 };
  const bounds = { minX: -5.5, maxX: 5.5, minY: -3.2, maxY: 3.2, minZ: -1.6, maxZ: 2.0 };
  const physics = await createMoncySpherePhysics(
    [
      { scale: 0.42, position: [anchor.x - 0.5, anchor.y, 0] },
      { scale: 0.42, position: [anchor.x + 0.35, anchor.y, 0] },
      { scale: 0.38, position: [anchor.x + 1.15, anchor.y + 0.1, 0] },
    ],
    {
      anchor,
      bounds,
      pointerRadius: 0.95,
      forceFieldRadius: 0.85,
      forceFieldStrength: 18,
      useMassNormalizedImpulse: true,
      returnStrength: 1.0,
      linearDamping: 1.3,
      angularDamping: 0.65,
    },
  );
  try {
    // Let spheres settle around the right-side hero anchor
    for (let i = 0; i < 20; i += 1) {
      physics.step(1 / 60);
    }
    const rest2 = physics.getBodyState(2)!.translation.x;

    // Sweep pointer into the left sphere; collision + repulsion should push neighboring sphere right
    physics.setPointerTarget(anchor.x - 0.9, anchor.y, 0);
    for (let i = 0; i < 6; i += 1) {
      physics.step(1 / 60);
      physics.setPointerTarget(anchor.x - 0.9 + i * 0.25, anchor.y, 0);
    }
    const pushed2 = physics.getBodyState(2)!.translation.x;
    assert.ok(
      pushed2 > rest2 + 0.05,
      `expected chain collision/repulsion to push right-most sphere outward (${pushed2} vs ${rest2})`,
    );

    // Confirm all spheres remain inside soft viewport bounds
    for (let i = 0; i < 3; i += 1) {
      const p = physics.getBodyState(i)!.translation;
      assert.ok(
        p.x >= bounds.minX - 0.2 &&
          p.x <= bounds.maxX + 0.2 &&
          p.y >= bounds.minY - 0.2 &&
          p.y <= bounds.maxY + 0.2,
        `sphere ${i} escaped viewport bounds: (${p.x}, ${p.y})`,
      );
    }

    // Park pointer and verify cluster pulls back toward anchor
    physics.parkPointer();
    for (let i = 0; i < 40; i += 1) {
      physics.step(1 / 60);
    }
    const settled2 = physics.getBodyState(2)!.translation.x;
    assert.ok(
      Math.abs(settled2 - anchor.x) < Math.abs(pushed2 - anchor.x) + 0.2,
      `expected sphere to settle back toward anchor ${anchor.x} (settled=${settled2}, pushed=${pushed2})`,
    );
  } finally {
    physics.dispose();
  }
});
