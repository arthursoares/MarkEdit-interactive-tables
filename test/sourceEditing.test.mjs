import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { Decoration, EditorView, keymap } from '@codemirror/view';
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

function press(marked, move, extensions = []) {
  const state = stateFor(marked, extensions);
  const spec = moveInTable(state, move, options);
  if (spec === undefined) {
    return undefined;
  }

  const transaction = state.update(spec);
  const doc = transaction.state.doc.toString();
  const head = transaction.state.selection.main.head;
  return { text: doc.slice(0, head) + caret + doc.slice(head), transaction };
}

function pressCRLF(marked, move) {
  const lines = marked.split('\n');
  const row = lines.findIndex(line => line.includes(caret));
  let state = EditorState.create({
    doc: lines.join('\r\n').replace(caret, ''),
    extensions: [markdown({ base: markdownLanguage }), EditorState.lineSeparator.of('\r\n')],
  });
  state = state.update({ selection: { anchor: state.doc.line(row + 1).from + lines[row].indexOf(caret) } }).state;

  const next = state.update(moveInTable(state, move, options)).state;
  const head = next.selection.main.head;
  const line = next.doc.lineAt(head);
  return [...next.doc.iterLines()].map((text, index) => index + 1 === line.number
    ? text.slice(0, head - line.from) + caret + text.slice(head - line.from) : text).join('\n');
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

test('CRLF documents place the caret by document position', () => {
  for (const [marked, move] of [
    [table('| a | b‸ |', '|-|-|', '| 1 | 2 |'), 'next'],
    [table('| a | b |', '|-|-|', '| 1 | 2‸ |'), 'next'],
    [table('| a | b |', '|-|-|', '| 1 | 2 |', '| ‸ |  |'), 'down'],
    [table('| a | b |', '|-|-|', '| ‸ |  |', '', 'After'), 'down'],
    [table('Intro', '', '| a | b |', '|-|-|', '| 1 | 2 |', '| ‸ |  |'), 'down'],
  ]) {
    assert.equal(pressCRLF(marked, move), press(marked, move).text);
  }

  assert.equal(pressCRLF(table('| a | b |', '|-|-|', '| 1 | 2‸ |'), 'next'),
    table('| a   | b   |', '| --- | --- |', '| 1   | 2   |', '| ‸    |     |'));
});

test('Enter exits a table nested in a list at the table indentation', () => {
  assert.equal(press(table('- item', '', '  | a | b |', '  |-|-|', '  | 1 | 2 |', '  | ‸ |  |'), 'down').text,
    table('- item', '', '  | a   | b   |', '  | --- | --- |', '  | 1   | 2   |', `  ${caret}`));
  assert.equal(press(table('- item', '', '  | a | b |', '  |-|-|', '  | ‸ |  |', '', 'After'), 'down').text,
    table('- item', '', '  | a   | b   |', '  | --- | --- |', `  ${caret}`, 'After'));
});

test('decorations on cell content survive formatting with the same text', () => {
  const marked = table('| a‸ | bb |  c |', '|-|:-:|-:|', '| 1 | 2 | 3 |', '| x |');
  const state = stateFor(marked);
  const doc = state.doc.toString();
  const targets = ['bb', 'c', 'x'].map(text => doc.indexOf(` ${text} `) + 1)
    .map((from, index) => ({ from, to: from + ['bb', 'c', 'x'][index].length }));
  const marks = Decoration.set(targets.map(({ from, to }) => Decoration.mark({ class: 'diff' }).range(from, to)));

  const { transaction } = press(marked, 'next');
  const after = transaction.state.doc.toString();
  assert.equal(after, table('| a   | bb  |   c |', '| --- | :-: | --: |', '| 1   |  2  |   3 |', '| x   |     |     |'));
  const mapped = [];
  marks.map(transaction.changes).between(0, after.length, (from, to) => { mapped.push(after.slice(from, to)); });
  assert.deepEqual(mapped, ['bb', 'c', 'x']);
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
  assert.ok(touched.length >= 1);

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
    table(`| a   | ${long}${caret} |`, `| --- | :${'-'.repeat(28)}: |`));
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
    const view = { state, composing, plugin: () => null, dispatch: spec => { view.state = view.state.update(spec).state; } };
    const tab = state.facet(keymap).flat().find(binding => binding.key === 'Tab');
    const handled = tab.run(view);
    assert.equal(handled, !composing && extra.length === 0);
    assert.equal(view.state.doc.toString() !== marked.replace(caret, ''), handled);
  }
});

test('bindings format with the measured available width and fall back to 30 before measuring', () => {
  const extension = createSourceTableEditing({ maxColumnWidth: 'auto', fontFamily: 'Menlo' });
  const marked = table(`| a‸ | ${'r'.repeat(40)} |`, '|-|-|');
  for (const [layout, dashes] of [[{ availableWidth: 20 }, 10], [{ availableWidth: undefined }, 30], [null, 30], [{ availableWidth: 100 }, 40]]) {
    const state = stateFor(marked, [extension]);
    const view = { state, composing: false, plugin: () => layout, dispatch: spec => { view.state = view.state.update(spec).state; } };
    assert.equal(state.facet(keymap).flat().find(binding => binding.key === 'Tab').run(view), true);
    assert.equal(view.state.doc.line(2).text, `| --- | ${'-'.repeat(dashes)} |`);
  }
});

test('table lines bleed into the measured side space while keeping the hanging indent', () => {
  const state = EditorState.create({ extensions: createSourceTableEditing({ ...options, fontFamily: 'Menlo' }) });
  const rule = state.facet(EditorView.styleModule).flatMap(module => module.getRules().split('\n'))
    .find(rule => rule.includes('.cm-line.cm-tbl-source-line'));
  assert.match(rule, /margin-left: calc\(var\(--tbl-source-bleed-left, 0px\) \* -1 \+ 2ch\)/);
  assert.match(rule, /margin-right: calc\(var\(--tbl-source-bleed-right, 0px\) \* -1\)/);
});
