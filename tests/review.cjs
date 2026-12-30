const assert = require("node:assert/strict");
const fs = require("node:fs");
const longName = "exercise-" + "x".repeat(90);
const bigSource = "a".repeat(1048577);

function addReviewFiles(save) {
  save("assets/" + longName + ".html", "<h1>Preview</h1>");
  save("assets/" + longName + ".txt", "Text sample");
  save("assets/large.js", bigSource);
}

async function reviewLayout(page) {
  page.setDefaultTimeout(5000);
  const card = (name) => page.locator("#items").getByRole("button", { name, exact: true });
  const click = (id) => page.locator(id).click();
  const issues = [];
  const check = (ok, issue) => {
    if (!ok) issues.push(issue);
  };
  const fits = (id) =>
    page.locator(id).evaluate((node) => node.scrollWidth <= node.clientWidth + 1);
  const height = (id) => page.locator(id).evaluate((node) => node.clientHeight);
  await page.setViewportSize({ width: 568, height: 320 });
  check((await height("#content")) >= 130, "landscape files");
  await card("assets").tap();
  await page.setViewportSize({ width: 360, height: 800 });
  await card(longName + ".txt").tap();
  await page.locator("#mediaStage").getByText("Text sample").waitFor();
  check(await fits("#mediaDialog"), "long media name");
  await page.keyboard.press("Escape");
  await card(longName + ".html").tap();
  await page.frameLocator("#previewFrame").getByText("Preview").waitFor();
  check(await fits("#codeDialog"), "long code path");
  await page.selectOption("#previewSize", "tablet");
  check(
    await page.locator("#previewStage").evaluate((stage) => {
      stage.scrollLeft = 0;
      return (
        stage.querySelector("iframe").getBoundingClientRect().left >=
        stage.getBoundingClientRect().left - 1
      );
    }),
    "tablet start edge",
  );
  await page.selectOption("#previewSize", "desktop");
  await click('[data-code-mode="split"]');
  for (const [width, heightPx] of [
    [320, 568],
    [568, 320],
    [667, 375],
    [740, 360],
  ]) {
    await page.setViewportSize({ width, height: heightPx });
    await page.locator("#filePicker").waitFor();
    check(
      (await height("#sourceEditor")) >= 54 && (await height("#previewFrame")) >= 60,
      "split " + width,
    );
    check((await fits("#codeDialog")) && (await fits("#codeTools")), "tools " + width);
  }
  await click("#filePicker");
  await page.locator("#sourceTree").getByRole("button", { name: "large.js" }).click();
  await page
    .locator("#codeStatus")
    .getByText(/۱ مگابایت/)
    .waitFor();
  assert.equal(await page.locator("#sourceEditor").inputValue(), "");
  const [picked] = await Promise.all([page.waitForEvent("download"), click("#codeDownload")]);
  assert.equal(picked.suggestedFilename(), "large.js");
  await click("#sourceTabs button");
  await page.waitForFunction(() =>
    document.querySelector("#sourceEditor").value.includes("Preview"),
  );
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 740 });
  await card("large.js").tap();
  await page
    .locator("#codeStatus")
    .getByText(/۱ مگابایت/)
    .waitFor();
  const enabled = await page.isEnabled("#codeDownload");
  check(enabled, "download when preview is too large");
  if (enabled) {
    const [download] = await Promise.all([page.waitForEvent("download"), click("#codeDownload")]);
    assert.equal(download.suggestedFilename(), "large.js");
    assert.equal(fs.readFileSync(await download.path(), "utf8"), bigSource);
  }
  await page.keyboard.press("Escape");
  await page.locator("#skipFiles").focus();
  check(
    await page.locator("#skipFiles").evaluate((b) => b.getBoundingClientRect().top >= 0),
    "skip link",
  );
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "content");
  assert.deepEqual(issues, []);
  console.log("PASS long paths, simulated tablet, landscape, large download and skip");
}

async function reviewLargeFolder(page, base) {
  const url = base + "workspace.json";
  const entries = await page.evaluate(async () => (await fetch("./workspace.json")).json());
  const image = entries.find((entry) => entry.Name === "test.png");
  const note = entries.find((entry) => entry.Name === "notes #%.txt");
  const list = Array.from({ length: 2500 }, (_, i) => {
    const Name = "Item-" + i + (i === 0 || i === 2499 ? ".png" : ".txt");
    return { ...(Name.endsWith(".png") ? image : note), Name, Path: Name };
  });
  await page.route(url, (route) => route.fulfill({ json: list }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(base);
  const cards = page.locator("#items button");
  await cards.first().waitFor();
  assert.ok((await cards.count()) <= 150, "paint only the first batch");
  assert.match(await page.locator("output").innerText(), /2,500/);
  await cards.first().click();
  await page.locator("#pictureNext").click();
  assert.equal(await page.locator("#mediaTitle").innerText(), "Item-2499.png");
  await page.locator("#mediaClose").click();
  await page.fill("#search input", "Item-2498");
  assert.equal(await cards.count(), 1);
  assert.equal(await cards.first().getAttribute("aria-label"), "Item-2498.txt");
  await page.fill("#search input", "");
  await page.locator("#content").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForFunction(() => document.querySelectorAll("#items button").length > 150);
  await page.fill("#search input", "Item-2400");
  assert.equal(await cards.count(), 1);
  assert.equal(await page.locator("#moreFiles").isVisible(), false);
  await page.unroute(url);
  console.log("PASS 2500 entries, progressive rendering, offscreen search and gallery");
}

module.exports = { addReviewFiles, reviewLayout, reviewLargeFolder };
