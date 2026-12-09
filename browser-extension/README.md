# SAMURAI GUI Capture — Chrome MV3 V1

## Purpose

A user-triggered desktop Chrome bridge that captures a bounded, read-only semantic snapshot of the active HTTP/HTTPS tab. It complements the Android AccessibilityService: this adapter reads the browser DOM, while Android exposes the platform accessibility tree.

## Install for local testing

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked** and select this `browser-extension/` folder.
4. Open an ordinary HTTP or HTTPS page.
5. Click the SAMURAI GUI Capture extension icon, then **Capture active tab**.
6. Inspect the snapshot JSON in the popup and use **Copy JSON** to copy it.

The extension is not published to the Chrome Web Store and has not been tested on a physical device. Standard Chrome for Android does not provide the same desktop extension runtime; use the Android Accessibility Bridge on the Samsung A54.

## Permissions

- `activeTab`: temporary access to the active tab after the user opens the extension popup.
- `scripting`: inject the vendored semantic engine and capture script into that active tab.
- `clipboardWrite`: copy the snapshot only after the user presses **Copy JSON**.

There are no host permissions, content scripts, background polling, storage permissions, or network APIs. Capture runs only after the user presses the button. It does not click, type, submit forms, navigate, alter page DOM, or send data to Core.

## Semantic computation

- Traverses ordinary DOM children, open Shadow Roots, and assigned slot elements.
- Uses the vendored WhatSock prototype 2.64, byte-identical to the Core vendor (Git blob `4eb5edaf2d29033ce897f81ea5cb44c857897704`).
- Supplies ShadowRoot-scoped IDREF lookup for elements inside open Shadow Roots.
- Includes a conservative fallback when accessible-name computation could expose an embedded control's current value.
- Limits traversal to 6,000 visited nodes, 300 candidate elements, and 180 KB serialized JSON.
- Excludes hidden elements from the exported element list; W3C hidden-reference behavior inside the name computation remains governed by the prototype.
- Marks all page-derived content as untrusted data.

## Deliberate limits

- Captures the top-level frame only in V1. Iframes are not traversed.
- Closed Shadow Roots are inaccessible.
- CSS-generated content, all host-language rules, role prohibition tables, and W3C 1.2 edge cases are not independently certified.
- This is not a platform accessibility-tree dump and does not provide computer vision.
- There is no Core upload, AI, Dual AI, Action Gateway, or automation action integration.
- Browser compatibility is not yet independently tested across Chromium derivatives.

## Validation

A Node test validates composed-tree traversal, the least-privilege MV3 manifest, no-network capture code, and exact vendor-file hash. CI success does not replace loading the unpacked extension in a desktop Chrome browser and testing real pages.

## Manual AccName fixture page

The repository includes `fixtures/accname-1.2-manual.html` with examples for IDREF order, self-reference, hidden referenced text, description precedence, name-from-content, host-language `alt`, prohibited presentation-role naming, ShadowRoot IDREF, and assigned slots.

For local testing from the repository root on a desktop with Python 3:

```bash
python3 -m http.server 8765
```

Open `http://127.0.0.1:8765/browser-extension/fixtures/accname-1.2-manual.html`, then use the extension popup to capture the page. Compare the element IDs and names against `window.SAMURAI_ACCNAME_FIXTURES` in DevTools. The expected values are diagnostic assertions for this pinned fixture, not an official W3C certification.

The fixture also deliberately includes an unassigned slot child; it should not appear in the composed-tree inventory.

## Optional manual submission to Core

After copying the JSON, save it locally as `snapshot.json`. An operator can submit it to the existing browser snapshot endpoint with an API key supplied locally:

```bash
curl --fail-with-body \
  -H "X-API-Key: $CORE_API_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @snapshot.json \
  "$CORE_BASE_URL/api/gui/intelligence/snapshot"
```

This request is separate from the extension. Core validates and returns the normalized snapshot; it does not persist it or invoke Dual AI. The endpoint has a 256 KB JSON body limit and a 20-request-per-minute process-local limiter. Do not put the API key into the web page or commit it to the repository.
