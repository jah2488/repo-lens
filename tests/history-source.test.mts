import test from 'node:test';
import assert from 'node:assert/strict';
import { changedRegion } from '../scripts/history-core.mts';

test('source comparison preserves an exact changed region with shared context collapsed', () => {
  assert.deepEqual(changedRegion('first\nold\nlast', 'first\nnew\nlast'), { prefix: ['first'], removed: ['old'], added: ['new'], suffix: ['last'] });
  for (const [before, after] of [['', 'new'], ['old', ''], ['same', 'same'], ['a\na\nb', 'a\nb\nb']]) {
    const result = changedRegion(before, after);
    assert.equal([...result.prefix, ...result.removed, ...result.suffix].join('\n'), before);
    assert.equal([...result.prefix, ...result.added, ...result.suffix].join('\n'), after);
  }
});
