import assert from 'node:assert/strict';
import { test } from 'node:test';

import { displayWidth, formatTable, locateCell } from '../src/format.ts';

const format = (text, maxColumnWidth = 30) => formatTable(text, { maxColumnWidth })?.text;

test('pads columns and preserves left, right, center, and default alignment', () => {
  assert.equal(format('| a | b | c | d |\n| :- | -: | :-: | - |\n| long | 1 | mid | x |'), [
    '| a    |   b |  c  | d   |',
    '| :--- | --: | :-: | --- |',
    '| long |   1 | mid | x   |',
  ].join('\n'));
});

test('centers with the extra space on the right', () => {
  assert.equal(format('|h|\n|:-:|\n|ab|\n|abcde|').split('\n')[2], '|  ab   |');
});

test('tolerates missing outer pipes and ragged rows', () => {
  assert.equal(format('a | b\n--|--\n1 | 2 | 3\n4'), [
    '| a   | b   |     |',
    '| --- | --- | --- |',
    '| 1   | 2   | 3   |',
    '| 4   |     |     |',
  ].join('\n'));
});

test('escaped pipes and pipes inside code spans stay in their cells', () => {
  assert.equal(format('| a | b |\n|---|---|\n| x\\|y | `p|q` |\n| ``c`|`d`` | z |'), [
    '| a         | b     |',
    '| --------- | ----- |',
    '| x\\|y      | `p|q` |',
    '| ``c`|`d`` | z     |',
  ].join('\n'));
});

test('an unmatched backtick does not hide later pipes', () => {
  assert.equal(format('| a | b |\n|---|---|\n| `x | y |'), '| a   | b   |\n| --- | --- |\n| `x  | y   |');
});

test('measures CJK, emoji, and combining marks by display width', () => {
  assert.equal(displayWidth('中文'), 4);
  assert.equal(displayWidth('ｱ'), 1);
  assert.equal(displayWidth('Ａ'), 2);
  assert.equal(displayWidth('😀'), 2);
  assert.equal(displayWidth('👨‍👩‍👧'), 2);
  assert.equal(displayWidth('👍🏽'), 2);
  assert.equal(displayWidth('🇩🇪'), 2);
  assert.equal(displayWidth('❤️'), 2);
  assert.equal(displayWidth('e\u0301'), 1);
  assert.equal(format('| 中文 | x |\n|---|---|\n| abcde | 😀 |'), [
    '| 中文  | x   |',
    '| ----- | --- |',
    '| abcde | 😀  |',
  ].join('\n'));
});

test('columns wider than the cap are emitted unpadded with a minimal delimiter', () => {
  const long = 'x'.repeat(40);
  assert.equal(format(`| Name | Notes | Mid |\n|:-|:-:|-:|\n| a | ${long} | 1 |\n| bbbbbb | short | 22 |`), [
    '| Name   | Notes | Mid |',
    '| :----- | :---: | --: |',
    `| a      | ${long} |   1 |`,
    '| bbbbbb | short |  22 |',
  ].join('\n'));

  assert.equal(format('| a |\n|---|\n| 12345 |', 4), '| a |\n| --- |\n| 12345 |');
  assert.equal(format('| a |\n|---|\n| 1234 |', 4), '| a    |\n| ---- |\n| 1234 |');
  assert.equal(format(`| ${long} |\n|---|\n|  |`), `| ${long} |\n| --- |\n|  |`);
});

test('formatting is idempotent', () => {
  for (const text of [
    '| a | b | c | d |\n| :- | -: | :-: | - |\n| long | 1 | mid | x |',
    'a | b\n--|--\n1 | 2 | 3\n4',
    `| a | b |\n|:-:|--|\n| ${'y'.repeat(50)} | 中文 |\n| \`p|q\` | x\\|y |`,
    '|h|\n|:-:|\n|ab|\n|abcde|',
  ]) {
    const once = format(text);
    assert.equal(format(once), once);
    assert.equal(format(once, 5), format(format(once, 5), 5));
  }
});

test('rejects text without a delimiter row', () => {
  assert.equal(formatTable('| a |\n| b |', { maxColumnWidth: 30 }), undefined);
  assert.equal(formatTable('| a |', { maxColumnWidth: 30 }), undefined);
});

test('maps cell positions in both directions', () => {
  const text = '| a | bc |\n|-|-|\n| x | |';
  assert.deepEqual(locateCell(text, text.indexOf('bc') + 1), { row: 0, col: 1, offset: 1 });
  assert.deepEqual(locateCell(text, 0), { row: 0, col: 0, offset: 0 });
  assert.deepEqual(locateCell(text, text.length), { row: 2, col: 1, offset: 0 });

  const formatted = formatTable(text, { maxColumnWidth: 30 });
  assert.equal(formatted.text, '| a   | bc  |\n| --- | --- |\n| x   |     |');
  assert.equal(formatted.position(0, 1, 1), formatted.text.indexOf('bc') + 1);
  assert.deepEqual(formatted.cellRange(2, 1), { from: formatted.text.lastIndexOf('|     |') + 2, to: formatted.text.lastIndexOf('|     |') + 2 });
  assert.equal(formatted.position(0, 0, 99), formatted.text.indexOf('a') + 1);
});
