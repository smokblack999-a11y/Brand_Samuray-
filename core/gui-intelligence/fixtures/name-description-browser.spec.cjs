const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const fixtureUrl = pathToFileURL(
  path.join(__dirname, "name-description-browser-tests.html")
).href;

test("all focused AccName browser fixtures pass", async ({ page, browserName }) => {
  await page.goto(fixtureUrl);
  await expect(page.locator("#summary")).toContainText("23/23 browser fixtures passed");
  await expect(page.locator("#summary")).toContainText("WhatSock 2.64");
  await expect(page.locator("#results .fail")).toHaveCount(0);
  await expect(page.locator("#results .pass")).toHaveCount(23);
  console.log(`AccName fixture result: ${await page.locator("#summary").textContent()} (${browserName})`);
});
