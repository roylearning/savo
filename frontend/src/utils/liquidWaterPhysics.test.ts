import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeMetaballGeometry,
  createLiquidState,
  startLiquidFlow,
  stepLiquidWaterState,
} from './liquidWaterPhysics';

test('moving right stretches leading right edge far ahead of trailing left edge', () => {
  let state = createLiquidState(4, 68);
  state = startLiquidFlow(state, 196, 260);

  for (let i = 0; i < 6; i += 1) {
    state = stepLiquidWaterState(state, 196, 260, 1 / 60);
  }

  const stretchedWidth = state.right - state.left;
  assert.ok(
    stretchedWidth > 64 * 1.35,
    `expected horizontal stretch > 86px, got ${stretchedWidth.toFixed(1)}px`,
  );
  assert.ok(state.right > 130, 'leading right edge should rush forward');
  assert.ok(state.left < 95, 'trailing left edge should lag viscously behind');
  assert.equal(state.settled, false);
});

test('moving left mirrors stretching symmetrically with left edge leading', () => {
  let state = createLiquidState(196, 260);
  state = startLiquidFlow(state, 4, 68);

  for (let i = 0; i < 6; i += 1) {
    state = stepLiquidWaterState(state, 4, 68, 1 / 60);
  }

  const stretchedWidth = state.right - state.left;
  assert.ok(
    stretchedWidth > 64 * 1.35,
    `expected horizontal stretch > 86px, got ${stretchedWidth.toFixed(1)}px`,
  );
  assert.ok(state.left < 130, 'leading left edge should rush leftward');
  assert.ok(state.right > 165, 'trailing right edge should lag behind');
});

test('liquid blob smoothly contracts and converges onto exact destination width', () => {
  let state = createLiquidState(4, 52); // narrow "All"
  state = startLiquidFlow(state, 160, 290); // wide "Trimmed Clips"

  for (let i = 0; i < 120; i += 1) {
    state = stepLiquidWaterState(state, 160, 290, 1 / 60);
  }

  assert.equal(state.settled, true);
  assert.ok(Math.abs(state.left - 160) < 0.01);
  assert.ok(Math.abs(state.right - 290) < 0.01);
});

test('metaball geometry pinches bridge neck and swells lead bulb while flowing', () => {
  const resting = createLiquidState(10, 74);
  const restGeo = computeMetaballGeometry(resting, 64, 42);

  let flowing = createLiquidState(10, 74);
  flowing = startLiquidFlow(flowing, 190, 254);
  for (let i = 0; i < 7; i += 1) {
    flowing = stepLiquidWaterState(flowing, 190, 254, 1 / 60);
  }
  const flowGeo = computeMetaballGeometry(flowing, 64, 42);

  assert.ok(flowGeo.stretchRatio > 0.35, 'flow stretch ratio should rise sharply mid-flight');
  assert.ok(
    flowGeo.bridgeHeight < restGeo.bridgeHeight * 0.85,
    'connecting water bridge should thin into an organic neck while stretched',
  );
  assert.ok(
    flowGeo.leadRy > flowGeo.trailRy,
    'leading droplet bulb should pool fuller than draining trailing tail',
  );
});

test('large dt spikes are clamped cleanly with zero instability', () => {
  let state = createLiquidState(4, 68);
  state = startLiquidFlow(state, 180, 244);
  state = stepLiquidWaterState(state, 180, 244, 5.0);

  assert.ok(Number.isFinite(state.left));
  assert.ok(Number.isFinite(state.right));
  assert.ok(state.right > state.left);
  assert.ok(state.left >= -20 && state.right <= 300);
});

test('rapid mid-flight direction reversal preserves continuity and converges smoothly', () => {
  let state = createLiquidState(16, 56); // Home
  state = startLiquidFlow(state, 286, 326); // Drive

  for (let i = 0; i < 4; i += 1) {
    state = stepLiquidWaterState(state, 286, 326, 1 / 60);
  }
  const midLeft = state.left;
  const midRight = state.right;

  // Rapidly redirect back toward Analyzer mid-flight
  state = startLiquidFlow(state, 70, 110);
  assert.equal(state.left, midLeft, 'redirect should preserve live left edge without snapping');
  assert.equal(state.right, midRight, 'redirect should preserve live right edge without snapping');
  assert.equal(state.direction, -1);

  for (let i = 0; i < 150; i += 1) {
    state = stepLiquidWaterState(state, 70, 110, 1 / 60);
  }
  assert.equal(state.settled, true);
  assert.equal(state.colorProgress, 1);
  assert.ok(Math.abs(state.left - 70) < 0.01);
  assert.ok(Math.abs(state.right - 110) < 0.01);
});

test('colorProgress advances monotonically and chromatic dispersion vanishes on settle', () => {
  let state = createLiquidState(16, 56);
  state = startLiquidFlow(state, 178, 218);

  let prevProgress = 0;
  let sawDispersion = false;
  let sawRipple = false;

  for (let i = 0; i < 120; i += 1) {
    state = stepLiquidWaterState(state, 178, 218, 1 / 60);
    const geo = computeMetaballGeometry(state, 40, 44, 2);
    assert.ok(
      geo.colorProgress >= prevProgress - 1e-6,
      'colorProgress must blend forward without jumping backwards',
    );
    prevProgress = geo.colorProgress;
    if (Math.abs(geo.dispersionOffset) > 0.25) sawDispersion = true;
    if (geo.rippleScale > 0.5) sawRipple = true;
    if (state.settled) {
      assert.equal(geo.colorProgress, 1);
      assert.ok(Math.abs(geo.dispersionOffset) < 0.001, 'dispersion must vanish at rest');
      assert.equal(geo.rippleScale, 0, 'turbulence ripple must drop strictly to 0 at rest');
      break;
    }
  }

  assert.equal(sawDispersion, true, 'expected subtle edge dispersion while travelling');
  assert.equal(sawRipple, true, 'expected subtle liquid-edge ripple while travelling');
  assert.equal(state.settled, true);
});
