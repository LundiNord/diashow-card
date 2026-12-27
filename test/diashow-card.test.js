const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { JSDOM } = require("jsdom");

const SOURCE = readFileSync(join(__dirname, "../dist/diashow-card.js"), "utf8");
const TYPE = "custom:diashow-card";

let window;

beforeEach(() => {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
  window = dom.window;
  // jsdom doesn't load images: every URL "decodes" unless it contains "broken".
  window.HTMLImageElement.prototype.decode = async function () {
    if (this.src.includes("broken")) throw new Error("decode failed");
  };
  window.eval(SOURCE);
});

afterEach(() => window.close()); // also stops the slideshow timers

/** Objects made inside jsdom have other prototypes, which strict comparison rejects. */
const plain = (value) => JSON.parse(JSON.stringify(value));

const ms = (id) => `media-source://${id}`;
const image = (id) => ({ media_content_id: ms(id), media_class: "image", media_content_type: "image/jpeg", can_expand: false });
const folder = (id) => ({ media_content_id: ms(id), media_class: "directory", media_content_type: "", can_expand: true });
const audio = (id) => ({ media_content_id: ms(id), media_class: "music", media_content_type: "audio/mpeg", can_expand: false });

/** Fake Home Assistant with a media tree of { folder id: children }. */
function fakeHass(tree = {}) {
  const browsed = [];
  return {
    browsed,
    async callWS({ type, media_content_id: id }) {
      const key = id.replace("media-source://", "");
      if (type === "media_source/resolve_media") return { url: `http://ha.test/${key}` };
      assert.equal(type, "media_source/browse_media");
      browsed.push(key);
      if (!tree[key]) throw new Error("Path does not exist.");
      return { children: tree[key] };
    },
  };
}

async function until(condition, what) {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`Timed out waiting for ${what}`);
}

const settled = (card) => until(() => card._running && !card._busy && card._timer, "the card to settle");

async function showCard(config, hass = fakeHass()) {
  const card = window.document.createElement("diashow-card");
  card.setConfig({ type: TYPE, ...config });
  card.hass = hass;
  window.document.body.append(card);
  await settled(card);
  return {
    card,
    hass,
    message: () => card.shadowRoot.querySelector("p").textContent,
    shown: () => card.shadowRoot.querySelector("img.active")?.src,
    async click(x) {
      const box = card.shadowRoot.querySelector("ha-card");
      box.getBoundingClientRect = () => ({ left: 0, width: 300 });
      box.dispatchEvent(new window.MouseEvent("click", { clientX: x }));
      await settled(card);
    },
  };
}

test("registers the card for the card picker", () => {
  assert.equal(window.customCards.length, 1);
  assert.equal(window.customCards[0].type, "diashow-card");
});

test("rejects invalid options", () => {
  const card = window.document.createElement("diashow-card");
  assert.throws(() => card.setConfig({ images: "one.jpg" }), /images/);
  assert.throws(() => card.setConfig({ interval: 0 }), /interval/);
  assert.throws(() => card.setConfig({ fade: -1 }), /fade/);
});

test("uses the defaults for cleared fields", () => {
  for (const empty of [undefined, null, ""]) {
    const card = window.document.createElement("diashow-card");
    card.setConfig({ images: empty, interval: empty, fade: empty, fit: empty, aspect_ratio: empty });
    const { images, interval, fade, fit, aspect_ratio } = plain(card._config);
    assert.deepEqual({ images, interval, fade, fit, aspect_ratio }, {
      images: [], interval: 10, fade: 1, fit: "cover", aspect_ratio: "16/9",
    });
  }
});

test("shows example pictures until a folder or images are set", async () => {
  const view = await showCard({});
  assert.match(view.shown(), /^data:image\/svg/);
  assert.match(view.message(), /Example pictures/);
});

test("goes forward, wraps around and goes back on click", async () => {
  const view = await showCard({ images: ["http://x/1.jpg", "http://x/2.jpg"] });
  assert.equal(view.shown(), "http://x/1.jpg");
  await view.click(250);
  assert.equal(view.shown(), "http://x/2.jpg");
  await view.click(250);
  assert.equal(view.shown(), "http://x/1.jpg");
  await view.click(250);
  await view.click(10);
  assert.equal(view.shown(), "http://x/1.jpg");
});

test("skips broken images", async () => {
  const view = await showCard({ images: ["http://x/broken.jpg", "http://x/ok.jpg"] });
  assert.equal(view.shown(), "http://x/ok.jpg");
  assert.equal(view.message(), "");
});

test("says so when no image can be loaded", async () => {
  const view = await showCard({ images: ["http://x/broken.jpg"] });
  assert.equal(view.shown(), undefined);
  assert.equal(view.message(), "No image could be loaded");
});

test("shows only the images directly in the folder by default", async () => {
  const hass = fakeHass({ root: [audio("song"), folder("sub"), image("1")], sub: [image("2")] });
  const view = await showCard({ folder: ms("root") }, hass);
  assert.equal(view.shown(), "http://ha.test/1");
  assert.deepEqual(plain(view.card._list), [ms("1")]);
  assert.deepEqual(hass.browsed, ["root"]);
});

test("includes nested subfolders once each, skipping loops and unreadable ones", async () => {
  const hass = fakeHass({
    root: [folder("a"), folder("b"), folder("unreadable")],
    a: [image("1"), folder("deep")],
    b: [image("2")],
    deep: [image("3"), folder("root"), folder("a")],
  });
  const view = await showCard({ folder: ms("root"), subfolders: true }, hass);
  assert.deepEqual(plain(view.card._list), [ms("1"), ms("2"), ms("3")]);
  assert.deepEqual([...hass.browsed].sort(), ["a", "b", "deep", "root", "unreadable"]);
});

test("limits the number of subfolders", async () => {
  const tree = { root: Array.from({ length: 600 }, (_, i) => folder(`f${i}`)) };
  for (let i = 0; i < 600; i++) tree[`f${i}`] = [image(`i${i}`)];
  const view = await showCard({ folder: ms("root"), subfolders: true }, fakeHass(tree));
  assert.equal(view.card._list.length, 500);
});

test("explains why a folder shows no images", async () => {
  const hass = fakeHass({ empty: [], audio: [audio("song")], parent: [folder("empty")] });
  const message = async (config) => (await showCard(config, hass)).message();
  assert.equal(await message({ folder: ms("empty") }), "The folder is empty");
  assert.match(await message({ folder: ms("audio") }), /only other files/);
  assert.match(await message({ folder: ms("parent") }), /Turn on "Include subfolders"/);
  assert.match(await message({ folder: ms("parent"), subfolders: true }), /or its subfolders/);
  assert.equal(await message({ folder: ms("missing") }), "Can't read folder: Path does not exist.");
});

test("shuffle keeps every image", async () => {
  const images = Array.from({ length: 20 }, (_, i) => `http://x/${i}.jpg`);
  const view = await showCard({ images, shuffle: true });
  assert.deepEqual(plain(view.card._list).sort(), [...images].sort());
});

/** Opens the editor. Like in Home Assistant, ha-form is only defined once a built-in editor is requested. */
async function openEditor(config) {
  window.loadCardHelpers = async () => ({
    createCardElement: async () => ({
      constructor: {
        getConfigElement: async () => window.customElements.define("ha-form", class extends window.HTMLElement {}),
      },
    }),
  });
  const editor = await window.customElements.get("diashow-card").getConfigElement();
  const saved = [];
  editor.addEventListener("config-changed", (ev) => {
    saved.push(plain(ev.detail.config));
    editor.setConfig(ev.detail.config);
  });
  editor.setConfig({ type: TYPE, ...config });
  editor.hass = {};
  window.document.body.append(editor);
  const form = editor.querySelector("ha-form");
  return {
    form,
    change(values) {
      const detail = { value: { ...form.data, ...values } };
      form.dispatchEvent(new window.CustomEvent("value-changed", { bubbles: true, detail }));
      return saved.at(-1);
    },
  };
}

const navigateIds = [{}, { media_content_id: ms("pics"), media_content_type: "" }];

test("editor saves a picked folder as plain text and keeps other options", async () => {
  const editor = await openEditor({ folder: ms("old"), visibility: [1] });
  assert.equal(editor.form.data.browse.media_content_id, ms("old"));
  const config = editor.change({
    browse: { media_content_id: ms("pics"), media_content_type: "", metadata: { navigateIds } },
  });
  assert.deepEqual(config, { type: TYPE, folder: ms("pics"), visibility: [1] });
  assert.equal(editor.change({ interval: 5 }).folder, ms("pics"));
  assert.ok(editor.form.data.browse.metadata.navigateIds, "picker location is remembered");
});

test("editor uses the folder of a picked image", async () => {
  const editor = await openEditor({});
  const config = editor.change({
    browse: { media_content_id: ms("pics/a.jpg"), media_content_type: "image/jpeg", metadata: { navigateIds } },
  });
  assert.equal(config.folder, ms("pics"));
});

test("editor keeps the picker in step with typing and clearing", async () => {
  const editor = await openEditor({ folder: ms("old") });
  assert.equal(editor.change({ folder: ms("typed") }).folder, ms("typed"));
  assert.equal(editor.form.data.browse.media_content_id, ms("typed"));
  assert.equal(editor.change({ folder: "" }).folder, "");
  assert.equal(editor.form.data.browse, undefined);
});
