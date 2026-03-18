(() => {
  if (window.__ytShortsRemoverInjected) {
    return;
  }
  window.__ytShortsRemoverInjected = true;

  const state = {
    running: false,
    stopRequested: false,
    removed: 0,
    lastRemovedTitle: "",
    processedShorts: new Set()
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const SHORT_ACTION_REVEAL_WAIT_MS = 250;
  const MENU_OPEN_WAIT_MS = 1200;
  const REEL_NEXT_WAIT_MS = 1400;
  const REMOVE_APPLY_WAIT_MS = 1500;
  const SHORTS_FILTER_WAIT_MS = 2000;
  const POLL_INTERVAL_MS = 50;

  async function waitForCondition(check, timeoutMs) {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (check()) {
        return true;
      }
      await sleep(POLL_INTERVAL_MS);
    }

    return check();
  }

  function notifyProgress(progressState, error) {
    chrome.runtime.sendMessage({
      type: "SHORTS_PROGRESS",
      state: progressState,
      removed: state.removed,
      lastRemovedTitle: state.lastRemovedTitle,
      error: error || null
    });
  }

  function onHistoryPage() {
    return location.pathname.startsWith("/feed/history");
  }

  async function ensureShortsFilterSelected() {
    const candidates = Array.from(
      document.querySelectorAll("yt-chip-cloud-chip-renderer, yt-formatted-string, button, a")
    );

    const shortsControl = candidates.find((el) => {
      const text = (el.textContent || "").trim().toLowerCase();
      if (text !== "shorts") {
        return false;
      }

      const isChip = Boolean(el.closest("yt-chip-cloud-chip-renderer"));
      const inHistoryPage = Boolean(
        el.closest("ytd-two-column-browse-results-renderer") ||
          el.closest("ytd-browse") ||
          el.closest("ytd-section-list-renderer")
      );
      return isChip || inHistoryPage;
    });

    if (!shortsControl) {
      return;
    }

    const selected =
      shortsControl.getAttribute("aria-selected") === "true" ||
      Boolean(shortsControl.closest('[aria-selected="true"]'));
    if (selected) {
      return;
    }

    shortsControl.click();
    await waitForCondition(() => {
      return (
        shortsControl.getAttribute("aria-selected") === "true" ||
        Boolean(shortsControl.closest('[aria-selected="true"]'))
      );
    }, SHORTS_FILTER_WAIT_MS);
  }

  function getShortTitle(container) {
    const titleEl =
      container.querySelector('a[href*="/shorts/"][title]') ||
      container.querySelector("h3 a[title]") ||
      container.querySelector("#video-title") ||
      container.querySelector("yt-formatted-string#video-title") ||
      container.querySelector('[aria-label][href*="/shorts/"]') ||
      container.querySelector("a[href*=\"/shorts/\"]");

    const raw = (
      titleEl?.getAttribute?.("title") ||
      titleEl?.textContent ||
      titleEl?.getAttribute?.("aria-label") ||
      ""
    ).trim();
    return raw || "Untitled short";
  }

  function getShortHref(container) {
    const link = container.querySelector('a[href*="/shorts/"]');
    const href = link?.getAttribute?.("href") || "";
    if (!href) {
      return "";
    }
    const match = href.match(/\/shorts\/[^/?#]+/);
    return match ? match[0] : href;
  }

  function getShortKey(container) {
    const href = getShortHref(container);
    if (href) {
      return href;
    }
    return `title:${getShortTitle(container)}`;
  }

  const SHORT_CONTAINER_SELECTORS = [
    "ytd-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-rich-item-renderer",
    "ytd-reel-item-renderer",
    "ytm-shorts-lockup-view-model-v2",
    "ytm-shorts-lockup-view-model",
    "ytd-playlist-panel-video-renderer",
    "ytd-compact-video-renderer"
  ];

  function getVisibleShortItems() {
    const links = Array.from(document.querySelectorAll('a[href*="/shorts/"]'));
    const uniqueContainers = new Set();

    for (const link of links) {
      let container = null;

      for (const selector of SHORT_CONTAINER_SELECTORS) {
        const candidate = link.closest(selector);
        if (candidate) {
          container = candidate;
          break;
        }
      }

      if (!container) {
        container =
          link.closest("ytd-item-section-renderer") ||
          link.closest("ytd-reel-shelf-renderer") ||
          link.parentElement;
      }

      if (container) {
        uniqueContainers.add(container);
      }
    }

    // History page often renders Shorts in a dedicated reel shelf:
    // //*[@id="contents"]/ytd-reel-shelf-renderer
    const reelShelves = Array.from(document.querySelectorAll("ytd-reel-shelf-renderer"));
    for (const shelf of reelShelves) {
      const reelItems = shelf.querySelectorAll(
        "ytm-shorts-lockup-view-model-v2, ytm-shorts-lockup-view-model, ytd-reel-item-renderer"
      );
      if (reelItems.length > 0) {
        reelItems.forEach((item) => uniqueContainers.add(item));
      }
    }

    return Array.from(uniqueContainers);
  }

  function getPendingVisibleShortItems() {
    return getVisibleShortItems().filter((item) => {
      if (!isInViewport(item)) {
        return false;
      }

      const shortKey = getShortKey(item);
      return !shortKey || !state.processedShorts.has(shortKey);
    });
  }

  function findRemoveButton(container) {
    const direct = container.querySelector(
      'button[aria-label*="Remove from watch history"], button[title*="Remove from watch history"]'
    );
    if (direct) {
      return direct;
    }

    const buttons = Array.from(container.querySelectorAll("button"));
    return buttons.find((button) => {
      const label = `${button.getAttribute("aria-label") || ""} ${button.getAttribute("title") || ""}`.toLowerCase();
      return label.includes("remove") && label.includes("history");
    });
  }

  function findMenuButton(container) {
    return container.querySelector(
      [
        ".shortsLockupViewModelHostOutsideMetadataMenu button",
        "ytd-reel-item-renderer #menu button",
        'button[aria-label*="Action menu"]',
        'button[aria-label*="More actions"]',
        "#menu button"
      ].join(",")
    );
  }

  function findRemoveMenuItem() {
    const allMenuItems = Array.from(
      document.querySelectorAll(
        [
          "ytd-popup-container yt-list-item-view-model button",
          "ytd-popup-container yt-list-item-view-model",
          "ytd-popup-container tp-yt-paper-item",
          "ytd-menu-popup-renderer tp-yt-paper-item",
          "ytd-menu-service-item-renderer tp-yt-paper-item",
          "tp-yt-paper-item"
        ].join(",")
      )
    );

    const visibleItems = allMenuItems.filter((item) => {
      const rect = item.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    const textMatch = visibleItems.find((item) => {
      const text = (item.textContent || "").toLowerCase();
      return text.includes("remove from watch history") || text.includes("remove") && text.includes("watch history");
    });

    if (textMatch) {
      return textMatch;
    }

    return null;
  }

  async function clickRemoveViaMenu(container) {
    if (!onHistoryPage()) {
      return false;
    }

    const menuButton = findMenuButton(container);
    if (!menuButton) {
      return false;
    }

    menuButton.click();
    const menuOpened = await waitForCondition(() => Boolean(findRemoveMenuItem()), MENU_OPEN_WAIT_MS);

    if (!menuOpened) {
      document.body.click();
      await sleep(120);
      throw new Error("Could not find 'Remove from watch history' action in the opened menu.");
    }

    const removeItem = findRemoveMenuItem();
    removeItem.click();
    return waitForShortToDisappear(container);
  }

  async function waitForShortToDisappear(container) {
    const removed = await waitForCondition(() => {
      if (!container.isConnected) {
        return true;
      }

      const rect = container.getBoundingClientRect();
      const hidden = rect.width === 0 || rect.height === 0;
      const noShortLink = !container.querySelector('a[href*="/shorts/"]');
      return hidden || noShortLink;
    }, REMOVE_APPLY_WAIT_MS);

    if (!removed) {
      await sleep(120);
    }

    return removed;
  }

  async function revealShortActions(container) {
    container.scrollIntoView({ behavior: "auto", block: "center" });
    container.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));

    await waitForCondition(() => {
      return Boolean(findRemoveButton(container) || findMenuButton(container));
    }, SHORT_ACTION_REVEAL_WAIT_MS);
  }

  async function batchRevealShortActions(cards) {
    for (const card of cards) {
      if (!onHistoryPage()) {
        throw new Error("Navigation detected: stopped to avoid clicking outside History.");
      }

      if (state.stopRequested) {
        return;
      }

      if (!card?.isConnected) {
        continue;
      }

      await revealShortActions(card);
    }
  }

  function markShortRemoved(card, shortKey, title) {
    state.lastRemovedTitle = title;
    state.removed += 1;
    if (shortKey) {
      state.processedShorts.add(shortKey);
    }
    notifyProgress("running");
  }

  async function removeOneShort(container) {
    if (!onHistoryPage()) {
      return false;
    }

    await revealShortActions(container);

    const directRemoveButton = findRemoveButton(container);
    if (directRemoveButton) {
      directRemoveButton.click();
      return waitForShortToDisappear(container);
    }

    return clickRemoveViaMenu(container);
  }

  async function processVisibleShorts() {
    let didRemove = false;
    const shorts = getPendingVisibleShortItems();

    if (shorts.length === 0) {
      return false;
    }

    await batchRevealShortActions(shorts);

    const directRemovals = [];
    const menuRemovals = [];

    for (const card of shorts) {
      if (!onHistoryPage()) {
        throw new Error("Navigation detected: stopped to avoid clicking outside History.");
      }

      if (state.stopRequested) {
        return didRemove;
      }

      if (!card?.isConnected) {
        continue;
      }

      const shortKey = getShortKey(card);
      if (shortKey && state.processedShorts.has(shortKey)) {
        continue;
      }

      const title = getShortTitle(card);
      const directRemoveButton = findRemoveButton(card);

      if (directRemoveButton) {
        directRemovals.push({ card, shortKey, title, directRemoveButton });
      } else if (findMenuButton(card)) {
        menuRemovals.push({ card, shortKey, title });
      }
    }

    for (const entry of directRemovals) {
      if (!entry.card?.isConnected) {
        continue;
      }

      entry.directRemoveButton.click();
    }

    if (directRemovals.length > 0) {
      const results = await Promise.all(
        directRemovals.map(async (entry) => {
          if (!entry.card?.isConnected) {
            return false;
          }

          return waitForShortToDisappear(entry.card);
        })
      );

      results.forEach((removed, index) => {
        if (!removed) {
          return;
        }

        const entry = directRemovals[index];
        markShortRemoved(entry.card, entry.shortKey, entry.title);
        didRemove = true;
      });
    }

    for (const entry of menuRemovals) {
      if (!onHistoryPage()) {
        throw new Error("Navigation detected: stopped to avoid clicking outside History.");
      }

      if (state.stopRequested) {
        return didRemove;
      }

      if (!entry.card?.isConnected) {
        continue;
      }

      if (entry.shortKey && state.processedShorts.has(entry.shortKey)) {
        continue;
      }

      const removed = await clickRemoveViaMenu(entry.card);
      if (removed) {
        markShortRemoved(entry.card, entry.shortKey, entry.title);
        didRemove = true;
      }
    }

    return didRemove;
  }

  function isVisible(element) {
    if (!element) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isInViewport(element) {
    if (!isVisible(element)) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
  }

  function getEnabledReelNextButtons() {
    const buttons = Array.from(
      document.querySelectorAll(
        [
          "ytd-reel-shelf-renderer #right-arrow button[aria-label*=\"Next\"]",
          "ytd-reel-shelf-renderer #right-arrow button[aria-label=\"Next\"]",
          "ytd-reel-shelf-renderer ytd-button-renderer[button-next] button"
        ].join(",")
      )
    );

    return buttons.filter((button) => {
      if (!isVisible(button)) {
        return false;
      }
      const disabled = button.disabled || button.getAttribute("aria-disabled") === "true";
      return !disabled;
    });
  }

  async function advanceReelShelves() {
    const nextButtons = getEnabledReelNextButtons();
    if (nextButtons.length === 0) {
      return false;
    }

    let movedAny = false;

    for (const button of nextButtons) {
      const shelf = button.closest("ytd-reel-shelf-renderer");
      const itemsTrack = shelf?.querySelector("#contents yt-horizontal-list-renderer #items");
      const scrollContainer = shelf?.querySelector("#contents yt-horizontal-list-renderer #scroll-container");
      const beforeTransform = itemsTrack?.style?.transform || "";
      const beforeScrollLeft = scrollContainer?.scrollLeft || 0;

      button.click();
      const moved = await waitForCondition(() => {
        const afterTransform = itemsTrack?.style?.transform || "";
        const afterScrollLeft = scrollContainer?.scrollLeft || 0;
        return beforeTransform !== afterTransform || beforeScrollLeft !== afterScrollLeft;
      }, REEL_NEXT_WAIT_MS);
      if (moved) {
        movedAny = true;
      }
    }

    return movedAny;
  }

  async function runRemovalLoop() {
    let roundsWithoutRemoval = 0;
    const maxRoundsWithoutRemoval = 6;

    while (!state.stopRequested && roundsWithoutRemoval < maxRoundsWithoutRemoval) {
      if (!onHistoryPage()) {
        throw new Error("Navigation detected: stopped to avoid clicking outside History.");
      }

      const removedInRound = await processVisibleShorts();
      const advancedReels = await advanceReelShelves();
      let removedAfterAdvance = false;

      if (advancedReels) {
        removedAfterAdvance = await processVisibleShorts();
      }

      if (removedInRound || removedAfterAdvance || advancedReels) {
        roundsWithoutRemoval = 0;
      } else {
        roundsWithoutRemoval += 1;
      }
      await sleep(100);
    }
  }

  async function start() {
    if (state.running) {
      return { ok: true, alreadyRunning: true };
    }

    if (!onHistoryPage()) {
      return { ok: false, error: "This only works on YouTube History page." };
    }

    state.running = true;
    state.stopRequested = false;
    state.removed = 0;
    state.lastRemovedTitle = "";
    state.processedShorts = new Set();

    await ensureShortsFilterSelected();
    notifyProgress("running");

    try {
      await runRemovalLoop();
      notifyProgress("done");
      return { ok: true, removed: state.removed, lastRemovedTitle: state.lastRemovedTitle };
    } catch (error) {
      notifyProgress("error", error?.message || "Unexpected error");
      return { ok: false, error: error?.message || "Unexpected error" };
    } finally {
      state.running = false;
    }
  }

  function stop() {
    state.stopRequested = true;
    state.running = false;
    notifyProgress("done");
    return { ok: true, removed: state.removed, lastRemovedTitle: state.lastRemovedTitle };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "START_REMOVE_SHORTS") {
      start().then(sendResponse);
      return true;
    }

    if (message?.type === "STOP_REMOVE_SHORTS") {
      sendResponse(stop());
      return;
    }
  });
})();
