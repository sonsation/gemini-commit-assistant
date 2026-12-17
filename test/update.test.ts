import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/update';

test('compareVersions', () => {
  assert.ok(compareVersions('1.1.0', '1.0.8') > 0);
  assert.ok(compareVersions('v1.0.10', '1.0.9') > 0);
  assert.equal(compareVersions('v1.2.0', '1.2.0'), 0);
  assert.ok(compareVersions('1.2.0', '1.2.0-beta.1') > 0);
  assert.ok(compareVersions('1.2.0-beta.2', '1.2.0-beta.10') < 0);
  assert.ok(compareVersions('2.0', '1.9.9') > 0);
});
