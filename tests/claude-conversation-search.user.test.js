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

test('message text parts cover content blocks and attachments, not just message.text', () => {
  const { getMessageTextParts } = require(scriptPath);

  const parts = getMessageTextParts({
    text: 'Sample message',
    content: [
      { type: 'text', text: 'Sample message' },
      { type: 'text', text: 'Second block' },
      { type: 'tool_use', input: {} }
    ],
    attachments: [{ file_name: 'sample.txt', extracted_content: 'Attachment body' }]
  });

  assert.deepEqual(parts, [
    'Sample message',
    'Second block',
    'sample.txt',
    'Attachment body'
  ]);
  assert.deepEqual(getMessageTextParts({}), []);
});

test('word-start matching prefers whole words and prefixes over mid-word hits', () => {
  const { findWordStartIndex } = require(scriptPath);

  assert.equal(findWordStartIndex('port mapping', 'port'), 0);
  assert.equal(findWordStartIndex('open the port now', 'port'), 9);
  assert.equal(findWordStartIndex('(port)', 'port'), 1);
  assert.equal(findWordStartIndex('import { x }', 'port'), -1);
  assert.equal(findWordStartIndex('report support', 'port'), -1);
  assert.equal(findWordStartIndex('the configuration', 'config'), 4);
  assert.equal(findWordStartIndex('zażółć ąę', 'ąę'), 7);
  assert.equal(findWordStartIndex('test (1+1)', '(1+1)'), 5);
});

test('relevance puts title and word-start hits ahead of raw substring counts', () => {
  const { compareByRelevance } = require(scriptPath);

  const substringHeavy = { name: 'Substring hits', titleMatchCount: 0, wordMatchCount: 0, matchCount: 20, updated_at: '2020-01-03' };
  const wordHits = { name: 'Word hits', titleMatchCount: 0, wordMatchCount: 2, matchCount: 2, updated_at: '2020-01-02' };
  const titleHit = { name: 'Title hit', titleMatchCount: 1, wordMatchCount: 1, matchCount: 3, updated_at: '2020-01-01' };

  const sorted = [substringHeavy, wordHits, titleHit].sort(compareByRelevance);
  assert.deepEqual(sorted.map((result) => result.name), ['Title hit', 'Word hits', 'Substring hits']);
});
