import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRestingPillStyle,
  easeLiquidColor,
  getNavSectionTint,
  hexToRgb,
  lerpLiquidTint,
  NAV_SECTION_ACCENTS,
  resolveLiquidTint,
  rgbaToCss,
} from './liquidGlassColors';

test('hexToRgb parses 6-digit and 3-digit hex colours safely with fallback', () => {
  assert.deepEqual(hexToRgb('#0284c7'), { r: 2, g: 132, b: 199 });
  assert.deepEqual(hexToRgb('#fff'), { r: 255, g: 255, b: 255 });
  assert.deepEqual(hexToRgb('not-a-hex'), { r: 2, g: 132, b: 199 });
});

test('lerpLiquidTint smoothly interpolates every channel between distinct section hues', () => {
  const from = getNavSectionTint('home', 'dark');
  const to = getNavSectionTint('history', 'dark');

  const start = lerpLiquidTint(from, to, 0);
  const mid = lerpLiquidTint(from, to, 0.5);
  const end = lerpLiquidTint(from, to, 1);

  assert.equal(rgbaToCss(start.rim), rgbaToCss(from.rim));
  assert.equal(rgbaToCss(end.rim), rgbaToCss(to.rim));
  assert.ok(
    mid.accent.r > Math.min(from.accent.r, to.accent.r) &&
      mid.accent.r < Math.max(from.accent.r, to.accent.r),
    'midpoint tint accent red channel should lie strictly between home and history',
  );
  assert.ok(
    mid.rim.g > Math.min(from.rim.g, to.rim.g) &&
      mid.rim.g < Math.max(from.rim.g, to.rim.g),
    'midpoint rim green channel should blend continuously during motion',
  );
});

test('all navigation sections resolve distinct light and dark glass palettes', () => {
  const sections = Object.keys(NAV_SECTION_ACCENTS) as Array<
    keyof typeof NAV_SECTION_ACCENTS
  >;
  const lightRims = new Set(sections.map((s) => rgbaToCss(getNavSectionTint(s, 'light').rim)));
  const darkRims = new Set(sections.map((s) => rgbaToCss(getNavSectionTint(s, 'dark').rim)));

  assert.equal(lightRims.size, sections.length);
  assert.equal(darkRims.size, sections.length);
});

test('buildRestingPillStyle returns valid translucent glass CSS for both themes', () => {
  const lightTint = resolveLiquidTint('#7c3aed', 'light');
  const darkTint = resolveLiquidTint('#a78bfa', 'dark');

  const lightStyle = buildRestingPillStyle(lightTint, 'light');
  const darkStyle = buildRestingPillStyle(darkTint, 'dark');

  assert.ok(lightStyle.background.startsWith('linear-gradient('));
  assert.ok(darkStyle.background.startsWith('linear-gradient('));
  assert.ok(lightStyle.borderColor.startsWith('rgba('));
  assert.ok(darkStyle.boxShadow.includes('rgba('));
});

test('easeLiquidColor is clamped responsive ease-out curve flooding destination hue early', () => {
  assert.equal(easeLiquidColor(-0.5), 0);
  assert.equal(easeLiquidColor(0), 0);
  assert.equal(easeLiquidColor(1), 1);
  assert.equal(easeLiquidColor(1.4), 1);
  assert.ok(easeLiquidColor(0.25) > 0.25, 'destination hue should begin pouring visibly early');
  assert.ok(easeLiquidColor(0.5) > 0.7, 'midpoint should already show clear destination tint');
  assert.ok(easeLiquidColor(0.75) > easeLiquidColor(0.5));
});

test('buildPouringGradientStops leads with destination colour in travel direction', async () => {
  const { buildPouringGradientStops } = await import('./liquidGlassColors');
  const from = getNavSectionTint('home', 'dark');
  const to = getNavSectionTint('history', 'dark');

  const right = buildPouringGradientStops(from, to, 0.25, true);
  const left = buildPouringGradientStops(from, to, 0.25, false);

  assert.ok(
    Math.abs(right.end.r - to.bottom.r) < Math.abs(right.start.r - to.bottom.r),
    'when moving right, right leading stop should be closer to destination hue than left tail',
  );
  assert.ok(
    Math.abs(left.start.r - to.bottom.r) < Math.abs(left.end.r - to.bottom.r),
    'when moving left, left leading stop should be closer to destination hue than right tail',
  );
});
