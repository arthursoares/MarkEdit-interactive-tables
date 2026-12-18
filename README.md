# MarkEdit-interactive-tables

Interactive Markdown tables for MarkEdit, with editable cells, native row and column menus, and theme-aware styling.

## Installation

Install this extension from the [MarkEdit Extension Registry](https://markedit-app.github.io/extensions/#markedit-interactive-tables).

## Usage

See the [table editor documentation](https://github.com/MarkEdit-app/codemirror-markdown-tables#table-editor) for usage.

Additional commands are available under **Extensions > Interactive Tables**.

## Settings

Add `extension.markeditInteractiveTables` to [settings.json](https://github.com/MarkEdit-app/MarkEdit/wiki/Customization#advanced-settings). Defaults:

```json
{
  "extension.markeditInteractiveTables": {
    "tableCreationMenu": ["2x2", "3x3", "4x4"],
    "enabledViewModes": ["edit", "side-by-side", "preview", "syntax-hidden"],
    "selectionType": "codemirror",
    "handlePosition": "outside",
    "lineWrapping": "wrap",
    "defaultMode": "visual",
    "maxColumnWidth": "auto",
    "sourceTableWidth": "full",
    "style": {
      "fontFamily": "system-ui",
      "fontSize": "inherit",
      "defaultHeaderAlignment": "left",
      "sourceFontFamily": "ui-monospace, SFMono-Regular, Menlo, monospace"
    }
  }
}
```

`tableCreationMenu` controls the table suggestions shown when you type `|` at the start of a line. Sizes use `"rowsxcolumns"` (positive integers, including the header row). Use `[]` to disable `|` suggestions; the menu then uses the default sizes.

`enabledViewModes` limits interactive tables to selected [Markdown View Modes](https://github.com/MarkEdit-app/MarkEdit-preview). Use `["syntax-hidden"]` for Mixed mode only, or `[]` to keep table source in every mode. Without Preview, the editor is treated as `"edit"`.

**Show Table Source** remains available in enabled modes. Each editor preserves your source/visual choice across mode changes, including visits to excluded modes. Automatic changes do not move focus or the selection.

### Source table editing

**Show Table Source** keeps tables as Markdown text with a monospace font and lets you edit them in place:

| Key | Action |
| --- | --- |
| Tab | Format the table and move to the next cell; in the last cell, add a row |
| Shift-Tab | Format the table and move to the previous cell |
| Enter | Format the table and move down a row, adding one at the end; on an empty last row, remove it and leave the table |

Tables are formatted only when you press these keys. `defaultMode` sets whether editors open with `"visual"` or `"source"` tables.

`maxColumnWidth` limits how wide columns are padded. With `"auto"`, every column is padded when the table fits the available width; otherwise wide columns share the largest cap (at least 10 characters) that fits, and cells longer than that are left unpadded. A positive integer sets a fixed cap instead.

`sourceTableWidth` set to `"full"` lets table lines use the editor's full width, past a narrowed content area such as the Readable Width extension. Use `"content"` to keep them inside the content area.

These options apply only to tables and their cells:

| Setting | Values |
| --- | --- |
| `selectionType` | `"codemirror"` (drawn selections), `"native"` (browser selections) |
| `handlePosition` | `"outside"`, `"inside"` |
| `lineWrapping` | `"wrap"`, `"nowrap"` |

Omitted values use defaults, only the listed settings are supported.

### Styling

The `style` object supports:

| Setting | Values |
| --- | --- |
| `fontFamily` | CSS font family, e.g. `"Menlo, monospace"` |
| `fontSize` | CSS font size, e.g. `"14px"`, `"1.2em"`, or `"inherit"` |
| `defaultHeaderAlignment` | `"left"`, `"center"`, `"right"` for columns without explicit alignment |
| `sourceFontFamily` | CSS font family for table lines in source mode |

For more control, use a [custom stylesheet](https://github.com/MarkEdit-app/MarkEdit/wiki/Customization#editor-appearance-and-behavior):

```css
:root {
  --tbl-style-font-family: "Menlo", monospace;
  --tbl-style-font-size: 14px;
  --tbl-style-default-header-alignment: center;
  --tbl-style-source-font-family: "Menlo", monospace;
  --tbl-theme-border-color: #888;
}
```

CSS variables override matching settings. Restart MarkEdit after changing settings or the stylesheet.

## Building

```
yarn install
yarn lint
yarn test
yarn build
```

`yarn build` also deploys the extension to your local MarkEdit installation.

`yarn lint:fix` to apply automatic style fixes.
