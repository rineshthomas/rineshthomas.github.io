import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { load } from "cheerio";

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

function checkAssets($, file) {
  const assets = new Set();
  for (const element of $("[src], [srcset], [href]")) {
    const ref = element.attribs.src ?? element.attribs.srcset ?? element.attribs.href;
    if (!/^\/?(?:(?:src|assets)\/|(?:site\.js|theme-init\.js|styles\.css)\?)/.test(ref)) continue;
    const url = new URL(ref, "https://logicleaptechnologies.com/");
    const contents = fs.readFileSync(new URL(".." + url.pathname, import.meta.url));
    if (element.attribs.as === "font") {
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
  const $ = load(html);
  const assets = checkAssets($, file);
  if (file === "index.html") {
    const tabs = $('[role="tab"]');
    assert.equal(tabs.length, 3);
    assert.equal(tabs.filter('[aria-selected="true"]').length, 1);
    for (const tab of tabs) {
      const panel = $("#" + tab.attribs["aria-controls"]);
      assert.equal(panel.attr("aria-labelledby"), tab.attribs.id);
      assert.equal(panel.is("[inert]"), tab.attribs["aria-selected"] !== "true");
    }
    const choices = $("#briefType option").map((_, option) => $(option).text()).get();
    for (const link of $("a[data-service]")) {
      assert.equal(link.attribs.href, "#contact");
      assert.ok(choices.includes(link.attribs["data-service"]));
    }
    assert.equal($("#briefFields[disabled]").length, 1);
    assert.equal($("#briefResult a").attr("href"), "/contact.html");
    for (const entry of ["reading-space.js", "world.js", "scenery.js", "site.js"]) {
      assert.ok(assets.has(`/src/${entry}`), `the homepage loads ${entry}`);
    }
    assert.equal($("canvas#world").length, 1);
    assert.equal($("main [data-zone]").length, 5);
    continue;
  }
  const themeInit = html.indexOf('src="/theme-init.js?v=');
  const stylesheet = html.indexOf('href="/styles.css?v=');
  assert.ok(themeInit >= 0 && themeInit < stylesheet, file + " loads theme-init before its stylesheet");
  for (const path of ["/styles.css", "/site.js", "/theme-init.js"]) {
    assert.ok(assets.has(path), file + " loads " + path);
  }
  assert.equal($(".nav-cta").attr("href"), "/#contact");
  assert.match(html, /<button[^>]+data-theme-toggle/, `${file} renders its theme button in HTML`);
  assert.doesNotMatch(html, /href="(?:\.\/)?index\.html"/, `${file} links home with /`);
  assert.equal($("canvas, [data-zone], [data-flight-help], script[src*='/world.js']").length, 0, `${file} keeps gameplay on the homepage`);
  const menu = $(".nav-menu-toggle");
  assert.equal(menu.length, 1);
  assert.equal($("#" + menu.attr("aria-controls")).length, 1);
}

console.log("Theme and interaction checks passed.");
