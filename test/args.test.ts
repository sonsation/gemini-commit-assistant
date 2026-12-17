import test from 'node:test';
import assert from 'node:assert/strict';
import { expandShortFlags } from '../src/args';

test('expandShortFlags: 결합된 짧은 플래그 분리', () => {
  assert.deepEqual(expandShortFlags(['-ar', 'strict']), ['-a', '-r', 'strict']);
  assert.deepEqual(expandShortFlags(['-a', '--review=light', '--provider', 'claude']), [
    '-a',
    '--review=light',
    '--provider',
    'claude',
  ]);
});
