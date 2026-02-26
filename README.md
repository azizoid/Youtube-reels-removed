# YouTube Shorts History Remover (Chrome Extension)

This extension adds a popup button that removes Shorts items from your YouTube watch history page.

## How to install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this project folder.

## How to use

1. Open YouTube history page: `https://www.youtube.com/feed/history`.
2. Click the extension icon.
3. Click **Remove Shorts**.
4. Keep the history tab open while it scrolls and removes entries.
5. Click **Stop** any time.

## Notes

- YouTube DOM can change. If selectors break, update `content.js`.
- This extension only runs on the history page.
