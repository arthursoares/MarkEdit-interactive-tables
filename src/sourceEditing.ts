import { completionStatus } from '@codemirror/autocomplete';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { Prec, RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap } from '@codemirror/view';
import { formatTable, locateCell, parseRow, parseTable } from './format.ts';

import type { ChangeSpec, EditorState, Extension, TransactionSpec } from '@codemirror/state';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import type { FormatOptions, FormattedTable } from './format.ts';

export type TableMove = 'next' | 'previous' | 'down';

interface TableRegion {
  lines: { from: number; to: number; text: string }[];
  indent: string;
  text: string;
  caret: number;
}

export function tableRegionAt(state: EditorState, pos: number): TableRegion | undefined {
  const tree = syntaxTree(state);
  let table: { from: number; to: number } | undefined;
  for (const side of [-1, 1] as const) {
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === 'Table') {
        table = { from: node.from, to: node.to };
        break;
      }
    }

    if (table !== undefined) {
      break;
    }
  }

  if (table === undefined) {
    return undefined;
  }

  const first = state.doc.lineAt(table.from);
  const last = state.doc.lineAt(table.to);
  const indent = /^[ \t]*/.exec(first.text)![0];
  if (first.text.slice(0, table.from - first.from).trim() !== '' || pos < first.from || pos > last.to) {
    return undefined;
  }

  const lines = [];
  const stripped = [];
  let caret = -1;
  let offset = 0;
  for (let number = first.number; number <= last.number; number++) {
    const line = state.doc.line(number);
    const prefix = /^[ \t]*/.exec(line.text)![0].length;
    const text = line.text.slice(prefix);
    if (pos >= line.from && pos <= line.to) {
      caret = offset + Math.max(0, pos - line.from - prefix);
    }

    lines.push({ from: line.from, to: line.to, text: line.text });
    stripped.push(text);
    offset += text.length + 1;
  }

  return { lines, indent, text: stripped.join('\n'), caret };
}

export function moveInTable(state: EditorState, move: TableMove, options: FormatOptions): TransactionSpec | undefined {
  if (state.selection.ranges.length !== 1) {
    return undefined;
  }

  const region = tableRegionAt(state, state.selection.main.head);
  const location = region && locateCell(region.text, region.caret);
  const parsed = region && parseTable(region.text);
  if (region === undefined || location === undefined || parsed === undefined) {
    return undefined;
  }

  const rowCount = parsed.rows.length;
  const columns = parsed.columns;
  const row = location.row === 1 ? 0 : location.row;
  const col = Math.min(location.col, columns - 1);
  const isLastRow = row === rowCount - 1;
  const emptyRow = '|' + ' |'.repeat(columns);

  if (move === 'down' && row >= 2 && isLastRow && parsed.rows[row].every(cell => cell.text === '')) {
    const formatted = formatTable(region.text.split('\n').slice(0, -1).join('\n'), options);
    if (formatted === undefined) {
      return undefined;
    }

    const last = region.lines[region.lines.length - 1];
    const following = last.to < state.doc.length ? state.doc.lineAt(last.to + 1) : undefined;
    const extra: ChangeSpec[] = following !== undefined && following.text.trim() === ''
      ? [{ from: last.to, to: following.to }] : [];
    return transaction(state, region, [...formatted.lines, ''], { line: formatted.rowCount, column: 0 }, extra);
  }

  let target: { row: number; col: number; append: boolean } | undefined;
  if (move === 'next') {
    if (col + 1 < columns) {
      target = { row, col: col + 1, append: false };
    } else {
      const next = row === 0 ? 2 : row + 1;
      target = { row: next, col: 0, append: next >= rowCount };
    }
  } else if (move === 'previous') {
    if (col > 0) {
      target = { row, col: col - 1, append: false };
    } else if (row > 0) {
      target = { row: row === 2 ? 0 : row - 1, col: columns - 1, append: false };
    }
  } else {
    const next = row === 0 ? 2 : row + 1;
    target = { row: next, col, append: next >= rowCount };
  }

  const formatted = formatTable(target?.append ? `${region.text}\n${emptyRow}` : region.text, options);
  if (formatted === undefined) {
    return undefined;
  }

  const anchor = target === undefined
    ? formatted.position(location.row, location.col, location.offset)
    : formatted.cellRange(target.append ? formatted.rowCount - 1 : target.row, target.col).to;
  return transaction(state, region, formatted.lines, lineColumn(formatted, anchor));
}

function lineColumn(formatted: FormattedTable, offset: number): { line: number; column: number } {
  let line = 0;
  let start = 0;
  while (line < formatted.lines.length - 1 && offset > start + formatted.lines[line].length) {
    start += formatted.lines[line].length + 1;
    line++;
  }

  return { line, column: offset - start };
}

function transaction(
  state: EditorState,
  region: TableRegion,
  lines: readonly string[],
  caret: { line: number; column: number },
  extra: readonly ChangeSpec[] = [],
): TransactionSpec {
  const next = lines.map(line => region.indent + line);
  const changes: ChangeSpec[] = [];
  const shared = Math.min(next.length, region.lines.length);
  for (let index = 0; index < shared; index++) {
    const { from, text } = region.lines[index];
    const gaps = index === 1 ? undefined : cellGaps(text, next[index]);
    for (const gap of gaps ?? [{ from: 0, to: text.length, insert: next[index] }]) {
      const change = trimmedChange(text.slice(gap.from, gap.to), gap.insert);
      if (change !== undefined) {
        changes.push({ from: from + gap.from + change.from, to: from + gap.from + change.to, insert: change.insert });
      }
    }
  }

  const end = region.lines[region.lines.length - 1].to;
  if (next.length > region.lines.length) {
    changes.push({ from: end, insert: next.slice(shared).map(line => state.lineBreak + line).join('') });
  } else if (next.length < region.lines.length) {
    changes.push({ from: region.lines[shared - 1].to, to: end });
  }

  // Document positions count every line break as one character, even when lineSeparator is CRLF
  const anchor = region.lines[0].from + next.slice(0, caret.line).reduce((length, line) => length + line.length + 1, 0)
    + Math.min(region.indent.length + caret.column, next[caret.line]?.length ?? 0);
  return {
    changes: [...changes, ...extra],
    selection: { anchor },
    annotations: isolateHistory.of('full'),
    userEvent: 'input',
    scrollIntoView: true,
  };
}

// Only the text between cells changes, so decorations on cell content map through the edit
function cellGaps(text: string, replacement: string): { from: number; to: number; insert: string }[] | undefined {
  const before = parseRow(text);
  const after = parseRow(replacement);
  if (before.length === 0 || after.length < before.length
    || before.some((cell, index) => cell.text !== after[index].text)) {
    return undefined;
  }

  const last = before.length - 1;
  return before.map((cell, index) => ({
    from: index === 0 ? 0 : before[index - 1].to,
    to: cell.from,
    insert: replacement.slice(index === 0 ? 0 : after[index - 1].to, after[index].from),
  })).concat({ from: before[last].to, to: text.length, insert: replacement.slice(after[last].to) });
}

function trimmedChange(text: string, replacement: string): { from: number; to: number; insert: string } | undefined {
  let prefix = 0;
  while (prefix < text.length && prefix < replacement.length && text[prefix] === replacement[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (suffix < text.length - prefix && suffix < replacement.length - prefix
    && text[text.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]) {
    suffix++;
  }

  return prefix + suffix < Math.max(text.length, replacement.length)
    ? { from: prefix, to: text.length - suffix, insert: replacement.slice(prefix, replacement.length - suffix) }
    : undefined;
}

export function tableLineDecorations(state: EditorState, ranges: readonly { from: number; to: number }[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let last = -1;
  for (const { from, to } of ranges) {
    syntaxTree(state).iterate({
      from, to,
      enter: node => {
        if (node.name !== 'Table') {
          return;
        }

        const end = state.doc.lineAt(node.to).number;
        for (let number = state.doc.lineAt(node.from).number; number <= end; number++) {
          const line = state.doc.line(number);
          if (line.from > last) {
            builder.add(line.from, line.from, sourceLine);
            last = line.from;
          }
        }

        return false;
      },
    });
  }

  return builder.finish();
}

const sourceLine = Decoration.line({ class: 'cm-tbl-source-line' });

const sourceLines = ViewPlugin.fromClass(class {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = tableLineDecorations(view.state, view.visibleRanges);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged
      || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = tableLineDecorations(update.state, update.view.visibleRanges);
    }
  }
}, { decorations: plugin => plugin.decorations });

const sourceTheme = (fontFamily: string) => EditorView.theme({
  '.cm-line.cm-tbl-source-line': {
    fontFamily: `var(--tbl-style-source-font-family, ${fontFamily})`,
    // Margin instead of padding keeps the host's line padding; the first visual line is pulled back
    marginLeft: '2ch',
    textIndent: '-2ch',
  },
});

export function createSourceTableEditing(options: FormatOptions & { fontFamily: string }): Extension {
  const run = (move: TableMove) => (view: EditorView) => {
    if (move !== 'down' && completionStatus(view.state) === 'active') {
      return false;
    }

    if (view.composing || view.state.readOnly || !view.state.facet(EditorView.editable)) {
      return false;
    }

    const spec = moveInTable(view.state, move, options);
    if (spec === undefined) {
      return false;
    }

    view.dispatch(spec);
    return true;
  };

  return [
    Prec.high(keymap.of([
      { key: 'Tab', run: run('next'), shift: run('previous') },
      { key: 'Enter', run: run('down') },
    ])),
    sourceLines,
    sourceTheme(options.fontFamily),
  ];
}
