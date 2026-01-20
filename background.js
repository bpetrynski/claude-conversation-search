// Claude Search Extension - Background Service Worker

// Handle extension icon click
chrome.action.onClicked.addListener(async (tab) => {
  // Only work on claude.ai
  if (!tab.url.includes('claude.ai')) {
    return;
  }

  // Send message to content script to toggle drawer
  try {
    await chrome.tabs.sendMessage(tab.id, { action: 'toggleDrawer' });
  } catch (error) {
    // Content script might not be loaded yet, inject it
    console.log('Content script not ready, may need page reload');
  }
});

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'getTabId') {
    sendResponse({ tabId: sender.tab?.id });
  }
  return true;
});
