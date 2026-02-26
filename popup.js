const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const statusEl = document.getElementById("status");

let currentTabId = null;

function setStatus(text) {
  statusEl.textContent = text;
}

function shortLabel(text) {
  if (!text) {
    return "";
  }
  return text.length > 72 ? `${text.slice(0, 69)}...` : text;
}

function setRunning(isRunning) {
  startBtn.disabled = isRunning;
  stopBtn.disabled = !isRunning;
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  if (!tab || !tab.id || !tab.url) {
    throw new Error("No active tab found.");
  }

  currentTabId = tab.id;

  if (!tab.url.startsWith("https://www.youtube.com/feed/history")) {
    throw new Error("Open YouTube History page first.");
  }

  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (error) {
    const messageText = String(error?.message || "");
    const shouldInject =
      messageText.includes("Receiving end does not exist") ||
      messageText.includes("Could not establish connection");

    if (!shouldInject) {
      throw error;
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });

    return chrome.tabs.sendMessage(tab.id, message);
  }
}

startBtn.addEventListener("click", async () => {
  setStatus("Starting...");

  try {
    setRunning(true);
    const response = await sendToActiveTab({ type: "START_REMOVE_SHORTS" });

    if (!response?.ok) {
      throw new Error(response?.error || "Failed to start.");
    }

    setStatus("Running: scanning and removing Shorts...");
  } catch (error) {
    setRunning(false);
    setStatus(error.message || "Could not start.");
  }
});

stopBtn.addEventListener("click", async () => {
  setStatus("Stopping...");

  try {
    if (!currentTabId) {
      const tab = await getActiveTab();
      currentTabId = tab?.id || null;
    }

    if (!currentTabId) {
      throw new Error("No active YouTube tab.");
    }

    const response = await chrome.tabs.sendMessage(currentTabId, {
      type: "STOP_REMOVE_SHORTS"
    });

    if (!response?.ok) {
      throw new Error(response?.error || "Failed to stop.");
    }

    setRunning(false);
    const last = shortLabel(response.lastRemovedTitle || "");
    setStatus(
      last
        ? `Stopped. Removed ${response.removed ?? 0} Shorts.\nLast: ${last}`
        : `Stopped. Removed ${response.removed ?? 0} Shorts.`
    );
  } catch (error) {
    setRunning(false);
    setStatus(error.message || "Could not stop.");
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== "SHORTS_PROGRESS") {
    return;
  }

  if (message.state === "running") {
    setRunning(true);
    const last = shortLabel(message.lastRemovedTitle || "");
    setStatus(last ? `Running: removed ${message.removed} Shorts.\nLast: ${last}` : `Running: removed ${message.removed} Shorts...`);
    return;
  }

  if (message.state === "done") {
    setRunning(false);
    const last = shortLabel(message.lastRemovedTitle || "");
    setStatus(last ? `Done. Removed ${message.removed} Shorts.\nLast: ${last}` : `Done. Removed ${message.removed} Shorts.`);
    return;
  }

  if (message.state === "error") {
    setRunning(false);
    setStatus(`Error: ${message.error || "Unknown"}`);
  }
});

setRunning(false);
