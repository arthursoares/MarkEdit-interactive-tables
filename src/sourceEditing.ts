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
    const formatted = formatTable(region.text.split('\n').slice(0, -1).join('\n'), indented(options, region));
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

  const formatted = formatTable(target?.append ? `${region.text}\n${emptyRow}` : region.text, indented(options, region));
  if (formatted === undefined) {
    return undefined;
  }

  const anchor = target === undefined
    ? formatted.position(location.row, location.col, location.offset)
    : formatted.cellRange(target.append ? formatted.rowCount - 1 : target.row, target.col).to;
  return transaction(state, region, formatted.lines, lineColumn(formatted, anchor));
}

function indented(options: FormatOptions, region: TableRegion): FormatOptions {
  return options.availableWidth === undefined ? options
    : { ...options, availableWidth: options.availableWidth - region.indent.length };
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

export type SourceTableWidth = 'full' | 'content';

const bleedGap = 16;

class SourceLayout {
  availableWidth: number | undefined;
  private readonly view: EditorView;
  private readonly tableWidth: SourceTableWidth;
  private readonly probe: HTMLElement;

  constructor(view: EditorView, tableWidth: SourceTableWidth) {
    this.view = view;
    this.tableWidth = tableWidth;
    this.probe = view.dom.ownerDocument.createElement('span');
    this.probe.className = 'cm-tbl-source-probe';
    this.probe.setAttribute('aria-hidden', 'true');
    this.probe.textContent = '0'.repeat(10);
    view.dom.appendChild(this.probe);
    this.measure();
  }

  update(update: ViewUpdate) {
    if (update.geometryChanged || update.viewportChanged) {
      this.measure();
    }
  }

  measure() {
    this.view.requestMeasure({
      key: this,
      read: view => {
        const window = view.dom.ownerDocument.defaultView!;
        const content = view.contentDOM.getBoundingClientRect();
        const contentStyle = window.getComputedStyle(view.contentDOM);
        const contentLeft = content.left + parseFloat(contentStyle.paddingLeft);
        const contentRight = content.right - parseFloat(contentStyle.paddingRight);
        let left = 0;
        let right = 0;
        if (this.tableWidth === 'full') {
          const scroller = view.scrollDOM.getBoundingClientRect();
          const innerLeft = scroller.left + view.scrollDOM.clientLeft;
          const innerRight = innerLeft + view.scrollDOM.clientWidth;
          const gutters = view.dom.querySelector('.cm-gutters')?.getBoundingClientRect().width ?? 0;
          left = Math.max(0, contentLeft - innerLeft - gutters - bleedGap);
          right = Math.max(0, innerRight - contentRight - bleedGap);
        }

        const line = view.contentDOM.querySelector('.cm-line');
        const lineStyle = line === null ? undefined : window.getComputedStyle(line);
        const linePadding = lineStyle === undefined ? 0
          : parseFloat(lineStyle.paddingLeft) + parseFloat(lineStyle.paddingRight);
        // The probe sits outside the content, so scale its advance to the content font size
        const scale = parseFloat(contentStyle.fontSize) / parseFloat(window.getComputedStyle(this.probe).fontSize);
        const character = this.probe.getBoundingClientRect().width / 10 * (Number.isFinite(scale) ? scale : 1);
        const gutterWidth = view.dom.querySelector('.cm-gutters')?.getBoundingClientRect().width ?? 0;
        // Without wrapping the content box grows with the longest line, so size against the viewport
        const width = view.lineWrapping
          ? contentRight - contentLeft + left + right - linePadding
          : view.scrollDOM.clientWidth - gutterWidth - parseFloat(contentStyle.paddingLeft) - parseFloat(contentStyle.paddingRight) - linePadding;
        return {
          left: Math.round(left),
          right: Math.round(right),
          available: character > 0 && width > 0 ? Math.floor(width / character) : undefined,
        };
      },
      write: ({ left, right, available }, view) => {
        this.availableWidth = available;
        const style = view.dom.style;
        const changed = style.getPropertyValue('--tbl-source-bleed-left') !== `${left}px`
          || style.getPropertyValue('--tbl-source-bleed-right') !== `${right}px`;
        if (changed) {
          style.setProperty('--tbl-source-bleed-left', `${left}px`);
          style.setProperty('--tbl-source-bleed-right', `${right}px`);
          // A requestMeasure from inside a measure cycle is dropped, so queue it
          queueMicrotask(() => view.requestMeasure());
        }
      },
    });
  }

  destroy() {
    this.probe.remove();
    this.view.dom.style.removeProperty('--tbl-source-bleed-left');
    this.view.dom.style.removeProperty('--tbl-source-bleed-right');
  }
}

const sourceTheme = (fontFamily: string) => EditorView.theme({
  '.cm-line.cm-tbl-source-line': {
    fontFamily: `var(--tbl-style-source-font-family, ${fontFamily})`,
    // Margins extend the line past a narrowed content box and keep a 2ch hanging indent for wrapped rows
    marginLeft: 'calc(var(--tbl-source-bleed-left, 0px) * -1 + 2ch)',
    marginRight: 'calc(var(--tbl-source-bleed-right, 0px) * -1)',
    textIndent: '-2ch',
  },
  '.cm-tbl-source-probe': {
    position: 'absolute',
    visibility: 'hidden',
    whiteSpace: 'pre',
    pointerEvents: 'none',
    fontFamily: `var(--tbl-style-source-font-family, ${fontFamily})`,
  },
});

export function createSourceTableEditing(
  options: FormatOptions & { fontFamily: string; tableWidth?: SourceTableWidth },
): Extension {
  const layout = ViewPlugin.define(view => new SourceLayout(view, options.tableWidth ?? 'full'));
  const run = (move: TableMove) => (view: EditorView) => {
    if (move !== 'down' && completionStatus(view.state) === 'active') {
      return false;
    }

    if (view.composing || view.state.readOnly || !view.state.facet(EditorView.editable)) {
      return false;
    }

    const availableWidth = view.plugin(layout)?.availableWidth;
    const spec = moveInTable(view.state, move, { maxColumnWidth: options.maxColumnWidth, availableWidth });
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
    layout,
    sourceTheme(options.fontFamily),
  ];
}
