// IndexedDB storage layer for Claude conversations
const DB_NAME = 'ClaudeConversationSearch';
const DB_VERSION = 1;
const CONVERSATIONS_STORE = 'conversations';
const METADATA_STORE = 'metadata';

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

        // Store for conversations
        if (!db.objectStoreNames.contains(CONVERSATIONS_STORE)) {
          const convStore = db.createObjectStore(CONVERSATIONS_STORE, { keyPath: 'uuid' });
          convStore.createIndex('created_at', 'created_at', { unique: false });
          convStore.createIndex('updated_at', 'updated_at', { unique: false });
          convStore.createIndex('name', 'name', { unique: false });
          // Full text search index - we'll store searchable text
          convStore.createIndex('searchText', 'searchText', { unique: false });
        }

        // Store for metadata (last sync time, etc.)
        if (!db.objectStoreNames.contains(METADATA_STORE)) {
          db.createObjectStore(METADATA_STORE, { keyPath: 'key' });
        }
      };
    });
  }

  async ensureReady() {
    await this.dbReady;
  }

  // Extract searchable text from a conversation
  extractSearchText(conversation) {
    const textParts = [];

    // Add conversation name/title
    if (conversation.name) {
      textParts.push(conversation.name);
    }

    // Extract text from all messages
    if (conversation.chat_messages) {
      for (const message of conversation.chat_messages) {
        // Handle text content
        if (message.text) {
          textParts.push(message.text);
        }

        // Handle content array (newer format)
        if (message.content && Array.isArray(message.content)) {
          for (const content of message.content) {
            if (content.type === 'text' && content.text) {
              textParts.push(content.text);
            }
          }
        }

        // Handle attachments
        if (message.attachments) {
          for (const attachment of message.attachments) {
            if (attachment.file_name) {
              textParts.push(attachment.file_name);
            }
            if (attachment.extracted_content) {
              textParts.push(attachment.extracted_content);
            }
          }
        }
      }
    }

    return textParts.join(' ').toLowerCase();
  }

  // Save a single conversation
  async saveConversation(conversation) {
    await this.ensureReady();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readwrite');
      const store = transaction.objectStore(CONVERSATIONS_STORE);

      // Add searchable text
      const enrichedConversation = {
        ...conversation,
        searchText: this.extractSearchText(conversation),
        cachedAt: new Date().toISOString()
      };

      const request = store.put(enrichedConversation);
      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }

  // Save multiple conversations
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
          completed++;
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

  // Get a single conversation by UUID
  async getConversation(uuid) {
    await this.ensureReady();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readonly');
      const store = transaction.objectStore(CONVERSATIONS_STORE);
      const request = store.get(uuid);

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // Get all conversations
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

  // Get all conversation UUIDs with their updated_at timestamps
  async getConversationTimestamps() {
    await this.ensureReady();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readonly');
      const store = transaction.objectStore(CONVERSATIONS_STORE);
      const request = store.getAll();

      request.onsuccess = () => {
        const timestamps = {};
        for (const conv of request.result || []) {
          timestamps[conv.uuid] = conv.updated_at;
        }
        resolve(timestamps);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // Full-text search across conversations
  async search(query, options = {}) {
    await this.ensureReady();

    const { limit = 50, sortBy = 'relevance' } = options;
    const searchTerms = query.toLowerCase().split(/\s+/).filter(t => t.length > 0);

    if (searchTerms.length === 0) {
      return [];
    }

    const conversations = await this.getAllConversations();
    const results = [];

    for (const conversation of conversations) {
      const searchText = conversation.searchText || '';

      // Check if all search terms are present
      const allTermsMatch = searchTerms.every(term => searchText.includes(term));

      if (allTermsMatch) {
        // Find matching messages for context
        const matchingMessages = this.findMatchingMessages(conversation, searchTerms);

        results.push({
          uuid: conversation.uuid,
          name: conversation.name || 'Untitled',
          created_at: conversation.created_at,
          updated_at: conversation.updated_at,
          matchingMessages,
          matchCount: matchingMessages.length
        });
      }
    }

    // Sort results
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
        results.sort((a, b) => {
          if (b.matchCount !== a.matchCount) {
            return b.matchCount - a.matchCount;
          }
          return new Date(b.updated_at) - new Date(a.updated_at);
        });
        break;
    }

    return results.slice(0, limit);
  }

  // Find messages that match the search terms
  findMatchingMessages(conversation, searchTerms) {
    const matches = [];

    if (!conversation.chat_messages) {
      return matches;
    }

    for (const message of conversation.chat_messages) {
      let messageText = '';

      if (message.text) {
        messageText = message.text;
      } else if (message.content && Array.isArray(message.content)) {
        messageText = message.content
          .filter(c => c.type === 'text')
          .map(c => c.text)
          .join(' ');
      }

      const lowerText = messageText.toLowerCase();
      const hasMatch = searchTerms.some(term => lowerText.includes(term));

      if (hasMatch && messageText.trim()) {
        // Create a snippet around the first match
        const snippet = this.createSnippet(messageText, searchTerms);

        matches.push({
          sender: message.sender,
          snippet,
          uuid: message.uuid
        });
      }
    }

    return matches;
  }

  // Create a snippet around matching terms
  createSnippet(text, searchTerms, snippetLength = 150) {
    const lowerText = text.toLowerCase();

    // Find the first matching term
    let firstMatchIndex = text.length;
    for (const term of searchTerms) {
      const index = lowerText.indexOf(term);
      if (index !== -1 && index < firstMatchIndex) {
        firstMatchIndex = index;
      }
    }

    // Calculate snippet boundaries
    const start = Math.max(0, firstMatchIndex - Math.floor(snippetLength / 2));
    const end = Math.min(text.length, start + snippetLength);

    let snippet = text.slice(start, end).trim();

    // Add ellipsis
    if (start > 0) snippet = '...' + snippet;
    if (end < text.length) snippet = snippet + '...';

    return snippet;
  }

  // Save metadata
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

  // Get metadata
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

  // Get conversation count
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

  // Clear all data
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

  // Delete a conversation
  async deleteConversation(uuid) {
    await this.ensureReady();

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([CONVERSATIONS_STORE], 'readwrite');
      const store = transaction.objectStore(CONVERSATIONS_STORE);
      const request = store.delete(uuid);

      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }

  // Get approximate storage size in bytes
  async getStorageSize() {
    await this.ensureReady();

    const conversations = await this.getAllConversations();
    let totalSize = 0;

    for (const conv of conversations) {
      // Estimate size by serializing to JSON
      totalSize += new Blob([JSON.stringify(conv)]).size;
    }

    return totalSize;
  }
}

// Export singleton instance
window.conversationStorage = new ConversationStorage();
