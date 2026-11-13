import test from 'node:test';
import assert from 'node:assert/strict';
import { boardRows, SIGNAL_KINDS } from '../../src/explorer/signal-rows.js';

const flag = (category, extra = {}) => ({ id: category, category, title: `${category} title`, status: 'active', ...extra });

test('every signal kind has a unique key and letter', () => {
  assert.equal(new Set(SIGNAL_KINDS.map(kind => kind.key)).size, SIGNAL_KINDS.length);
  assert.equal(new Set(SIGNAL_KINDS.map(kind => kind.letter)).size, SIGNAL_KINDS.length);
});

test('no flags produces no rows', () => {
  assert.deepEqual(boardRows(null), []);
  assert.deepEqual(boardRows({ flags: [] }), []);
});

test('one agency source keeps its own title', () => {
  const rows = boardRows({ flags: [flag('agency-review', { title: '9 active agency records' })] });
  assert.deepEqual(rows.map(row => [row.letter, row.title]), [['A', '9 active agency records']]);
});

test('several agency sources become one row and their counts are not added', () => {
  const rows = boardRows({ flags: [flag('agency-review', { title: '1 active agency records' }), flag('agency-review', { title: '9 active agency records' })] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Active records in 2 city sources');
  assert.doesNotMatch(rows[0].title, /10/);
});

test('expired nearby permits are left off the board', () => {
  const rows = boardRows({ flags: [flag('nearby-work'), flag('nearby-work', { status: 'expired' })] });
  assert.deepEqual(rows.map(row => [row.letter, row.title]), [['N', '1 permit on file nearby']]);
  assert.deepEqual(boardRows({ flags: [flag('nearby-work', { status: 'expired' })] }), []);
});

test('rows follow the fixed order and gaps always come last', () => {
  const rows = boardRows({ flags: [flag('data-gap'), flag('housing-context'), flag('nearby-work'),
    flag('historical', { id: 'documented-collapse-history' }), flag('agency-review'), flag('structural-review'), flag('historical', { id: 'hpd-resolved' })] });
  assert.deepEqual(rows.map(row => row.letter), ['S', 'A', 'C', 'N', 'H', '?']);
  assert.equal(rows.at(-1).title, '1 thing not checked');
});
