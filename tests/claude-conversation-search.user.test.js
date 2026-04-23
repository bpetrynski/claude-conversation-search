const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scriptPath = path.join(__dirname, '..', 'claude-conversation-search.user.js');

test('userscript file exists and exposes shortcut helpers', async () => {
  await assert.doesNotReject(async () => {
    await fs.promises.access(scriptPath, fs.constants.R_OK);
  });

  const userscript = require(scriptPath);

  assert.equal(typeof userscript.isMacPlatform, 'function');
  assert.equal(typeof userscript.isToggleShortcut, 'function');
  assert.equal(typeof userscript.getToggleShortcutLabel, 'function');
});

test('userscript metadata targets claude.ai and published GitHub URLs without chrome APIs', async () => {
  const source = await fs.promises.readFile(scriptPath, 'utf8');

  assert.match(source, /\/\/ ==UserScript==/);
  assert.match(source, /@match\s+https:\/\/claude\.ai\/\*/);
  assert.match(source, /@run-at\s+document-idle/);
  assert.match(source, /@homepageURL\s+https:\/\/github\.com\/bpetrynski\/claude-conversation-search/);
  assert.match(source, /@downloadURL\s+https:\/\/raw\.githubusercontent\.com\/bpetrynski\/claude-conversation-search\/main\/claude-conversation-search\.user\.js/);
  assert.doesNotMatch(source, /\bchrome\./);
});

test('shortcut helpers switch between Ctrl and Cmd correctly', () => {
  const { isMacPlatform, isToggleShortcut, getToggleShortcutLabel } = require(scriptPath);

  assert.equal(isMacPlatform('Win32'), false);
  assert.equal(isMacPlatform('MacIntel'), true);

  assert.equal(getToggleShortcutLabel('Win32'), 'Ctrl+Shift+F');
  assert.equal(getToggleShortcutLabel('MacIntel'), 'Cmd+Shift+F');

  assert.equal(
    isToggleShortcut({ ctrlKey: true, metaKey: false, shiftKey: true, key: 'F' }, 'Win32'),
    true
  );
  assert.equal(
    isToggleShortcut({ ctrlKey: false, metaKey: true, shiftKey: true, key: 'F' }, 'MacIntel'),
    true
  );
  assert.equal(
    isToggleShortcut({ ctrlKey: true, metaKey: false, shiftKey: false, key: 'F' }, 'Win32'),
    false
  );
});
