import test from 'node:test';
import assert from 'node:assert';
import { points, overs, grounded } from './logic.js';
test('scoring, overs and grounding', () => {
  assert.deepEqual([points(0,5), points(1,5), points(2,5), points(2,11)], [10,3,0,10]);
  assert.equal(overs(13), '2.1');
  assert.equal(grounded('He has 40', { runs: 4 }), false);
});
