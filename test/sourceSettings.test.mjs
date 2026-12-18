import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { defaultSourceSettings, readSettings, readSourceSettings } from '../src/settings.ts';

const read = settings => readSourceSettings({ 'extension.markeditInteractiveTables': settings });

test('source settings default to visual mode, a 30 column cap, and a monospace font', () => {
  assert.deepEqual(defaultSourceSettings, {
    defaultMode: 'visual',
    maxColumnWidth: 30,
    sourceFontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  });

  const warning = mock.method(console, 'warn', () => {});
  try {
    for (const settings of [undefined, null, {}, [], 'x', { 'extension.markeditInteractiveTables': null },
      { 'extension.markeditInteractiveTables': [] }, { 'extension.markeditInteractiveTables': {} }]) {
      assert.deepEqual(readSourceSettings(settings), defaultSourceSettings);
    }

    assert.equal(warning.mock.callCount(), 0);
  } finally {
    warning.mock.restore();
  }
});

test('source settings do not change the upstream settings shape', () => {
  assert.deepEqual(Object.keys(readSettings({
    'extension.markeditInteractiveTables': { defaultMode: 'source', maxColumnWidth: 10 },
  })).sort(), ['enabledViewModes', 'handlePosition', 'lineWrapping', 'selectionType', 'style', 'tableCreationMenu']);
});

test('defaultMode and maxColumnWidth accept valid values and warn on invalid ones independently', () => {
  assert.deepEqual(read({ defaultMode: 'source', maxColumnWidth: 12 }), {
    ...defaultSourceSettings, defaultMode: 'source', maxColumnWidth: 12,
  });

  const warning = mock.method(console, 'warn', () => {});
  try {
    for (const invalid of ['wide', true, null]) {
      assert.deepEqual(read({ defaultMode: invalid, maxColumnWidth: 12 }), { ...defaultSourceSettings, maxColumnWidth: 12 });
      assert.match(warning.mock.calls.at(-1).arguments[0], /defaultMode/);
    }

    for (const invalid of [0, -1, 2.5, '10', null, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(read({ defaultMode: 'source', maxColumnWidth: invalid }), { ...defaultSourceSettings, defaultMode: 'source' });
      assert.match(warning.mock.calls.at(-1).arguments[0], /maxColumnWidth/);
    }

    assert.equal(warning.mock.callCount(), 9);
  } finally {
    warning.mock.restore();
  }
});

test('style.sourceFontFamily is validated as a CSS font family', () => {
  const originalCSS = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  const supports = mock.fn((property, value) => property === 'font-family' && value === 'Menlo, monospace');
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports } });
  const warning = mock.method(console, 'warn', () => {});

  try {
    assert.equal(read({ style: { sourceFontFamily: 'Menlo, monospace' } }).sourceFontFamily, 'Menlo, monospace');
    assert.equal(read({ style: { fontFamily: 'Menlo, monospace' } }).sourceFontFamily, defaultSourceSettings.sourceFontFamily);
    assert.equal(read({ style: null }).sourceFontFamily, defaultSourceSettings.sourceFontFamily);
    assert.equal(warning.mock.callCount(), 0);

    for (const invalid of ['bad;', 12, null]) {
      assert.equal(read({ style: { sourceFontFamily: invalid } }).sourceFontFamily, defaultSourceSettings.sourceFontFamily);
      assert.match(warning.mock.calls.at(-1).arguments[0], /style\.sourceFontFamily/);
    }

    assert.equal(warning.mock.callCount(), 3);
  } finally {
    warning.mock.restore();
    if (originalCSS) {
      Object.defineProperty(globalThis, 'CSS', originalCSS);
    } else {
      delete globalThis.CSS;
    }
  }
});
