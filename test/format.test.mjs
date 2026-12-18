import assert from 'node:assert/strict';
import { test } from 'node:test';

import { columnCap, displayWidth, formatTable, locateCell } from '../src/format.ts';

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

test('only escaped pipes stay in cells; pipes inside code spans split cells as in GFM', () => {
  assert.equal(format('| a | b | c |\n|---|---|---|\n| x\\|y | `p|q` |'), [
    '| a    | b   | c   |',
    '| ---- | --- | --- |',
    '| x\\|y | `p  | q`  |',
  ].join('\n'));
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

test('a fixed cap pads capped columns to the cap and leaves longer cells unpadded', () => {
  const long = 'x'.repeat(40);
  assert.equal(format(`| Name | Notes | Mid |\n|:-|:-:|-:|\n| a | ${long} | 1 |\n| bbbbbb | short | 22 |`, 10), [
    '| Name   |   Notes    | Mid |',
    '| :----- | :--------: | --: |',
    `| a      | ${long} |   1 |`,
    '| bbbbbb |   short    |  22 |',
  ].join('\n'));

  assert.equal(format('| a |\n|---|\n| 12345 |', 4), '| a    |\n| ---- |\n| 12345 |');
  assert.equal(format('| a |\n|---|\n| 1234 |', 4), '| a    |\n| ---- |\n| 1234 |');
  assert.equal(format(`| ${long} |\n|---|\n|  |`), `| ${long} |\n| ${'-'.repeat(30)} |\n| ${' '.repeat(30)} |`);
});

test('delimiter dashes always match the padded column width', () => {
  const long = 'y'.repeat(50);
  for (const options of [{ maxColumnWidth: 12 }, { maxColumnWidth: 'auto', availableWidth: 60 }, { maxColumnWidth: 'auto' }]) {
    const lines = formatTable(`| ID | Requirement | Verification |\n|-|:-|-:|\n| 1 | ${long} | ok |\n| 22 | short | ${long} |`, options).lines;
    const widths = line => line.split('|').slice(1, -1).map(cell => cell.length);
    assert.deepEqual(widths(lines[1]), widths(lines[0]));
    assert.ok(/^\| -+ \| :-+ \| -+: \|$/.test(lines[1]));
  }
});

test('auto pads every column when the whole table fits the available width', () => {
  const long = 'x'.repeat(40);
  const text = `| ID | Requirement |\n|-|-|\n| 1 | ${long} |`;
  const fits = 3 + 40 + 3 * 2 + 1;
  assert.equal(formatTable(text, { maxColumnWidth: 'auto', availableWidth: fits }).text, [
    `| ID  | Requirement${' '.repeat(29)} |`,
    `| --- | ${'-'.repeat(40)} |`,
    `| 1   | ${long} |`,
  ].join('\n'));
  assert.equal(formatTable(text, { maxColumnWidth: 'auto', availableWidth: fits }).lines.every(line => line.length === fits), true);
});

test('auto finds the largest cap that fits and pads capped columns to it', () => {
  const text = `| ID | Requirement | Verification |\n|-|-|-|\n| 1 | ${'r'.repeat(60)} | ${'v'.repeat(30)} |\n| 2 | short | ok |`;
  const formatted = formatTable(text, { maxColumnWidth: 'auto', availableWidth: 50 });
  assert.equal(formatted.lines[0], `| ID  | Requirement${' '.repeat(7)} | Verification${' '.repeat(6)} |`);
  assert.equal(formatted.lines[1], `| --- | ${'-'.repeat(18)} | ${'-'.repeat(18)} |`);
  assert.equal(formatted.lines[3], `| 2   | short${' '.repeat(13)} | ok${' '.repeat(16)} |`);
  assert.equal(formatted.lines[0].length, 49);

  const tight = formatTable(text, { maxColumnWidth: 'auto', availableWidth: 20 });
  assert.equal(tight.lines[1], `| --- | ${'-'.repeat(10)} | ${'-'.repeat(10)} |`);
  assert.equal(formatTable(text, { maxColumnWidth: 'auto' }).text, formatTable(text, { maxColumnWidth: 30 }).text);
  assert.equal(columnCap([3, 60, 30], { maxColumnWidth: 'auto', availableWidth: 50 }), 18);
  assert.equal(columnCap([3, 60, 30], { maxColumnWidth: 'auto', availableWidth: 1000 }), Number.POSITIVE_INFINITY);
});

test('formatting is idempotent', () => {
  for (const text of [
    '| a | b | c | d |\n| :- | -: | :-: | - |\n| long | 1 | mid | x |',
    'a | b\n--|--\n1 | 2 | 3\n4',
    `| a | b |\n|:-:|--|\n| ${'y'.repeat(50)} | 中文 |\n| \`p\\|q\` | x\\|y |`,
    '|h|\n|:-:|\n|ab|\n|abcde|',
  ]) {
    const once = format(text);
    assert.equal(format(once), once);
    assert.equal(format(once, 5), format(format(once, 5), 5));
    for (const availableWidth of [20, 40, 80, undefined]) {
      const auto = formatTable(text, { maxColumnWidth: 'auto', availableWidth }).text;
      assert.equal(formatTable(auto, { maxColumnWidth: 'auto', availableWidth }).text, auto);
    }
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
