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
    const accnameCases = await page.evaluate(() => {
      const hiddenLabel = document.createElement("span");
      hiddenLabel.id = "hidden-label";
      hiddenLabel.hidden = true;
      hiddenLabel.textContent = "Hidden referenced label";
      document.body.append(hiddenLabel);
      const hiddenTarget = document.createElement("button");
      hiddenTarget.setAttribute("aria-labelledby", "hidden-label");
      document.body.append(hiddenTarget);

      const cycleA = document.createElement("button");
      cycleA.id = "cycle-a";
      cycleA.setAttribute("aria-labelledby", "cycle-b");
      cycleA.textContent = "Button fallback";
      const cycleB = document.createElement("span");
      cycleB.id = "cycle-b";
      cycleB.setAttribute("aria-labelledby", "cycle-a");
      cycleB.textContent = "Cycle label";
      document.body.append(cycleA, cycleB);

      const prohibited = document.createElement("div");
      prohibited.setAttribute("role", "presentation");
      prohibited.setAttribute("aria-label", "Must not become a name");
      document.body.append(prohibited);

      const embeddedLabel = document.createElement("div");
      embeddedLabel.id = "embedded-label";
      embeddedLabel.append(document.createTextNode("Quantity "));
      const textbox = document.createElement("input");
      textbox.type = "text";
      textbox.value = "seven";
      embeddedLabel.append(textbox);
      document.body.append(embeddedLabel);
      const embeddedTarget = document.createElement("button");
      embeddedTarget.setAttribute("aria-labelledby", "embedded-label");
      document.body.append(embeddedTarget);

      const compute = node => window.SamuraiGUI.analyzeElement(node);
      return {
        hidden: compute(hiddenTarget),
        cycle: compute(cycleA),
        prohibited: compute(prohibited),
        embedded: compute(embeddedTarget)
      };
    });

    assert.equal(accnameCases.hidden.name, "Hidden referenced label", browserType.name() + ": directly referenced hidden label text must contribute");
    assert.equal(accnameCases.cycle.name, "Cycle label", browserType.name() + ": cyclic IDREF traversal must terminate and preserve reachable text");
    assert.equal(accnameCases.prohibited.name, "", browserType.name() + ": presentation role must prohibit an accessible name");
    assert.equal(accnameCases.embedded.name, "Quantity seven", browserType.name() + ": embedded textbox value must contribute to referenced label contents");
    process.stdout.write(browserType.name() + ": hidden reference + cycle + prohibited role + embedded control tests PASS\\n");
    process.stdout.write(browserType.name() + ": ShadowRoot IDREF + slot tests PASS\\n");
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
