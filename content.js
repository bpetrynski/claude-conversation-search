// Claude Search Extension - Content Script
(function() {
  'use strict';

  // Configuration
  const CONFIG = {
    batchSize: 30,
    delayBetweenBatches: 100,
    searchDebounceMs: 300
  };

  // State
  let isDrawerOpen = false;
  let isSyncing = false;
  let searchTimeout = null;
  let currentSearchQuery = '';
  let currentSortOrder = 'relevance';

  // Get organization ID from cookies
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

  // Fetch with retry
  async function fetchWithRetry(url, maxRetries = 3, backoffMs = 1000) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await fetch(url);
        if (!response.ok) {
          const status = response.status;
          if ((status >= 500 && status < 600) || status === 429) {
            console.log(`Server error (${status}), attempt ${attempt}/${maxRetries}`);
            await new Promise(resolve => setTimeout(resolve, backoffMs));
            backoffMs *= 2;
            continue;
          }
          throw new Error(`HTTP ${status}`);
        }
        return await response.json();
      } catch (error) {
        if (attempt === maxRetries) throw error;
        console.log(`Attempt ${attempt} failed, retrying...`);
        await new Promise(resolve => setTimeout(resolve, backoffMs));
        backoffMs *= 1.5;
      }
    }
  }

  // Create the drawer HTML
  function createDrawerHTML() {
    return `
      <button id="claude-search-toggle" title="Search conversations (Ctrl+Shift+F)">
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
            Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> to toggle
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

  // Initialize the drawer
  function initDrawer() {
    // Create container
    const container = document.createElement('div');
    container.id = 'claude-search-extension';
    container.innerHTML = createDrawerHTML();
    document.body.appendChild(container);

    // Set up event listeners
    const toggle = document.getElementById('claude-search-toggle');
    const drawer = document.getElementById('claude-search-drawer');
    const searchInput = document.getElementById('claude-search-input');
    const syncButton = document.getElementById('sync-button');
    const clearCacheBtn = document.getElementById('clear-cache-btn');

    const sortOrder = document.getElementById('sort-order');

    toggle.addEventListener('click', toggleDrawer);

    searchInput.addEventListener('input', (e) => {
      handleSearchInput(e.target.value);
    });

    sortOrder.addEventListener('change', (e) => {
      currentSortOrder = e.target.value;
      if (currentSearchQuery.trim()) {
        performSearch(currentSearchQuery);
      }
    });

    syncButton.addEventListener('click', () => {
      if (!isSyncing) {
        syncConversations();
      }
    });

    const storageInfo = document.getElementById('storage-info');
    const storageMenu = document.getElementById('storage-menu');

    // Toggle storage menu on click
    storageInfo.addEventListener('click', (e) => {
      e.stopPropagation();
      storageMenu.classList.toggle('open');
    });

    // Close menu when clicking elsewhere
    document.addEventListener('click', () => {
      storageMenu.classList.remove('open');
    });

    clearCacheBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm('Clear all cached conversations? You will need to sync again.')) {
        await window.conversationStorage.clearAll();
        updateStats();
        updateStorageSize();
        showInitialState();
        storageMenu.classList.remove('open');
      }
    });

    // Keyboard shortcut
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && e.key === 'F') {
        e.preventDefault();
        toggleDrawer();
      }
      // Escape to close
      if (e.key === 'Escape' && isDrawerOpen) {
        toggleDrawer();
      }
    });

    // Initial stats update
    updateStats();
    updateStorageSize();

    // Auto-sync in background on page load (with slight delay to not block page)
    setTimeout(() => {
      if (!isSyncing) {
        syncConversations();
      }
    }, 1000);
  }

  // Toggle drawer open/close
  function toggleDrawer() {
    const toggle = document.getElementById('claude-search-toggle');
    const drawer = document.getElementById('claude-search-drawer');
    const searchInput = document.getElementById('claude-search-input');

    isDrawerOpen = !isDrawerOpen;

    if (isDrawerOpen) {
      drawer.classList.add('open');
      toggle.classList.add('drawer-open');
      setTimeout(() => searchInput.focus(), 300);

      // Auto-sync when drawer opens (if not already syncing)
      if (!isSyncing) {
        syncConversations();
      }
    } else {
      drawer.classList.remove('open');
      toggle.classList.remove('drawer-open');
    }
  }

  // Update stats display
  async function updateStats() {
    const statsCount = document.getElementById('stats-count');
    const lastSyncTime = document.getElementById('last-sync-time');

    try {
      const count = await window.conversationStorage.getConversationCount();
      statsCount.textContent = `${count} conversations indexed`;

      const lastSync = await window.conversationStorage.getMetadata('lastSyncTime');
      if (lastSync) {
        const date = new Date(lastSync);
        lastSyncTime.textContent = `Last sync: ${date.toLocaleDateString()} ${date.toLocaleTimeString()}`;
      }
    } catch (error) {
      console.error('Error updating stats:', error);
      statsCount.textContent = 'Error loading stats';
    }
  }

  // Update storage size display
  async function updateStorageSize() {
    const storageSizeEl = document.getElementById('storage-size');

    try {
      const size = await window.conversationStorage.getStorageSize();
      storageSizeEl.textContent = formatBytes(size);
    } catch (error) {
      console.error('Error getting storage size:', error);
      storageSizeEl.textContent = '—';
    }
  }

  // Format bytes to human readable
  function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  // Handle search input with debouncing
  function handleSearchInput(query) {
    currentSearchQuery = query;

    if (searchTimeout) {
      clearTimeout(searchTimeout);
    }

    if (!query.trim()) {
      showInitialState();
      return;
    }

    // Show loading state
    showLoadingState();

    searchTimeout = setTimeout(() => {
      performSearch(query);
    }, CONFIG.searchDebounceMs);
  }

  // Perform the search
  async function performSearch(query) {
    if (query !== currentSearchQuery) return;

    try {
      const results = await window.conversationStorage.search(query, { sortBy: currentSortOrder });

      if (query !== currentSearchQuery) return;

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

  // Display search results
  function displayResults(results, query) {
    const container = document.getElementById('search-results');
    const searchTerms = query.toLowerCase().split(/\s+/).filter(t => t.length > 0);

    const html = results.map(result => {
      const dateStr = new Date(result.updated_at).toLocaleDateString();
      const firstMatch = result.matchingMessages[0];

      // Highlight search terms in snippet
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

    // Add click handlers
    container.querySelectorAll('.search-result-item').forEach(item => {
      item.addEventListener('click', () => {
        const uuid = item.dataset.uuid;
        navigateToConversation(uuid);
      });
    });
  }

  // Navigate to a conversation
  function navigateToConversation(uuid) {
    const orgId = getOrganizationId();
    if (orgId) {
      window.location.href = `https://claude.ai/chat/${uuid}`;
    }
  }

  // Show initial state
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

  // Show loading state
  function showLoadingState() {
    const container = document.getElementById('search-results');
    container.innerHTML = '<div class="loading-spinner"></div>';
  }

  // Show no results state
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

  // Show error state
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

  // Sync conversations from Claude API
  async function syncConversations() {
    if (isSyncing) return;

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
      // Fetch conversation list
      progressText.textContent = 'Fetching conversation list...';
      const conversationsList = await fetchWithRetry(
        `https://claude.ai/api/organizations/${orgId}/chat_conversations`
      );

      console.log(`Found ${conversationsList.length} conversations`);

      // Get existing timestamps to check what needs updating
      const existingTimestamps = await window.conversationStorage.getConversationTimestamps();

      // Filter to conversations that need fetching
      const toFetch = conversationsList.filter(conv => {
        const existing = existingTimestamps[conv.uuid];
        return !existing || existing !== conv.updated_at;
      });

      console.log(`${toFetch.length} conversations need updating`);

      if (toFetch.length === 0) {
        progressText.textContent = 'All conversations up to date!';
        await new Promise(resolve => setTimeout(resolve, 1000));
      } else {
        // Fetch in batches
        let completed = 0;

        for (let i = 0; i < toFetch.length; i += CONFIG.batchSize) {
          const batch = toFetch.slice(i, i + CONFIG.batchSize);

          const batchPromises = batch.map(async conv => {
            try {
              const fullConversation = await fetchWithRetry(
                `https://claude.ai/api/organizations/${orgId}/chat_conversations/${conv.uuid}?tree=True&rendering_mode=messages&render_all_tools=true`
              );
              return fullConversation;
            } catch (error) {
              console.error(`Failed to fetch ${conv.uuid}:`, error);
              return null;
            }
          });

          const results = (await Promise.all(batchPromises)).filter(r => r !== null);

          // Save to IndexedDB
          await window.conversationStorage.saveConversations(results);

          completed += batch.length;
          const progress = Math.round((completed / toFetch.length) * 100);
          progressFill.style.width = `${progress}%`;
          progressText.textContent = `Syncing: ${completed}/${toFetch.length} conversations (${progress}%)`;

          // Small delay between batches
          if (i + CONFIG.batchSize < toFetch.length) {
            await new Promise(resolve => setTimeout(resolve, CONFIG.delayBetweenBatches));
          }
        }
      }

      // Save sync time
      await window.conversationStorage.setMetadata('lastSyncTime', new Date().toISOString());

      progressText.textContent = 'Sync complete!';
      progressFill.style.width = '100%';

      await new Promise(resolve => setTimeout(resolve, 1500));

    } catch (error) {
      console.error('Sync error:', error);
      progressText.textContent = `Sync failed: ${error.message}`;
      await new Promise(resolve => setTimeout(resolve, 2000));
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

  // Helper: Escape HTML
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // Helper: Escape regex special characters
  function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Listen for messages from background script
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'toggleDrawer') {
      toggleDrawer();
      sendResponse({ success: true });
    }
    return true;
  });

  // Initialize when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDrawer);
  } else {
    initDrawer();
  }
})();
