import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cycleThemePreference,
  isValidThemePreference,
  resolveEffectiveTheme,
} from './theme';

test('resolveEffectiveTheme respects explicit light and dark overrides', () => {
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('light', false), 'light');
  assert.equal(resolveEffectiveTheme('dark', true), 'dark');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
});

test('resolveEffectiveTheme follows system appearance in default mode', () => {
  assert.equal(resolveEffectiveTheme('default', true), 'dark');
  assert.equal(resolveEffectiveTheme('default', false), 'light');
});

test('cycleThemePreference loops light -> dark -> default -> light', () => {
  assert.equal(cycleThemePreference('light'), 'dark');
  assert.equal(cycleThemePreference('dark'), 'default');
  assert.equal(cycleThemePreference('default'), 'light');
});

test('isValidThemePreference validates allowed values only', () => {
  assert.equal(isValidThemePreference('light'), true);
  assert.equal(isValidThemePreference('dark'), true);
  assert.equal(isValidThemePreference('default'), true);
  assert.equal(isValidThemePreference('midnight'), false);
  assert.equal(isValidThemePreference(null), false);
});
