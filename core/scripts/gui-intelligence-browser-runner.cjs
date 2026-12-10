"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, firefox } = require("playwright");

const bundlePath = process.env.GUI_INTELLIGENCE_BUNDLE;
if (!bundlePath) throw new Error("GUI_INTELLIGENCE_BUNDLE must point to the browser bundle");

async function runFor(browserType) {
  const browser = await browserType.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: path.resolve(bundlePath) });

    const shadowResult = await page.evaluate(() => {
      const outsideLabel = document.createElement("span");
      outsideLabel.id = "gui-label";
      outsideLabel.textContent = "Document label";
      document.body.append(outsideLabel);

      const outsideHelp = document.createElement("span");
      outsideHelp.id = "gui-help";
      outsideHelp.textContent = "Document help";
      document.body.append(outsideHelp);

      const host = document.createElement("div");
      document.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = [
        '<span id="gui-label">Shadow label</span>',
        '<span id="gui-help">Shadow description</span>',
        '<button id="shadow-action" aria-labelledby="gui-label" aria-describedby="gui-help"></button>'
      ].join("");

      const button = root.getElementById("shadow-action");
      return window.SamuraiGUI.analyzeElement(button);
    });

    assert.equal(shadowResult.name, "Shadow label", browserType.name() + ": ShadowRoot aria-labelledby must not resolve the document duplicate");
    assert.equal(shadowResult.description, "Shadow description", browserType.name() + ": ShadowRoot aria-describedby must not resolve the document duplicate");

    const slotResult = await page.evaluate(() => {
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = "<slot></slot>";
      const button = document.createElement("button");
      button.setAttribute("aria-label", "Slotted action");
      host.append(button);
      document.body.append(host);

      return window.SamuraiGUI.analyzeDocument(document, { useW3CPrototype: false });
    });

    assert.equal(slotResult.elements.some(item => item.name === "Slotted action"), true, browserType.name() + ": assigned slot control must be inventoried");
    process.stdout.write(browserType.name() + ": ShadowRoot IDREF + slot tests PASS\n");
  } finally {
    await browser.close();
  }
}

(async () => {
  await runFor(chromium);
  await runFor(firefox);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
