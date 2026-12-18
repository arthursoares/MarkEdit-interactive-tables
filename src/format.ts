export type Alignment = 'none' | 'left' | 'right' | 'center';

export interface TableCell {
  text: string;
  from: number;
  to: number;
  segmentFrom: number;
  segmentTo: number;
}

export interface ParsedTable {
  rows: TableCell[][];
  alignments: Alignment[];
  columns: number;
}

export interface CellPosition {
  row: number;
  col: number;
  offset: number;
}

export interface FormatOptions {
  maxColumnWidth: number;
}

export interface FormattedTable {
  text: string;
  lines: string[];
  rowCount: number;
  columnCount: number;
  cellRange(row: number, col: number): { from: number; to: number };
  position(row: number, col: number, offset: number): number;
}

export const defaultMaxColumnWidth = 30;

const delimiterCell = /^:?-+:?$/;

export function parseRow(line: string): TableCell[] {
  const pipes: number[] = [];
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '\\') {
      index++;
    } else if (char === '`') {
      let run = 1;
      while (line[index + run] === '`') {
        run++;
      }

      const close = closingBackticks(line, index + run, run);
      index = (close < 0 ? index + run : close + run) - 1;
    } else if (char === '|') {
      pipes.push(index);
    }
  }

  const first = line.search(/\S/);
  const last = line.length - (line.match(/\s*$/)?.[0].length ?? 0) - 1;
  const bounds = [-1, ...pipes, line.length];
  const cells: TableCell[] = [];
  for (let index = 0; index + 1 < bounds.length; index++) {
    const segmentFrom = bounds[index] + 1;
    const segmentTo = bounds[index + 1];
    const leading = index === 0 && pipes.length > 0 && pipes[0] === first;
    const trailing = index === bounds.length - 2 && pipes.length > 0 && pipes[pipes.length - 1] === last
      && !(pipes.length === 1 && leading);
    if (leading || trailing) {
      continue;
    }

    const raw = line.slice(segmentFrom, segmentTo);
    const start = raw.search(/\S/);
    const text = raw.trim();
    const from = start < 0 ? segmentFrom : segmentFrom + start;
    cells.push({ text, from, to: from + text.length, segmentFrom, segmentTo });
  }

  return cells;
}

function closingBackticks(line: string, from: number, run: number): number {
  for (let index = from; index < line.length; index++) {
    if (line[index] !== '`') {
      continue;
    }

    let length = 1;
    while (line[index + length] === '`') {
      length++;
    }

    if (length === run) {
      return index;
    }

    index += length - 1;
  }

  return -1;
}

export function parseTable(text: string): ParsedTable | undefined {
  const lines = text.split('\n');
  if (lines.length < 2) {
    return undefined;
  }

  const rows = lines.map(parseRow);
  const delimiters = rows[1];
  if (delimiters.length === 0 || !delimiters.every(cell => delimiterCell.test(cell.text))) {
    return undefined;
  }

  const columns = Math.max(...rows.map(row => row.length));
  const alignments = Array.from({ length: columns }, (_, col): Alignment => {
    const cell = delimiters[col]?.text ?? '';
    const left = cell.startsWith(':');
    const right = cell.length > 1 && cell.endsWith(':');
    return left && right ? 'center' : left ? 'left' : right ? 'right' : 'none';
  });

  return { rows, alignments, columns };
}

export function locateCell(text: string, offset: number): CellPosition | undefined {
  const table = parseTable(text);
  if (table === undefined) {
    return undefined;
  }

  const lines = text.split('\n');
  let lineStart = 0;
  let row = 0;
  while (row < lines.length - 1 && offset > lineStart + lines[row].length) {
    lineStart += lines[row].length + 1;
    row++;
  }

  const cells = table.rows[row];
  const column = offset - lineStart;
  if (cells.length === 0) {
    return { row, col: 0, offset: 0 };
  }

  let col = cells.findIndex(cell => column <= cell.segmentTo);
  if (col < 0) {
    col = cells.length - 1;
  }

  const cell = cells[col];
  return { row, col, offset: Math.max(0, Math.min(column - cell.from, cell.to - cell.from)) };
}

export function formatTable(text: string, options: FormatOptions): FormattedTable | undefined {
  const table = parseTable(text);
  if (table === undefined) {
    return undefined;
  }

  const { rows, alignments, columns } = table;
  const contents = rows.map(row => Array.from({ length: columns }, (_, col) => row[col]?.text ?? ''));
  const widths = alignments.map((_, col) => Math.max(0, ...contents
    .filter((_, row) => row !== 1)
    .map(row => displayWidth(row[col]))));
  const capped = widths.map(width => width > options.maxColumnWidth);

  const ranges: { from: number; to: number }[][] = [];
  const lines: string[] = [];
  let offset = 0;
  contents.forEach((row, index) => {
    let line = '|';
    const cellRanges: { from: number; to: number }[] = [];
    row.forEach((content, col) => {
      let cell: string;
      let start: number;
      if (index === 1) {
        cell = delimiter(alignments[col], Math.max(3, widths[col]), capped[col]);
        start = cell.length;
      } else if (capped[col] || content === '') {
        cell = capped[col] ? content : ' '.repeat(Math.max(3, widths[col]));
        start = 0;
      } else {
        const padding = Math.max(3, widths[col]) - displayWidth(content);
        const before = alignments[col] === 'right' ? padding
          : alignments[col] === 'center' ? Math.floor(padding / 2) : 0;
        cell = ' '.repeat(before) + content + ' '.repeat(padding - before);
        start = before;
      }

      const from = offset + line.length + 1 + start;
      cellRanges.push({ from, to: from + (index === 1 ? 0 : content.length) });
      line += ` ${cell} |`;
    });

    ranges.push(cellRanges);
    lines.push(line);
    offset += line.length + 1;
  });

  const cellRange = (row: number, col: number) => ranges[row][col];
  return {
    text: lines.join('\n'),
    lines,
    rowCount: lines.length,
    columnCount: columns,
    cellRange,
    position(row, col, offset) {
      const range = cellRange(row, col);
      return Math.min(range.from + Math.max(0, offset), range.to);
    },
  };
}

function delimiter(alignment: Alignment, width: number, minimal: boolean): string {
  const colons = alignment === 'center' ? 2 : alignment === 'none' ? 0 : 1;
  const dashes = '-'.repeat(minimal ? 3 : Math.max(1, width - colons));
  return alignment === 'center' ? `:${dashes}:`
    : alignment === 'left' ? `:${dashes}`
      : alignment === 'right' ? `${dashes}:` : dashes;
}

const wideRanges: readonly [number, number][] = [
  [0x1100, 0x115F], [0x2E80, 0x303E], [0x3041, 0x33FF], [0x3400, 0x4DBF], [0x4E00, 0x9FFF],
  [0xA000, 0xA4CF], [0xA960, 0xA97F], [0xAC00, 0xD7A3], [0xF900, 0xFAFF], [0xFE10, 0xFE19],
  [0xFE30, 0xFE6F], [0xFF00, 0xFF60], [0xFFE0, 0xFFE6], [0x1F300, 0x1F64F], [0x1F900, 0x1F9FF],
  [0x20000, 0x2FFFD], [0x30000, 0x3FFFD],
];

const zeroWidth = /^[\p{M}\p{Emoji_Modifier}\u200B-\u200F\u2060\uFEFF]$/u;
const emoji = /^\p{Emoji_Presentation}$/u;
const pictographic = /^\p{Extended_Pictographic}$/u;
const regionalIndicator = /^[\u{1F1E6}-\u{1F1FF}]$/u;

export function displayWidth(text: string): number {
  let width = 0;
  let previous = '';
  let joined = false;
  let regional = false;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (joined) {
      joined = false;
    } else if (char === '\u200D') {
      joined = true;
    } else if (char === '\uFE0F') {
      if (pictographic.test(previous) && !emoji.test(previous) && !isWide(previous.codePointAt(0)!)) {
        width++;
      }
    } else if (regionalIndicator.test(char)) {
      width += regional ? 0 : 2;
      regional = !regional;
      previous = char;
      continue;
    } else if (!zeroWidth.test(char)) {
      width += emoji.test(char) || isWide(code) ? 2 : 1;
    }

    regional = false;
    previous = char;
  }

  return width;
}

function isWide(code: number): boolean {
  return wideRanges.some(([from, to]) => code >= from && code <= to);
}
