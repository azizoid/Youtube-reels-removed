# YouTube Shorts History Remover

Chrome extension that removes Shorts from your YouTube Watch History page with a single click.

![Banner](assets/branding/banner.svg)

## Why

YouTube makes Shorts history cleanup slow and uncomfortable.  
This extension automates the repetitive menu-click flow directly on `https://www.youtube.com/feed/history`.

## Features

- One-click cleanup from popup (`Remove Shorts`)
- Targets Shorts in the top reel shelf and regular history entries
- Auto-selects the `Shorts` filter in Watch History
- Safety guard: stops if navigation leaves history page
- Live status in popup, including last removed Short title

## Install (Unpacked)

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select this folder: `/Users/azizoid/do/youtube-remover`

## Usage

1. Open `https://www.youtube.com/feed/history`
2. Click extension icon
3. Press **Remove Shorts**
4. Keep the tab open while it processes
5. Press **Stop** any time

## Project Structure

- `manifest.json` - extension metadata and permissions
- `content.js` - Shorts detection/removal logic
- `popup.html`, `popup.css`, `popup.js` - popup UI and controls
- `assets/icons/` - extension icons
- `assets/branding/banner.svg` - presentation banner

## Notes

- Works only on the YouTube History page.
- YouTube DOM changes may require selector updates in `content.js`.
