import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';

const autocomplete = await import('@codemirror/autocomplete');
let status = null;
mock.module('@codemirror/autocomplete', {
  namedExports: { ...autocomplete, completionStatus: () => status },
});

const { markdown, markdownLanguage } = await import('@codemirror/lang-markdown');
const { createSourceTableEditing } = await import('../src/sourceEditing.ts');

test('Tab and Shift-Tab leave an active completion to the host; Enter is unaffected', () => {
  const doc = '| a | b |\n|-|-|';
  const state = EditorState.create({
    doc, selection: { anchor: 3 },
    extensions: [markdown({ base: markdownLanguage, addKeymap: false }), createSourceTableEditing({ maxColumnWidth: 30, fontFamily: 'Menlo' })],
  });
  const bindings = state.facet(keymap).flat();
  const tab = bindings.find(binding => binding.key === 'Tab');
  const enter = bindings.find(binding => binding.key === 'Enter');
  const view = () => ({ state, composing: false, plugin: () => null, dispatch: mock.fn() });

  for (const value of ['active', 'pending', null]) {
    status = value;
    assert.equal(tab.run(view()), value !== 'active');
    assert.equal(tab.shift(view()), value !== 'active');
    assert.equal(enter.run(view()), true);
  }
});
