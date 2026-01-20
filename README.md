# Claude Conversation Search

A Chrome extension that adds full-text search across all your Claude conversations with local caching.

![Screenshot](screenshots/screenshot.png)

## Features

- **Full-text search** across all your Claude conversations
- **Auto-sync** - conversations sync automatically when you visit claude.ai
- **Local storage** using IndexedDB - your data stays in your browser
- **Incremental updates** - only fetches new or modified conversations
- **Search highlighting** - matching terms are highlighted in results
- **Quick navigation** - click any result to jump to that conversation
- **Keyboard shortcut** - `Ctrl+Shift+F` (or `Cmd+Shift+F` on Mac) to toggle

## Installation

1. Clone or download this repository
2. Open Chrome and go to `chrome://extensions/`
3. Enable **"Developer mode"** (toggle in top right)
4. Click **"Load unpacked"**
5. Select this folder
6. Visit [claude.ai](https://claude.ai) - you'll see an orange "Search" tab on the right

## Usage

1. Go to [claude.ai](https://claude.ai) and make sure you're logged in
2. Click the orange **"Search"** tab on the right, or press `Ctrl+Shift+F`
3. Conversations sync automatically in the background
4. Type to search across all your conversations
5. Click any result to open that conversation

## How It Works

### Syncing
- Syncs automatically when you visit claude.ai
- Uses Claude's internal API (with your existing session)
- Only fetches conversations that are new or updated since last sync
- First sync may take a minute if you have many conversations

### Searching
- Searches conversation titles and all message content
- All search terms must match (AND search)
- Results sorted by relevance and recency
- Shows message snippets with highlighted matches

### Storage
- All data stored locally in IndexedDB
- No data sent to external servers
- Click the storage size (bottom right of drawer) to clear data

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Shift+F` | Toggle search drawer |
| `Cmd+Shift+F` | Toggle search drawer (Mac) |
| `Escape` | Close drawer |

## Privacy

This extension:
- **Only runs on claude.ai**
- **Stores all data locally** in your browser
- **Does not collect or transmit any data**
- Uses your existing Claude session (no additional login)

## Troubleshooting

**"Could not find organization ID"**
Make sure you're logged in to claude.ai.

**Sync seems slow**
First sync fetches all conversations. Subsequent syncs are fast (only updates).

**No search results**
Wait for the initial sync to complete (watch the progress bar).

## License

MIT
