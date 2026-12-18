import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Annotation, EditorState, Facet, StateField } from '@codemirror/state';

const host = {
  editorView: undefined,
  codemirror: {
    langMarkdown: { markdownLanguage: { data: Facet.define() } },
    autocomplete: { autocompletion: () => [], pickedCompletion: Annotation.define() },
  },
};

let showVisual;
mock.module('../src/source.ts', {
  namedExports: {
    createSourceMode: callback => {
      showVisual = callback;
      return [];
    },
  },
});

mock.module('markedit-api', { namedExports: { MarkEdit: host } });
mock.module('codemirror-markdown-tables', { namedExports: { insertEmptyMarkdownTable: () => () => true } });

const { createTableControls } = await import('../src/menu.ts');
const renderer = StateField.define({ create: () => 'visual', update: value => value });
const editing = StateField.define({ create: () => 'source', update: value => value });

function setup(options, enabledViewModes) {
  const controls = createTableControls(renderer, [], undefined, enabledViewModes, options);
  const view = {
    state: EditorState.create({ doc: 'text', extensions: controls.extension }),
    composing: false,
    focus() {},
    dispatch(spec) { this.state = this.state.update(spec).state; },
  };

  host.editorView = view;
  const toggle = controls.menu.children.find(item => item.title === 'Show Table Source');
  return { controls, view, toggle };
}

const mode = view => view.state.field(renderer, false) ? 'visual' : view.state.field(editing, false) ? 'source' : 'none';

test('visual remains the default and source mode includes the editing extension', () => {
  const { view, toggle } = setup({ sourceEditing: editing });
  assert.equal(mode(view), 'visual');
  toggle.action();
  assert.equal(mode(view), 'source');
  assert.equal(toggle.state().isSelected, true);
  showVisual(view);
  assert.equal(mode(view), 'visual');
});

test('defaultMode source starts editors in source mode and the toggle still works', () => {
  const { view, toggle } = setup({ defaultMode: 'source', sourceEditing: editing });
  assert.equal(mode(view), 'source');
  assert.equal(toggle.state().isSelected, true);
  toggle.action();
  assert.equal(mode(view), 'visual');
  toggle.action();
  assert.equal(mode(view), 'source');
});

test('defaultMode source applies to restricted view modes and remembers a visual choice', async () => {
  const { controls, view, toggle } = setup({ defaultMode: 'source', sourceEditing: editing }, ['edit']);
  let currentMode = 'edit';
  let refresh;
  view.dom = Object.assign(new EventTarget(), {
    classList: { contains: () => false },
    ownerDocument: {
      body: { classList: { contains: () => false }, querySelector: selector => currentMode === 'preview' || selector === ':scope > .markdown-body' && currentMode !== 'edit' ? {} : null },
      defaultView: { MutationObserver: class { constructor(listener) { refresh = listener; } observe() {} disconnect() {} } },
    },
  });

  const plugin = controls.extension[1].create(view);
  try {
    assert.equal(mode(view), 'none');
    await Promise.resolve();
    assert.equal(mode(view), 'source');

    toggle.action();
    assert.equal(mode(view), 'visual');
    currentMode = 'preview';
    refresh();
    assert.equal(mode(view), 'none');
    currentMode = 'edit';
    refresh();
    assert.equal(mode(view), 'visual');
  } finally {
    plugin.destroy();
  }
});
