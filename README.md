# Claude Conversation Search

A Tampermonkey userscript that adds full-text search across your Claude conversations with local caching in your browser.

![Screenshot](screenshots/screenshot.png)

## Why This Exists

Claude's own UI makes it hard to search across all past chats. This userscript adds a persistent search drawer on `claude.ai`, indexes your conversations locally, and lets you jump straight back into matching threads.

## Features

- Full-text search across conversation titles and message content
- Automatic background sync when you open `claude.ai`
- Incremental updates so only changed conversations are re-fetched
- Local IndexedDB storage with no external backend
- Highlighted snippets for matching messages
- Relevance and date-based sorting
- Keyboard shortcut: `Ctrl+Shift+F` on Windows/Linux, `Cmd+Shift+F` on macOS

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Open this raw script URL after publishing the repo:
   `https://raw.githubusercontent.com/bpetrynski/claude-conversation-search/main/claude-conversation-search.user.js`
3. Confirm the install in Tampermonkey.
4. Visit [https://claude.ai](https://claude.ai) while logged in.

For local development before publishing, import `claude-conversation-search.user.js` manually into Tampermonkey.

## Usage

1. Open `claude.ai`.
2. Wait for the initial sync to start or click `Sync` manually.
3. Open the drawer from the orange `Search` tab on the right.
4. Search by keywords across your full conversation history.
5. Click a result to open the matching conversation.

## How It Works

### Sync

- Reads your active Claude session in the browser
- Calls Claude's internal conversation endpoints directly from the page
- Stores fetched conversations locally in IndexedDB
- Reuses timestamps to avoid re-fetching unchanged conversations

### Search

- Builds a lowercase search index from conversation titles, messages, and extracted attachment text
- Uses AND matching across all entered terms
- Shows the first matching snippet from each result
- Sorts by relevance by default, with date-based alternatives

### Storage

- Everything stays in your browser
- No external service, analytics, or data export
- Cache can be cleared from the drawer UI

## Privacy

- Runs only on `https://claude.ai/*`
- Uses your existing Claude session
- Stores data locally in IndexedDB
- Sends nothing to any third-party server

## Development

### Project Layout

- `claude-conversation-search.user.js`: the standalone userscript
- `tests/claude-conversation-search.user.test.js`: lightweight Node-based checks for metadata and shortcut helpers
- `screenshots/`: README assets

### Verify Locally

Run:

```bash
node --test tests/claude-conversation-search.user.test.js
node --check claude-conversation-search.user.js
```

## Based On

This project is based on the original Chrome extension implementation from [`smsaladi/claude-search`](https://github.com/smsaladi/claude-search), then reduced and repackaged as a standalone Tampermonkey userscript for this repository.

## Publishing Notes

- Target repository: `bpetrynski/claude-conversation-search`
- Main install asset: `claude-conversation-search.user.js`
- The userscript metadata already points at the GitHub repo and raw install URL above

## License

MIT
