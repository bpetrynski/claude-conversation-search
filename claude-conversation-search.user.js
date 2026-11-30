// ==UserScript==
// @name         Claude Conversation Search
// @namespace    https://github.com/bpetrynski/claude-conversation-search
// @version      1.0.2
// @description  Full-text search across your Claude conversations with local caching
// @match        https://claude.ai/*
// @run-at       document-idle
// @grant        none
// @noframes
// @homepageURL  https://github.com/bpetrynski/claude-conversation-search
// @supportURL   https://github.com/bpetrynski/claude-conversation-search/issues
// @downloadURL  https://raw.githubusercontent.com/bpetrynski/claude-conversation-search/main/claude-conversation-search.user.js
// @updateURL    https://raw.githubusercontent.com/bpetrynski/claude-conversation-search/main/claude-conversation-search.user.js
// @license      MIT
// ==/UserScript==

(function(factory) {
  const api = factory();

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      isMacPlatform: api.isMacPlatform,
      isToggleShortcut: api.isToggleShortcut,
      getToggleShortcutLabel: api.getToggleShortcutLabel,
      getMessageTextParts: api.getMessageTextParts,
      findWordStartIndex: api.findWordStartIndex,
      compareByRelevance: api.compareByRelevance
    };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    api.bootstrap();
  }
})(function() {
  function resolvePlatform(platform) {
    if (typeof platform === 'string') {
      return platform;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.platform === 'string') {
      return navigator.platform;
    }

    return '';
  }

  function isMacPlatform(platform) {
    return /Mac|iPhone|iPad|iPod/i.test(resolvePlatform(platform));
  }

  function isToggleShortcut(event, platform) {
    const key = typeof event?.key === 'string' ? event.key.toLowerCase() : '';
    const modifierPressed = isMacPlatform(platform) ? Boolean(event?.metaKey) : Boolean(event?.ctrlKey);

    return modifierPressed && Boolean(event?.shiftKey) && key === 'f';
  }

  function getToggleShortcutLabel(platform) {
    return isMacPlatform(platform) ? 'Cmd+Shift+F' : 'Ctrl+Shift+F';
  }

  function getToggleShortcutMarkup(platform) {
    if (isMacPlatform(platform)) {
      return 'Press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> to toggle';
    }

    return 'Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> to toggle';
  }

  // Single source of truth for what counts as a message's searchable text,
  // shared by indexing and per-message match counting so they never diverge.
  function getMessageTextParts(message) {
    const parts = [];

    if (message?.text) {
      parts.push(message.text);
    }

    if (Array.isArray(message?.content)) {
      for (const content of message.content) {
        if (content.type === 'text' && content.text) {
          parts.push(content.text);
        }
      }
    }

    if (Array.isArray(message?.attachments)) {
      for (const attachment of message.attachments) {
        if (attachment.file_name) {
          parts.push(attachment.file_name);
        }
        if (attachment.extracted_content) {
          parts.push(attachment.extracted_content);
        }
      }
    }

    return [...new Set(parts)];
  }

  function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Index of the first occurrence of `term` at the start of a word, or -1.
  // Ranks "port" above "import"/"report" while keeping prefix search for
  // longer or inflected words ("config" -> "configuration").
  function findWordStartIndex(lowerText, term) {
    const match = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(term)}`, 'u').exec(lowerText);
    return match ? match.index + match[1].length : -1;
  }

  function compareByRelevance(a, b) {
    return (b.titleMatchCount - a.titleMatchCount)
      || (b.wordMatchCount - a.wordMatchCount)
      || (b.matchCount - a.matchCount)
      || (new Date(b.updated_at) - new Date(a.updated_at));
  }

  function bootstrap() {
    'use strict';

    if (window.__claudeConversationSearchUserscriptLoaded) {
      return;
    }
    window.__claudeConversationSearchUserscriptLoaded = true;

    const CONFIG = {
      batchSize: 30,
      delayBetweenBatches: 100,
      searchDebounceMs: 300
    };

    const STYLE_ID = 'claude-search-userscript-styles';
    const DB_NAME = 'ClaudeConversationSearch';
    const DB_VERSION = 1;
    const CONVERSATIONS_STORE = 'conversations';
    const METADATA_STORE = 'metadata';
    const STYLES = String.raw`/* Claude Search Extension Styles */

/* Toggle button */
#claude-search-toggle {
  position: fixed;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  z-index: 99999;
  background: #d97706;
  color: white;
  border: none;
  padding: 12px 8px;
  border-radius: 8px 0 0 8px;
  cursor: pointer;
  font-size: 14px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  box-shadow: -2px 0 8px rgba(0, 0, 0, 0.15);
  transition: background 0.2s, right 0.3s ease;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

#claude-search-toggle svg {
  transform: rotate(90deg);
}

#claude-search-toggle span {
  writing-mode: vertical-rl;
  text-orientation: mixed;
}

#claude-search-toggle:hover {
  background: #b45309;
  transform: translateY(-50%);
}

#claude-search-toggle.drawer-open {
  right: 420px;
}

/* Drawer container */
#claude-search-drawer {
  position: fixed;
  top: 0;
  right: -420px;
  width: 420px;
  height: 100vh;
  background: #fafaf9;
  border-left: 1px solid #e7e5e4;
  box-shadow: -4px 0 20px rgba(0, 0, 0, 0.1);
  z-index: 99998;
  transition: right 0.3s ease;
  display: flex;
  flex-direction: column;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

#claude-search-drawer.open {
  right: 0;
}

/* Header */
.search-drawer-header {
  padding: 16px 20px;
  background: white;
  border-bottom: 1px solid #e7e5e4;
  flex-shrink: 0;
}

.search-drawer-header h2 {
  margin: 0 0 12px 0;
  font-size: 16px;
  font-weight: 600;
  color: #1c1917;
  display: flex;
  align-items: center;
  gap: 8px;
}

.search-drawer-header h2 svg {
  width: 18px;
  height: 18px;
}

/* Search input */
.search-input-container {
  position: relative;
}

.search-input-container input {
  width: 100%;
  padding: 10px 12px 10px 36px;
  border: 1px solid #d6d3d1;
  border-radius: 8px;
  font-size: 14px;
  outline: none;
  transition: border-color 0.2s, box-shadow 0.2s;
  box-sizing: border-box;
  background: white;
  color: #1c1917;
}

.search-input-container input:focus {
  border-color: #d97706;
  box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.1);
}

.search-input-container input::placeholder {
  color: #a8a29e;
}

.search-icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 16px;
  color: #78716c;
}

/* Stats bar */
.search-stats {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 20px;
  background: #f5f5f4;
  border-top: 1px solid #e7e5e4;
  font-size: 12px;
  color: #78716c;
  flex-shrink: 0;
}

.search-stats-count {
  font-weight: 500;
}

.sync-button {
  background: none;
  border: 1px solid #d6d3d1;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
  color: #57534e;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  gap: 4px;
}

.sync-button:hover {
  background: white;
  border-color: #d97706;
  color: #d97706;
}

.sync-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.sync-button.syncing svg {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* Sort bar */
.search-sort-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 20px;
  background: white;
  border-bottom: 1px solid #e7e5e4;
  font-size: 12px;
  color: #57534e;
  flex-shrink: 0;
}

.search-sort-bar label {
  font-weight: 500;
  white-space: nowrap;
}

.search-sort-bar select {
  flex: 1;
  padding: 4px 8px;
  border: 1px solid #d6d3d1;
  border-radius: 4px;
  font-size: 12px;
  color: #1c1917;
  background: white;
  outline: none;
  cursor: pointer;
}

.search-sort-bar select:focus {
  border-color: #d97706;
}

/* Results container */
.search-results {
  flex: 1;
  overflow-y: auto;
  padding: 12px 0;
}

/* Empty states */
.search-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  color: #78716c;
  text-align: center;
}

.search-empty-state svg {
  width: 48px;
  height: 48px;
  margin-bottom: 16px;
  opacity: 0.5;
}

.search-empty-state h3 {
  margin: 0 0 8px 0;
  font-size: 14px;
  font-weight: 600;
  color: #57534e;
}

.search-empty-state p {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
}

/* Result item */
.search-result-item {
  padding: 12px 20px;
  border-bottom: 1px solid #e7e5e4;
  cursor: pointer;
  transition: background 0.15s;
}

.search-result-item:hover {
  background: #f5f5f4;
}

.search-result-item:last-child {
  border-bottom: none;
}

.result-title {
  font-size: 14px;
  font-weight: 500;
  color: #1c1917;
  margin: 0 0 4px 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.result-meta {
  font-size: 11px;
  color: #78716c;
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.result-meta .match-count {
  background: #fef3c7;
  color: #92400e;
  padding: 1px 6px;
  border-radius: 10px;
  font-weight: 500;
}

.result-snippet {
  font-size: 13px;
  color: #57534e;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.result-snippet mark {
  background: #fef3c7;
  color: #92400e;
  padding: 0 2px;
  border-radius: 2px;
}

.result-sender {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: #78716c;
  margin-bottom: 4px;
}

.result-sender.human {
  color: #2563eb;
}

.result-sender.assistant {
  color: #d97706;
}

/* Sync progress */
.sync-progress {
  padding: 16px 20px;
  background: #fffbeb;
  border-top: 1px solid #fde68a;
  flex-shrink: 0;
}

.sync-progress-bar {
  height: 4px;
  background: #fef3c7;
  border-radius: 2px;
  overflow: hidden;
  margin-bottom: 8px;
}

.sync-progress-fill {
  height: 100%;
  background: #d97706;
  border-radius: 2px;
  transition: width 0.3s ease;
}

.sync-progress-text {
  font-size: 12px;
  color: #92400e;
}

/* Settings section */
.search-settings {
  padding: 12px 20px;
  border-top: 1px solid #e7e5e4;
  background: white;
  flex-shrink: 0;
}

.settings-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: #57534e;
}

/* Storage info with dropdown */
.storage-info {
  position: relative;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11px;
  color: #78716c;
}

.storage-info:hover {
  background: #f5f5f4;
}

#storage-size::after {
  content: ' ▾';
  font-size: 9px;
}

.storage-menu {
  display: none;
  position: absolute;
  bottom: 100%;
  right: 0;
  margin-bottom: 4px;
  background: white;
  border: 1px solid #e7e5e4;
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  overflow: hidden;
  z-index: 10;
}

.storage-menu.open {
  display: block;
}

.storage-menu button {
  display: block;
  width: 100%;
  padding: 8px 16px;
  background: none;
  border: none;
  font-size: 12px;
  color: #dc2626;
  cursor: pointer;
  white-space: nowrap;
  text-align: left;
}

.storage-menu button:hover {
  background: #fef2f2;
}

/* Loading spinner */
.loading-spinner {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px;
}

.loading-spinner::after {
  content: '';
  width: 24px;
  height: 24px;
  border: 2px solid #e7e5e4;
  border-top-color: #d97706;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

/* Keyboard shortcut hint */
.keyboard-hint {
  font-size: 11px;
  color: #292524;
  margin-top: 8px;
}

.keyboard-hint kbd {
  background: #f5f5f4;
  border: 1px solid #d6d3d1;
  border-radius: 3px;
  padding: 1px 4px;
  font-family: monospace;
  font-size: 10px;
}

/* Scrollbar styling */
.search-results::-webkit-scrollbar {
  width: 8px;
}

.search-results::-webkit-scrollbar-track {
  background: transparent;
}

.search-results::-webkit-scrollbar-thumb {
  background: #d6d3d1;
  border-radius: 4px;
}

.search-results::-webkit-scrollbar-thumb:hover {
  background: #a8a29e;
}

/* Responsive adjustments */
@media (max-width: 768px) {
  #claude-search-drawer {
    width: 100%;
    right: -100%;
  }

  #claude-search-toggle.drawer-open {
    right: calc(100% - 40px);
  }
}`;

    let isDrawerOpen = false;
    let isSyncing = false;
    let searchTimeout = null;
    let currentSearchQuery = '';
    let currentSortOrder = 'relevance';

    class ConversationStorage {
      constructor() {
        this.db = null;
        this.dbReady = this.initDB();
      }

      async initDB() {
        return new Promise((resolve, reject) => {
          const request = indexedDB.open(DB_NAME, DB_VERSION);

          request.onerror = () => reject(request.error);

          request.onsuccess = () => {
            this.db = request.result;
            resolve(this.db);
          };

          request.onupgradeneeded = (event) => {
            const db = event.target.result;

            if (!db.objectStoreNames.contains(CONVERSATIONS_STORE)) {
              const convStore = db.createObjectStore(CONVERSATIONS_STORE, { keyPath: 'uuid' });
              convStore.createIndex('created_at', 'created_at', { unique: false });
              convStore.createIndex('updated_at', 'updated_at', { unique: false });
              convStore.createIndex('name', 'name', { unique: false });
              convStore.createIndex('searchText', 'searchText', { unique: false });
            }

            if (!db.objectStoreNames.contains(METADATA_STORE)) {
              db.createObjectStore(METADATA_STORE, { keyPath: 'key' });
            }
          };
        });
      }

      async ensureReady() {
        await this.dbReady;
      }

      extractSearchText(conversation) {
        const textParts = [];

        if (conversation.name) {
          textParts.push(conversation.name);
        }

        if (conversation.chat_messages) {
          for (const message of conversation.chat_messages) {
            textParts.push(...getMessageTextParts(message));
          }
        }

        return textParts.join(' ').toLowerCase();
      }

      async saveConversations(conversations) {
        await this.ensureReady();

        return new Promise((resolve, reject) => {
          const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readwrite');
          const store = transaction.objectStore(CONVERSATIONS_STORE);

          let completed = 0;

          for (const conversation of conversations) {
            const enrichedConversation = {
              ...conversation,
              searchText: this.extractSearchText(conversation),
              cachedAt: new Date().toISOString()
            };

            const request = store.put(enrichedConversation);
            request.onsuccess = () => {
              completed += 1;
              if (completed === conversations.length) {
                resolve(completed);
              }
            };
            request.onerror = () => reject(request.error);
          }

          if (conversations.length === 0) {
            resolve(0);
          }
        });
      }

      async getAllConversations() {
        await this.ensureReady();

        return new Promise((resolve, reject) => {
          const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readonly');
          const store = transaction.objectStore(CONVERSATIONS_STORE);
          const request = store.getAll();

          request.onsuccess = () => resolve(request.result || []);
          request.onerror = () => reject(request.error);
        });
      }

      async getConversationTimestamps() {
        await this.ensureReady();

        return new Promise((resolve, reject) => {
          const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readonly');
          const store = transaction.objectStore(CONVERSATIONS_STORE);
          const request = store.getAll();

          request.onsuccess = () => {
            const timestamps = {};
            for (const conversation of request.result || []) {
              timestamps[conversation.uuid] = conversation.updated_at;
            }
            resolve(timestamps);
          };
          request.onerror = () => reject(request.error);
        });
      }

      async search(query, options = {}) {
        await this.ensureReady();

        const { limit = 50, sortBy = 'relevance' } = options;
        const searchTerms = query.toLowerCase().split(/\s+/).filter((term) => term.length > 0);

        if (searchTerms.length === 0) {
          return [];
        }

        const conversations = await this.getAllConversations();
        const results = [];

        for (const conversation of conversations) {
          const searchText = conversation.searchText || '';
          const allTermsMatch = searchTerms.every((term) => searchText.includes(term));

          if (allTermsMatch) {
            const matchingMessages = this.findMatchingMessages(conversation, searchTerms);
            const name = conversation.name || 'Untitled';
            const lowerName = name.toLowerCase();

            results.push({
              uuid: conversation.uuid,
              name,
              created_at: conversation.created_at,
              updated_at: conversation.updated_at,
              matchingMessages,
              matchCount: matchingMessages.length,
              wordMatchCount: matchingMessages.filter((match) => match.wordMatch).length,
              titleMatchCount: searchTerms.filter((term) => findWordStartIndex(lowerName, term) !== -1).length
            });
          }
        }

        switch (sortBy) {
          case 'created-desc':
            results.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            break;
          case 'created-asc':
            results.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
            break;
          case 'modified-desc':
            results.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
            break;
          case 'modified-asc':
            results.sort((a, b) => new Date(a.updated_at) - new Date(b.updated_at));
            break;
          case 'relevance':
          default:
            results.sort(compareByRelevance);
            break;
        }

        return results.slice(0, limit);
      }

      findMatchingMessages(conversation, searchTerms) {
        const matches = [];

        if (!conversation.chat_messages) {
          return matches;
        }

        for (const message of conversation.chat_messages) {
          const messageText = getMessageTextParts(message).join(' ');

          const lowerText = messageText.toLowerCase();
          const hasMatch = searchTerms.some((term) => lowerText.includes(term));

          if (hasMatch && messageText.trim()) {
            matches.push({
              sender: message.sender,
              snippet: this.createSnippet(messageText, searchTerms),
              uuid: message.uuid,
              wordMatch: searchTerms.some((term) => findWordStartIndex(lowerText, term) !== -1)
            });
          }
        }

        return matches;
      }

      createSnippet(text, searchTerms, snippetLength = 150) {
        const lowerText = text.toLowerCase();
        const firstIndex = (findIndex) => searchTerms
          .map((term) => findIndex(term))
          .filter((index) => index !== -1)
          .reduce((min, index) => Math.min(min, index), text.length);

        // Center on a word-start hit when there is one, not on "report" for "port".
        let firstMatchIndex = firstIndex((term) => findWordStartIndex(lowerText, term));
        if (firstMatchIndex === text.length) {
          firstMatchIndex = firstIndex((term) => lowerText.indexOf(term));
        }

        const start = Math.max(0, firstMatchIndex - Math.floor(snippetLength / 2));
        const end = Math.min(text.length, start + snippetLength);

        let snippet = text.slice(start, end).trim();

        if (start > 0) {
          snippet = '...' + snippet;
        }
        if (end < text.length) {
          snippet += '...';
        }

        return snippet;
      }

      async setMetadata(key, value) {
        await this.ensureReady();

        return new Promise((resolve, reject) => {
          const transaction = this.db.transaction([METADATA_STORE], 'readwrite');
          const store = transaction.objectStore(METADATA_STORE);
          const request = store.put({ key, value });

          request.onsuccess = () => resolve(true);
          request.onerror = () => reject(request.error);
        });
      }

      async getMetadata(key) {
        await this.ensureReady();

        return new Promise((resolve, reject) => {
          const transaction = this.db.transaction([METADATA_STORE], 'readonly');
          const store = transaction.objectStore(METADATA_STORE);
          const request = store.get(key);

          request.onsuccess = () => resolve(request.result?.value);
          request.onerror = () => reject(request.error);
        });
      }

      async getConversationCount() {
        await this.ensureReady();

        return new Promise((resolve, reject) => {
          const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readonly');
          const store = transaction.objectStore(CONVERSATIONS_STORE);
          const request = store.count();

          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      }

      async clearAll() {
        await this.ensureReady();

        return new Promise((resolve, reject) => {
          const transaction = this.db.transaction([CONVERSATIONS_STORE, METADATA_STORE], 'readwrite');
          const convStore = transaction.objectStore(CONVERSATIONS_STORE);
          const metaStore = transaction.objectStore(METADATA_STORE);

          convStore.clear();
          metaStore.clear();

          transaction.oncomplete = () => resolve(true);
          transaction.onerror = () => reject(transaction.error);
        });
      }

      async getStorageSize() {
        await this.ensureReady();

        const conversations = await this.getAllConversations();
        let totalSize = 0;

        for (const conversation of conversations) {
          totalSize += new Blob([JSON.stringify(conversation)]).size;
        }

        return totalSize;
      }
    }

    const conversationStorage = new ConversationStorage();

    function injectStyles() {
      if (document.getElementById(STYLE_ID)) {
        return;
      }

      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = STYLES;
      (document.head || document.documentElement).appendChild(style);
    }

    function getOrganizationId() {
      const cookies = document.cookie.split(';');
      for (const cookie of cookies) {
        const [name, value] = cookie.trim().split('=');
        if (name === 'lastActiveOrg') {
          return decodeURIComponent(value);
        }
      }
      return null;
    }

    async function fetchWithRetry(url, maxRetries = 3, backoffMs = 1000) {
      for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
        try {
          const response = await fetch(url);
          if (!response.ok) {
            const { status } = response;
            if ((status >= 500 && status < 600) || status === 429) {
              console.log(`Server error (${status}), attempt ${attempt}/${maxRetries}`);
              await new Promise((resolve) => setTimeout(resolve, backoffMs));
              backoffMs *= 2;
              continue;
            }
            throw new Error(`HTTP ${status}`);
          }
          return await response.json();
        } catch (error) {
          if (attempt === maxRetries) {
            throw error;
          }

          console.log(`Attempt ${attempt} failed, retrying...`);
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          backoffMs *= 1.5;
        }
      }

      throw new Error('Failed to fetch after retries');
    }

    function createDrawerHTML() {
      return `
        <button id="claude-search-toggle" title="Search conversations (${getToggleShortcutLabel()})">
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="m21 21-4.3-4.3"></path>
          </svg>
          <span>Search</span>
        </button>
        <div id="claude-search-drawer">
          <div class="search-drawer-header">
            <h2>
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <path d="m21 21-4.3-4.3"></path>
              </svg>
              Conversation Search
            </h2>
            <div class="search-input-container">
              <svg class="search-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <path d="m21 21-4.3-4.3"></path>
              </svg>
              <input type="text" id="claude-search-input" placeholder="Search all conversations..." autofocus>
            </div>
            <div class="keyboard-hint">
              ${getToggleShortcutMarkup()}
            </div>
          </div>
          <div class="search-sort-bar" id="search-sort-bar" style="display: none;">
            <label for="sort-order">Sort by:</label>
            <select id="sort-order">
              <option value="relevance">Relevance</option>
              <option value="created-desc">Date Created (newest first)</option>
              <option value="created-asc">Date Created (oldest first)</option>
              <option value="modified-desc">Date Modified (newest first)</option>
              <option value="modified-asc">Date Modified (oldest first)</option>
            </select>
          </div>
          <div class="search-results" id="search-results">
            <div class="search-empty-state" id="initial-state">
              <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <path d="m21 21-4.3-4.3"></path>
              </svg>
              <h3>Search your conversations</h3>
              <p>Type to search across all your Claude conversations. Results will appear here.</p>
            </div>
          </div>
          <div id="sync-progress" class="sync-progress" style="display: none;">
            <div class="sync-progress-bar">
              <div class="sync-progress-fill" id="sync-progress-fill" style="width: 0%"></div>
            </div>
            <div class="sync-progress-text" id="sync-progress-text">Syncing...</div>
          </div>
          <div class="search-stats" id="search-stats">
            <span class="search-stats-count" id="stats-count">Loading...</span>
            <button class="sync-button" id="sync-button">
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                <path d="M3 3v5h5"></path>
                <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"></path>
                <path d="M16 21h5v-5"></path>
              </svg>
              Sync
            </button>
          </div>
          <div class="search-settings">
            <div class="settings-row">
              <span id="last-sync-time">Never synced</span>
              <div class="storage-info" id="storage-info">
                <span id="storage-size">Calculating...</span>
                <div class="storage-menu" id="storage-menu">
                  <button id="clear-cache-btn">Clear all data</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    function initDrawer() {
      if (document.getElementById('claude-search-extension')) {
        return;
      }

      injectStyles();

      const container = document.createElement('div');
      container.id = 'claude-search-extension';
      container.innerHTML = createDrawerHTML();
      document.body.appendChild(container);

      const toggle = document.getElementById('claude-search-toggle');
      const searchInput = document.getElementById('claude-search-input');
      const syncButton = document.getElementById('sync-button');
      const clearCacheBtn = document.getElementById('clear-cache-btn');
      const sortOrder = document.getElementById('sort-order');
      const storageInfo = document.getElementById('storage-info');
      const storageMenu = document.getElementById('storage-menu');

      toggle.addEventListener('click', toggleDrawer);

      searchInput.addEventListener('input', (event) => {
        handleSearchInput(event.target.value);
      });

      sortOrder.addEventListener('change', (event) => {
        currentSortOrder = event.target.value;
        if (currentSearchQuery.trim()) {
          performSearch(currentSearchQuery);
        }
      });

      syncButton.addEventListener('click', () => {
        if (!isSyncing) {
          syncConversations();
        }
      });

      storageInfo.addEventListener('click', (event) => {
        event.stopPropagation();
        storageMenu.classList.toggle('open');
      });

      document.addEventListener('click', () => {
        storageMenu.classList.remove('open');
      });

      clearCacheBtn.addEventListener('click', async (event) => {
        event.stopPropagation();
        if (confirm('Clear all cached conversations? You will need to sync again.')) {
          await conversationStorage.clearAll();
          updateStats();
          updateStorageSize();
          showInitialState();
          storageMenu.classList.remove('open');
        }
      });

      document.addEventListener('keydown', (event) => {
        if (isToggleShortcut(event)) {
          event.preventDefault();
          toggleDrawer();
        }

        if (event.key === 'Escape' && isDrawerOpen) {
          toggleDrawer();
        }
      });

      updateStats();
      updateStorageSize();

      setTimeout(() => {
        if (!isSyncing) {
          syncConversations();
        }
      }, 1000);
    }

    function toggleDrawer() {
      const toggle = document.getElementById('claude-search-toggle');
      const drawer = document.getElementById('claude-search-drawer');
      const searchInput = document.getElementById('claude-search-input');

      isDrawerOpen = !isDrawerOpen;

      if (isDrawerOpen) {
        drawer.classList.add('open');
        toggle.classList.add('drawer-open');
        setTimeout(() => searchInput.focus(), 300);

        if (!isSyncing) {
          syncConversations();
        }
      } else {
        drawer.classList.remove('open');
        toggle.classList.remove('drawer-open');
      }
    }

    async function updateStats() {
      const statsCount = document.getElementById('stats-count');
      const lastSyncTime = document.getElementById('last-sync-time');

      try {
        const count = await conversationStorage.getConversationCount();
        statsCount.textContent = `${count} conversations indexed`;

        const lastSync = await conversationStorage.getMetadata('lastSyncTime');
        if (lastSync) {
          const date = new Date(lastSync);
          lastSyncTime.textContent = `Last sync: ${date.toLocaleDateString()} ${date.toLocaleTimeString()}`;
        }
      } catch (error) {
        console.error('Error updating stats:', error);
        statsCount.textContent = 'Error loading stats';
      }
    }

    async function updateStorageSize() {
      const storageSizeEl = document.getElementById('storage-size');

      try {
        const size = await conversationStorage.getStorageSize();
        storageSizeEl.textContent = formatBytes(size);
      } catch (error) {
        console.error('Error getting storage size:', error);
        storageSizeEl.textContent = '-';
      }
    }

    function formatBytes(bytes) {
      if (bytes === 0) {
        return '0 B';
      }

      const k = 1024;
      const sizes = ['B', 'KB', 'MB', 'GB'];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    }

    function handleSearchInput(query) {
      currentSearchQuery = query;

      if (searchTimeout) {
        clearTimeout(searchTimeout);
      }

      if (!query.trim()) {
        showInitialState();
        return;
      }

      showLoadingState();

      searchTimeout = setTimeout(() => {
        performSearch(query);
      }, CONFIG.searchDebounceMs);
    }

    async function performSearch(query) {
      if (query !== currentSearchQuery) {
        return;
      }

      try {
        const results = await conversationStorage.search(query, { sortBy: currentSortOrder });

        if (query !== currentSearchQuery) {
          return;
        }

        const sortBar = document.getElementById('search-sort-bar');
        if (results.length === 0) {
          sortBar.style.display = 'none';
          showNoResultsState(query);
        } else {
          sortBar.style.display = '';
          displayResults(results, query);
        }
      } catch (error) {
        console.error('Search error:', error);
        showErrorState('Search failed. Please try again.');
      }
    }

    function displayResults(results, query) {
      const container = document.getElementById('search-results');
      const searchTerms = query.toLowerCase().split(/\s+/).filter((term) => term.length > 0);

      const html = results.map((result) => {
        const dateStr = new Date(result.updated_at).toLocaleDateString();
        const firstMatch = result.matchingMessages.find((match) => match.wordMatch) || result.matchingMessages[0];

        let highlightedSnippet = firstMatch ? escapeHtml(firstMatch.snippet) : '';
        for (const term of searchTerms) {
          const regex = new RegExp(`(${escapeRegExp(term)})`, 'gi');
          highlightedSnippet = highlightedSnippet.replace(regex, '<mark>$1</mark>');
        }

        const senderClass = firstMatch?.sender === 'human' ? 'human' : 'assistant';

        return `
          <div class="search-result-item" data-uuid="${result.uuid}">
            <h4 class="result-title">${escapeHtml(result.name)}</h4>
            <div class="result-meta">
              <span>${dateStr}</span>
              <span class="match-count">${result.matchCount} match${result.matchCount !== 1 ? 'es' : ''}</span>
            </div>
            ${firstMatch ? `
              <div class="result-sender ${senderClass}">${firstMatch.sender}</div>
              <div class="result-snippet">${highlightedSnippet}</div>
            ` : ''}
          </div>
        `;
      }).join('');

      container.innerHTML = html;

      container.querySelectorAll('.search-result-item').forEach((item) => {
        item.addEventListener('click', () => {
          navigateToConversation(item.dataset.uuid);
        });
      });
    }

    function navigateToConversation(uuid) {
      if (getOrganizationId()) {
        window.location.href = `https://claude.ai/chat/${uuid}`;
      }
    }

    function showInitialState() {
      document.getElementById('search-sort-bar').style.display = 'none';
      const container = document.getElementById('search-results');
      container.innerHTML = `
        <div class="search-empty-state">
          <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="m21 21-4.3-4.3"></path>
          </svg>
          <h3>Search your conversations</h3>
          <p>Type to search across all your Claude conversations. Results will appear here.</p>
        </div>
      `;
    }

    function showLoadingState() {
      const container = document.getElementById('search-results');
      container.innerHTML = '<div class="loading-spinner"></div>';
    }

    function showNoResultsState(query) {
      const container = document.getElementById('search-results');
      container.innerHTML = `
        <div class="search-empty-state">
          <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="m21 21-4.3-4.3"></path>
            <line x1="8" y1="8" x2="14" y2="14"></line>
            <line x1="14" y1="8" x2="8" y2="14"></line>
          </svg>
          <h3>No results found</h3>
          <p>No conversations match "${escapeHtml(query)}". Try different keywords or sync your conversations.</p>
        </div>
      `;
    }

    function showErrorState(message) {
      const container = document.getElementById('search-results');
      container.innerHTML = `
        <div class="search-empty-state">
          <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <h3>Error</h3>
          <p>${escapeHtml(message)}</p>
        </div>
      `;
    }

    async function syncConversations() {
      if (isSyncing) {
        return;
      }

      const orgId = getOrganizationId();
      if (!orgId) {
        alert('Could not find organization ID. Please make sure you are logged in to Claude.');
        return;
      }

      isSyncing = true;
      const syncButton = document.getElementById('sync-button');
      const syncProgress = document.getElementById('sync-progress');
      const progressFill = document.getElementById('sync-progress-fill');
      const progressText = document.getElementById('sync-progress-text');

      syncButton.disabled = true;
      syncButton.classList.add('syncing');
      syncProgress.style.display = 'block';

      try {
        progressText.textContent = 'Fetching conversation list...';
        const conversationsList = await fetchWithRetry(
          `https://claude.ai/api/organizations/${orgId}/chat_conversations`
        );

        console.log(`Found ${conversationsList.length} conversations`);

        const existingTimestamps = await conversationStorage.getConversationTimestamps();
        const toFetch = conversationsList.filter((conversation) => {
          const existing = existingTimestamps[conversation.uuid];
          return !existing || existing !== conversation.updated_at;
        });

        console.log(`${toFetch.length} conversations need updating`);

        if (toFetch.length === 0) {
          progressText.textContent = 'All conversations up to date!';
          await new Promise((resolve) => setTimeout(resolve, 1000));
        } else {
          let completed = 0;

          for (let i = 0; i < toFetch.length; i += CONFIG.batchSize) {
            const batch = toFetch.slice(i, i + CONFIG.batchSize);
            const batchPromises = batch.map(async (conversation) => {
              try {
                return await fetchWithRetry(
                  `https://claude.ai/api/organizations/${orgId}/chat_conversations/${conversation.uuid}?tree=True&rendering_mode=messages&render_all_tools=true`
                );
              } catch (error) {
                console.error(`Failed to fetch ${conversation.uuid}:`, error);
                return null;
              }
            });

            const results = (await Promise.all(batchPromises)).filter((result) => result !== null);
            await conversationStorage.saveConversations(results);

            completed += batch.length;
            const progress = Math.round((completed / toFetch.length) * 100);
            progressFill.style.width = `${progress}%`;
            progressText.textContent = `Syncing: ${completed}/${toFetch.length} conversations (${progress}%)`;

            if (i + CONFIG.batchSize < toFetch.length) {
              await new Promise((resolve) => setTimeout(resolve, CONFIG.delayBetweenBatches));
            }
          }
        }

        await conversationStorage.setMetadata('lastSyncTime', new Date().toISOString());

        progressText.textContent = 'Sync complete!';
        progressFill.style.width = '100%';

        await new Promise((resolve) => setTimeout(resolve, 1500));
      } catch (error) {
        console.error('Sync error:', error);
        progressText.textContent = `Sync failed: ${error.message}`;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      } finally {
        isSyncing = false;
        syncButton.disabled = false;
        syncButton.classList.remove('syncing');
        syncProgress.style.display = 'none';
        progressFill.style.width = '0%';
        updateStats();
        updateStorageSize();
      }
    }

    function escapeHtml(text) {
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initDrawer);
    } else {
      initDrawer();
    }
  }

  return {
    isMacPlatform,
    isToggleShortcut,
    getToggleShortcutLabel,
    getMessageTextParts,
    findWordStartIndex,
    compareByRelevance,
    bootstrap
  };
});
