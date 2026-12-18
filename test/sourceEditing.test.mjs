import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';

import { createSourceTableEditing, moveInTable, tableLineDecorations } from '../src/sourceEditing.ts';

const options = { maxColumnWidth: 30 };
const caret = '‸';

function stateFor(marked, extensions = []) {
  const anchor = marked.indexOf(caret);
  return EditorState.create({
    doc: marked.replace(caret, ''),
    selection: { anchor },
    extensions: [markdown({ base: markdownLanguage }), ...extensions],
  });
}

function press(marked, move) {
  const state = stateFor(marked);
  const spec = moveInTable(state, move, options);
  if (spec === undefined) {
    return undefined;
  }

  const transaction = state.update(spec);
  const doc = transaction.state.doc.toString();
  const head = transaction.state.selection.main.head;
  return { text: doc.slice(0, head) + caret + doc.slice(head), transaction };
}

const table = (...rows) => rows.join('\n');

test('Tab formats and moves to the end of the next cell', () => {
  assert.equal(press(table('| a‸ | bb |', '|-|-|', '| 1 | 2 |'), 'next').text,
    table('| a   | bb‸  |', '| --- | --- |', '| 1   | 2   |'));
});

test('Tab skips the delimiter row', () => {
  assert.equal(press(table('| a | b‸ |', '|-|-|', '| 1 | 2 |'), 'next').text,
    table('| a   | b   |', '| --- | --- |', '| 1‸   | 2   |'));
  assert.equal(press(table('| a | b |', '|-‸|-|', '| 1 | 2 |'), 'next').text,
    table('| a   | b‸   |', '| --- | --- |', '| 1   | 2   |'));
});

test('Tab into an empty cell lands right after the opening pipe and space', () => {
  assert.equal(press(table('| a‸ | |', '|-|-:|'), 'next').text,
    table('| a   | ‸    |', '| --- | --: |'));
});

test('Tab in the last cell appends a row and moves into its first cell', () => {
  assert.equal(press(table('Intro', '', '| a | b |', '|-|-|', '| 1 | 2‸ |', '', 'After'), 'next').text,
    table('Intro', '', '| a   | b   |', '| --- | --- |', '| 1   | 2   |', '| ‸    |     |', '', 'After'));
});

test('Shift-Tab moves to the previous cell, across rows, and stays at the first cell', () => {
  assert.equal(press(table('| a | b‸ |', '|-|-|'), 'previous').text,
    table('| a‸   | b   |', '| --- | --- |'));
  assert.equal(press(table('| a | b |', '|-|-|', '| ‸1 | 2 |'), 'previous').text,
    table('| a   | b‸   |', '| --- | --- |', '| 1   | 2   |'));
  assert.equal(press(table('| a‸b | c |', '|-|-|'), 'previous').text,
    table('| a‸b  | c   |', '| --- | --- |'));
});

test('Enter moves to the same column in the next row, creating one at the end', () => {
  assert.equal(press(table('| a | b‸ |', '|-|-|', '| 1 | 2 |'), 'down').text,
    table('| a   | b   |', '| --- | --- |', '| 1   | 2‸   |'));
  assert.equal(press(table('| a | b |', '|-|-|', '| 1 | 2‸ |'), 'down').text,
    table('| a   | b   |', '| --- | --- |', '| 1   | 2   |', '|     | ‸    |'));
});

test('Enter on an empty last row removes it and exits the table', () => {
  assert.equal(press(table('| a | b |', '|-|-|', '| 1 | 2 |', '| ‸ |  |'), 'down').text,
    table('| a   | b   |', '| --- | --- |', '| 1   | 2   |', caret));
  assert.equal(press(table('| a | b |', '|-|-|', '| ‸ |  |', '', 'After'), 'down').text,
    table('| a   | b   |', '| --- | --- |', caret, 'After'));
});

test('Enter on an empty row that is not last just moves down', () => {
  assert.equal(press(table('| a | b |', '|-|-|', '| ‸ | |', '| 1 | 2 |'), 'down').text,
    table('| a   | b   |', '| --- | --- |', '|     |     |', '| 1‸   | 2   |'));
});

test('outside tables, in multiple selections, and in invalid tables the keys fall through', () => {
  for (const move of ['next', 'previous', 'down']) {
    assert.equal(press(table('Text‸', '', '| a | b |', '|-|-|'), move), undefined);
    assert.equal(press(table('| a | b |', '|-|-|', '', '‸'), move), undefined);
    assert.equal(press('| a‸ | b |\n| c | d |', move), undefined);
    assert.equal(press(table('```', '| a‸ | b |', '|-|-|', '```'), move), undefined);
  }

  const state = EditorState.create({
    doc: table('| a | b |', '|-|-|'),
    selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(6)]),
    extensions: [markdown({ base: markdownLanguage }), EditorState.allowMultipleSelections.of(true)],
  });
  assert.equal(moveInTable(state, 'next', options), undefined);
});

test('each key press is one isolated input transaction with minimal changes', () => {
  const { transaction } = press(table('Before', '', '| a‸ | b |', '|---|---|', '| 1 | 2 |'), 'next');
  assert.equal(transaction.isUserEvent('input'), true);
  assert.equal(transaction.annotation(isolateHistory), 'full');
  const touched = [];
  transaction.changes.iterChanges((from, to) => touched.push([from, to]));
  assert.ok(touched.every(([from]) => from > 'Before\n\n| a'.length - 1));
  assert.ok(touched.length >= 1 && touched.length <= 3);

  const unchanged = press(table('| a   | b‸   |', '| --- | --- |', '| 1   | 2   |'), 'down').transaction;
  assert.equal(unchanged.docChanged, false);
});

test('indented tables keep their indentation', () => {
  assert.equal(press(table('  | a‸ | b |', '  |-|-|'), 'next').text,
    table('  | a   | b‸   |', '  | --- | --- |'));
});

test('caps wide columns while moving', () => {
  const long = 'x'.repeat(40);
  assert.equal(press(table(`| a‸ | ${long} |`, '|-|:-:|'), 'next').text,
    table(`| a   | ${long}${caret} |`, '| --- | :---: |'));
});

test('line decorations mark every table line and nothing else', () => {
  const state = stateFor(table('Intro', '', '| a | b |', '|-|-|', '| 1 | 2 |', '', 'After‸', '', '| c |', '| - |'));
  const lines = [];
  tableLineDecorations(state, [{ from: 0, to: state.doc.length }]).between(0, state.doc.length, (from, to, value) => {
    assert.equal(from, to);
    assert.equal(value.spec.class, 'cm-tbl-source-line');
    lines.push(state.doc.lineAt(from).number);
  });
  assert.deepEqual(lines, [3, 4, 5, 9, 10]);
});

test('the extension registers Tab, Shift-Tab, and Enter above default keymaps with a monospace theme', () => {
  const state = EditorState.create({
    extensions: [keymap.of([{ key: 'Tab', run: () => false }]), createSourceTableEditing({ ...options, fontFamily: 'Menlo' })],
  });
  const bindings = state.facet(keymap).flat();
  assert.deepEqual(bindings.slice(0, 2).map(binding => binding.key), ['Tab', 'Enter']);
  assert.equal(typeof bindings[0].shift, 'function');

  const rules = state.facet(EditorView.styleModule).flatMap(module => module.getRules().split('\n'))
    .filter(rule => rule.includes('cm-tbl-source-line'));
  assert.equal(rules.length, 1);
  assert.match(rules[0], /font-family: var\(--tbl-style-source-font-family, Menlo\)/);
  assert.match(rules[0], /text-indent: -2ch/);
});

test('bindings ignore composition and non-editable editors', () => {
  const extension = createSourceTableEditing({ ...options, fontFamily: 'Menlo' });
  const marked = table('| a‸ | b |', '|-|-|');
  for (const [composing, extra] of [[true, []], [false, [EditorState.readOnly.of(true)]], [false, [EditorView.editable.of(false)]], [false, []]]) {
    const state = stateFor(marked, [extension, ...extra]);
    const view = { state, composing, dispatch: spec => { view.state = view.state.update(spec).state; } };
    const tab = state.facet(keymap).flat().find(binding => binding.key === 'Tab');
    const handled = tab.run(view);
    assert.equal(handled, !composing && extra.length === 0);
    assert.equal(view.state.doc.toString() !== marked.replace(caret, ''), handled);
  }
});
