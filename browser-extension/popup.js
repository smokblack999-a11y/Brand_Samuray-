"use strict";

const captureButton = document.getElementById("capture");
const copyButton = document.getElementById("copy");
const statusNode = document.getElementById("status");
const summary = document.getElementById("summary");
const snapshotField = document.getElementById("snapshot");

let latestJson = "";

function setStatus(message) {
  statusNode.textContent = message;
}

captureButton.addEventListener("click", async () => {
  captureButton.disabled = true;
  copyButton.disabled = true;
  summary.hidden = true;
  latestJson = "";
  snapshotField.value = "";
  setStatus("Capturing the active tab…");

  let tab;
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tab = tabs && tabs[0];
    if (!tab || !Number.isInteger(tab.id)) throw new Error("ACTIVE_TAB_UNAVAILABLE");
    const url = new URL(tab.url || "");
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("UNSUPPORTED_PAGE_SCHEME");
    }

    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({
      target,
      world: "ISOLATED",
      files: [
        "vendor/accname-prototype.js",
        "lib/composed-tree.js",
        "capture.js"
      ]
    });

    const results = await chrome.scripting.executeScript({
      target,
      world: "ISOLATED",
      func: () => {
        const value = globalThis.__SAMURAI_GUI_SNAPSHOT || null;
        try { delete globalThis.__SAMURAI_GUI_SNAPSHOT; } catch (_) {}
        return value;
      }
    });

    const result = results && results[0] && results[0].result;
    if (!result || result.ok === false) {
      throw new Error(result && result.error ? result.error : "EMPTY_CAPTURE_RESULT");
    }

    latestJson = JSON.stringify(result, null, 2);
    snapshotField.value = latestJson;
    document.getElementById("origin").textContent = result.pageOrigin || "unknown";
    document.getElementById("count").textContent = String(result.totalVisibleSemanticElements || 0);
    document.getElementById("visited").textContent = String(result.totalInspected || 0);
    document.getElementById("truncated").textContent = result.truncated ? "yes" : "no";
    summary.hidden = false;
    copyButton.disabled = false;
    setStatus("Capture complete. Snapshot remains local to this popup.");
  } catch (error) {
    setStatus("Capture blocked: " + String(error && error.message || error));
  } finally {
    captureButton.disabled = false;
  }
});

copyButton.addEventListener("click", async () => {
  if (!latestJson) return;
  try {
    await navigator.clipboard.writeText(latestJson);
    setStatus("JSON copied to clipboard. No network request was made.");
  } catch (error) {
    setStatus("Clipboard blocked. Select the JSON text and copy it manually.");
  }
});
