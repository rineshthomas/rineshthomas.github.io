import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { parse } from "node-html-parser";

const source = fs.readFileSync(new URL("../site.js", import.meta.url), "utf8");

function run({ saved = null, prefersDark = false, scrollY = 0 } = {}) {
  const listeners = {};
  const toggle = {
    dataset: {},
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, listener) { listeners[name] = listener; },
  };
  const meta = {};
  const root = { dataset: {}, style: {} };
  const storage = {
    value: saved,
    getItem() { return this.value; },
    setItem(key, value) { this.value = value; },
  };
  const header = {
    classList: { toggle(name, value) { header[name] = value; } }
  };

  vm.runInNewContext(source, {
    document: {
      documentElement: root,
      querySelector(selector) {
        if (selector === 'meta[name="theme-color"]') return meta;
        if (selector === "[data-theme-toggle]") return toggle;
        if (selector === ".site-header") return header;
        return null;
      },
      querySelectorAll: () => [],
    },
    scrollY,
    window: {
      addEventListener(name, listener) { listeners[name] = listener; },
      matchMedia: () => ({
        matches: prefersDark,
        addEventListener(name, listener) { listeners.system = listener; },
      }),
      setTimeout,
    },
    localStorage: storage,
    navigator: {},
  });

  return { listeners, meta, root, header, storage, toggle };
}

const system = run({ prefersDark: true });
assert.equal(system.root.dataset.theme, "dark");
assert.equal(system.toggle["aria-label"], "Switch to light mode");
assert.equal(system.meta.content, "#071322");

system.listeners.click();
assert.equal(system.root.dataset.theme, "light");
assert.equal(system.storage.value, "light");
assert.equal(system.toggle["aria-pressed"], "false");

const saved = run({ saved: "light", prefersDark: true });
assert.equal(saved.root.dataset.theme, "light");
assert.equal(run().root.dataset.theme, "dark");

assert.equal(system.header.scrolled, false);
assert.equal(run({ scrollY: 50 }).header.scrolled, true);

function checkAssets(page, file) {
  const assets = new Set();
  for (const element of page.querySelectorAll("[src], [srcset], [href]")) {
    const { src, srcset, href, as } = element.attributes;
    const ref = src ?? srcset ?? href;
    if (!/^\/?(?:(?:src|assets)\/|(?:site\.js|theme-init\.js|styles\.css)\?)/.test(ref)) continue;
    const url = new URL(ref, "https://logicleaptechnologies.com/");
    const contents = fs.readFileSync(new URL(".." + url.pathname, import.meta.url));
    if (as === "font") {
      // A preload must share the exact URL used by @font-face.
      const css = fs.readFileSync(new URL("../src/scenery.css", import.meta.url), "utf8");
      assert.ok(css.includes(".." + url.pathname + url.search), ref + " is used by the font stylesheet");
    } else {
      const digest = createHash("sha256").update(contents).digest("hex").slice(0, 12);
      assert.equal(url.searchParams.get("v"), digest, file + " references the current " + ref);
    }
    assets.add(url.pathname);
  }
  return assets;
}

for (const file of fs.readdirSync(new URL("../", import.meta.url)).filter((name) => name.endsWith(".html"))) {
  const html = fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const page = parse(html);
  const assets = checkAssets(page, file);
  if (file === "index.html") {
    const tabs = page.querySelectorAll('[role="tab"]');
    assert.equal(tabs.length, 3);
    assert.equal(page.querySelectorAll('[role="tab"][aria-selected="true"]').length, 1);
    for (const tab of tabs) {
      const panel = page.getElementById(tab.getAttribute("aria-controls"));
      assert.ok(panel, tab.id + " controls an existing panel");
      assert.equal(panel.getAttribute("aria-labelledby"), tab.id);
      assert.equal(panel.hasAttribute("inert"), tab.getAttribute("aria-selected") !== "true");
    }
    const choices = page.querySelectorAll("#briefType option").map(option => option.textContent);
    for (const link of page.querySelectorAll("a[data-service]")) {
      assert.equal(link.getAttribute("href"), "#contact");
      assert.ok(choices.includes(link.getAttribute("data-service")));
    }
    assert.equal(page.querySelectorAll("#briefFields[disabled]").length, 1);
    assert.equal(page.querySelector("#briefResult a")?.getAttribute("href"), "/contact.html");
    for (const entry of ["reading-space.js", "world.js", "scenery.js", "site.js"]) {
      assert.ok(assets.has(`/src/${entry}`), `the homepage loads ${entry}`);
    }
    assert.equal(page.querySelectorAll("canvas#world").length, 1);
    assert.equal(page.querySelectorAll("main [data-zone]").length, 5);
    continue;
  }
  const themeInit = html.indexOf('src="/theme-init.js?v=');
  const stylesheet = html.indexOf('href="/styles.css?v=');
  assert.ok(themeInit >= 0 && themeInit < stylesheet, file + " loads theme-init before its stylesheet");
  for (const path of ["/styles.css", "/site.js", "/theme-init.js"]) {
    assert.ok(assets.has(path), file + " loads " + path);
  }
  assert.equal(page.querySelector(".nav-cta")?.getAttribute("href"), "/#contact");
  assert.match(html, /<button[^>]+data-theme-toggle/, `${file} renders its theme button in HTML`);
  assert.doesNotMatch(html, /href="(?:\.\/)?index\.html"/, `${file} links home with /`);
  assert.equal(page.querySelectorAll("canvas, [data-zone], [data-flight-help], script[src*='/world.js']").length, 0, `${file} keeps gameplay on the homepage`);
  const menu = page.querySelectorAll(".nav-menu-toggle");
  assert.equal(menu.length, 1);
  assert.equal(page.querySelectorAll("#" + menu[0].getAttribute("aria-controls")).length, 1);
}

console.log("Theme and interaction checks passed.");
