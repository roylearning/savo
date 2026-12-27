import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDockScale,
  formatHashForSection,
  normalizeBackdropIntensity,
  parseSectionFromHash,
} from './navigation';

test('parseSectionFromHash resolves valid routes and aliases safely', () => {
  assert.equal(parseSectionFromHash('#/analyzer'), 'analyzer');
  assert.equal(parseSectionFromHash('#/cutter'), 'cutter');
  assert.equal(parseSectionFromHash('#/clip-cutter'), 'cutter');
  assert.equal(parseSectionFromHash('#/google-drive'), 'drive');
  assert.equal(parseSectionFromHash('#/settings'), 'settings');
  assert.equal(parseSectionFromHash('#/unknown'), 'home');
  assert.equal(parseSectionFromHash(''), 'home');
});

test('formatHashForSection produces stable hash URLs', () => {
  assert.equal(formatHashForSection('home'), '#/home');
  assert.equal(formatHashForSection('history'), '#/history');
});

test('normalizeBackdropIntensity maps legacy cinema to deep and defaults safely', () => {
  assert.equal(normalizeBackdropIntensity('subtle'), 'subtle');
  assert.equal(normalizeBackdropIntensity('balanced'), 'balanced');
  assert.equal(normalizeBackdropIntensity('deep'), 'deep');
  assert.equal(normalizeBackdropIntensity('cinema'), 'deep');
  assert.equal(normalizeBackdropIntensity('invalid'), 'balanced');
});

test('computeDockScale peaks at center and falls off smoothly to 1', () => {
  assert.equal(computeDockScale(0), 1.28);
  const mid = computeDockScale(67.5);
  assert.ok(mid > 1.1 && mid < 1.28);
  assert.equal(computeDockScale(140), 1);
});
