// Run from the repository root with Node 24+, playwright-core and installed Chrome.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { addReviewFiles, reviewLayout, reviewLargeFolder } = require("./review.cjs");

async function test() {
  const temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "pages-test-"));
  const root = temp.path;
  const site = path.join(root, "dist");
  const folder = "پروژه #1%";
  const prefix = "/Project-Explorer/";
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const name = decodeURIComponent(url.pathname.slice(prefix.length)) || "index.html";
    const file = path.resolve(site, name);
    if (
      !url.pathname.startsWith(prefix) ||
      !file.startsWith(site + path.sep) ||
      !fs.existsSync(file) ||
      !fs.statSync(file).isFile()
    ) {
      res.writeHead(404).end();
      return;
    }
    const mime = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css",
      ".js": "text/javascript",
      ".mjs": "text/javascript",
      ".json": "application/json",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".pdf": "application/pdf",
      ".wasm": "application/wasm",
      ".woff2": "font/woff2",
    };
    const data = fs.readFileSync(file);
    res.writeHead(200, {
      "Content-Type": mime[path.extname(name)] || "application/octet-stream",
      "Content-Length": data.length,
    });
    res.end(data);
  });
  let browser;
  try {
    assert.ok(fs.existsSync("app/index.html"), "Missing online browser client");
    for (const part of ["go.mod", "scripts", "app"])
      fs.cpSync(part, path.join(root, part), { recursive: true });
    const save = (name, data) => {
      const file = path.join(root, "Workspace", folder, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
    };
    save(
      "index.html",
      '<!doctype html><html dir="rtl"><head><link rel="stylesheet" href="assets/main.css"></head><body><h1>سلام</h1><button id="run">run</button><img src="assets/test.png"><a href="second.html">next</a><script src="logic.js"></script><script type="module" src="module.js"></script><img src="https://invalid.example/reject.png"></body></html>',
    );
    save("assets/main.css", "h1{color:rgb(18, 52, 86);background:url(./test.png)}");
    save(
      "assets/test.png",
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    save(
      "logic.js",
      'document.querySelector("#run").onclick=()=>document.querySelector("h1").textContent="clicked";try{parent.document.body.id="unsafe"}catch{}',
    );
    save("module.js", 'import {answer} from "./util.js"; document.body.dataset.result=answer');
    save("util.js", "export const answer=42;");
    save("second.html", "<h2>Page two</h2>");
    save("notes #%.txt", "Hello from Pages");
    save("table.csv", "A,B\nSample,42");
    save(".env", "do not publish");
    addReviewFiles(save);
    const channel = process.env.TEST_BROWSER === "msedge" ? "msedge" : "chrome";
    browser = await chromium.launch({
      channel,
      headless: true,
      chromiumSandbox: channel === "msedge",
    });
    const page = await browser.newPage({
      viewport: { width: 1366, height: 800 },
      acceptDownloads: true,
    });
    page.setDefaultTimeout(6000);
    await page.setContent("<h1>PDF test</h1>");
    save("test.pdf", await page.pdf());
    execFileSync("go", ["run", "./scripts", "-zip-depth", "1"], { cwd: root, windowsHide: true });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port + prefix;
    const errors = [];
    page.context().on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text().slice(0, 350));
    });
    page.context().on("weberror", (e) => console.error(e.error().message));
    page.on("pageerror", (err) => {
      errors.push(err.message);
      console.error(err.message);
    });
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(response.url());
    });
    await page.context().route("**/*", (route) => {
      const req = route.request();
      if (req.method() !== "GET" || !req.url().startsWith(base)) {
        errors.push(req.method() + " " + req.url());
        return route.abort();
      }
      return route.continue();
    });
    const card = (name) => page.locator("#items").getByRole("button", { name, exact: true });
    const click = (selector) => page.locator(selector).click();
    const download = async (selector, name) => {
      const [file] = await Promise.all([page.waitForEvent("download"), click(selector)]);
      assert.equal(file.suggestedFilename(), name);
      return fs.readFileSync(await file.path());
    };
    await page.goto(base, { waitUntil: "networkidle" });
    await card(folder).waitFor();
    assert.equal(
      await page
        .locator('#mode, #actions, input[type="password"],input[type="file"],#mediaExternal')
        .count(),
      0,
    );
    await card(folder).click({ button: "right" });
    const zip = await download('#context [data-action="download"]', folder + ".zip");
    assert.equal(zip.subarray(0, 2).toString(), "PK");
    await card(folder).click();
    await card("index.html").waitFor();
    assert.equal(await page.locator("#items button").count(), 9);
    await page.fill("#search input", "notes");
    assert.equal(await page.locator("#items button:visible").count(), 1);
    await card("notes #%.txt").click();
    await page.getByText("Hello from Pages", { exact: true }).waitFor();
    assert.equal((await download("#mediaDownload", "notes #%.txt")).toString(), "Hello from Pages");
    await click("#mediaClose");
    await page.fill("#search input", "");
    await click('button[data-icon="list"]');
    await card("assets").click();
    await card("test.png").waitFor();
    assert.ok(await page.locator("#downloadFolder").isHidden());
    await card("test.png").click();
    await page.waitForSelector("#mediaStage img");
    await click("#mediaClose");
    await click('.history [data-icon="left"]');
    await card("assets").click({ button: "right" });
    assert.equal(await page.locator('#context [data-action="download"]').count(), 0);
    await page.keyboard.press("Escape");
    await card("table.csv").click();
    await page.locator("#mediaStage td").getByText("Sample", { exact: true }).waitFor();
    await click("#mediaClose");
    await card("test.pdf").click();
    await page.waitForFunction(() => document.querySelector("#mediaStage canvas")?.width > 300);
    await click("#mediaClose");
    console.log("PASS navigation, ZIP, text, file download, picture, CSV, PDF");
    await card("index.html").click();
    const frame = page.frameLocator("#previewFrame");
    await frame.locator('body[data-result="42"]').waitFor();
    assert.equal(
      await frame.locator("h1").evaluate((h) => getComputedStyle(h).color),
      "rgb(18, 52, 86)",
    );
    assert.equal(
      await frame
        .locator("img")
        .first()
        .evaluate((img) => img.naturalWidth),
      1,
    );
    assert.equal(await page.locator("body").getAttribute("id"), null);
    assert.equal(await page.locator("#previewFrame").getAttribute("sandbox"), "allow-scripts");
    // The parent dialog animates independently of the button inside the iframe.
    await page.locator("#codeDialog").evaluate(async (dialog) => {
      await Promise.all(dialog.getAnimations().map((effect) => effect.finished));
    });
    await frame.locator("#run").click();
    await frame.getByText("clicked").waitFor();
    await frame.getByText("next").click();
    await frame.getByText("Page two").waitFor();
    await click('[data-code-mode="split"]');
    await page.fill("#sourceEditor", "<p>Temporary</p>");
    await click("#runPreview");
    await frame.getByText("Temporary").waitFor();
    const [pop] = await Promise.all([page.waitForEvent("popup"), click("#newPreviewTab")]);
    await pop
      .frameLocator("iframe")
      .getByText("Temporary")
      .waitFor({ timeout: 5000 })
      .catch(async (error) => {
        console.error(
          "Popup",
          pop.url(),
          await pop.evaluate(() => document.body.innerHTML.slice(0, 350)),
        );
        for (const f of pop.frames())
          console.error(
            "Frame",
            f.url(),
            await f.evaluate(() => [
              self.origin,
              location.origin,
              document.body?.innerText.slice(0, 80),
            ]),
          );
        throw error;
      });
    await pop.close();
    await click("#resetDrafts");
    await frame.getByText("سلام").waitFor();
    await page.locator("#sourceTree").getByText("assets", { exact: true }).click();
    await page.locator("#sourceTree").getByText("main.css", { exact: true }).click();
    await page.waitForFunction(() =>
      document.querySelector("#sourceEditor").value.startsWith("h1"),
    );
    await page.fill("#sourceEditor", "h1{color:rgb(10,20,30)}");
    await page.locator("#sourceTree").getByText("logic.js", { exact: true }).click();
    await page.waitForFunction(() =>
      document.querySelector("#sourceEditor").value.includes("clicked"),
    );
    await page.fill("#sourceEditor", "document.querySelector('h1').textContent='New draft'");
    await click("#runPreview");
    await frame.getByText("New draft").waitFor();
    assert.equal(
      await frame.locator("h1").evaluate((h) => getComputedStyle(h).color),
      "rgb(10, 20, 30)",
    );
    assert.equal((await download("#codeDownload", "logic.js")).includes("clicked"), true);
    await click("#closeCode");
    await card("index.html").click();
    await frame.getByText("سلام").waitFor();
    await click("#closeCode");
    console.log("PASS isolated HTML, CSS, modules, links, draft, popup and reset");
    await click("button[data-icon=globe]");
    await click('#languages [value="en"]');
    await click("button[data-icon=settings]");
    await click('#themes [value="dark"]');
    await page.waitForSelector('html[data-theme="dark"]');
    await page.keyboard.press("Escape");
    await card("index.html").click({ button: "right" });
    await click('#context [data-action="layers"]');
    await click("#groupCreate");
    await page.fill("#value", "Favorites");
    await click('#prompt [type="submit"]');
    await page.waitForFunction(
      () => !!Object.values(localStorage).some((val) => val.includes("Favorites")),
    );
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('html[lang="en"][dir="ltr"][data-theme="dark"]');
    await click("#collectionButton");
    await page.locator("#collections").getByText("Favorites", { exact: true }).click();
    await card("index.html").waitFor();
    for (const width of [720, 390, 320]) {
      await page.setViewportSize({ width, height: 720 });
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector("header").scrollWidth <= innerWidth + 1,
        ),
        "overflow " + width,
      );
    }
    const mobile = await browser.newPage({ viewport: { width: 375, height: 720 }, hasTouch: true });
    await mobile.goto(base, { waitUntil: "networkidle" });
    await mobile.getByRole("button", { name: folder, exact: true }).tap();
    const [downloaded] = await Promise.all([
      mobile.waitForEvent("download", { timeout: 5000 }),
      mobile.locator("#downloadFolder").tap({ timeout: 5000 }),
    ]);
    assert.equal(downloaded.suggestedFilename(), folder + ".zip");
    await mobile.setViewportSize({ width: 320, height: 700 });
    if (process.env.SCREENSHOT) await mobile.screenshot({ path: process.env.SCREENSHOT });
    assert.ok(
      await mobile.evaluate(() => document.querySelector("header").scrollWidth <= innerWidth + 1),
      "mobile header overflow",
    );
    assert.ok(
      await mobile.evaluate(() => {
        const content = document.querySelector("#content");
        const status = document.querySelector(".status");
        return (
          content.getBoundingClientRect().bottom <= status.getBoundingClientRect().top + 1 &&
          content.scrollHeight > content.clientHeight
        );
      }),
      "the mobile file grid must scroll above the status bar",
    );
    assert.equal(await mobile.locator("html").getAttribute("lang"), "fa");
    assert.deepEqual(errors, []);
    console.log("PASS settings, collections, responsive layout and independent visitor");
    await reviewLayout(mobile);
    await reviewLargeFolder(page, base);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
    temp.remove();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
