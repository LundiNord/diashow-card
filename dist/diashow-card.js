/**
 * diashow-card: a simple slideshow card for Home Assistant dashboards.
 *
 * type: custom:diashow-card
 * folder: media-source://media_source/local/photos   # and/or "images"
 * images:                                            # URLs, /local/... or media-source://...
 *   - /local/photos/one.jpg
 * interval: 10          # seconds per image
 * fade: 1               # crossfade in seconds
 * fit: cover            # cover | contain
 * aspect_ratio: 16/9
 * shuffle: false
 * subfolders: false     # also show images from all subfolders
 */
const DEFAULTS = {
  folder: "",
  images: [],
  interval: 10,
  fade: 1,
  fit: "cover",
  aspect_ratio: "16/9",
  shuffle: false,
  subfolders: false,
};

/** Example pictures, shown in the card picker and until a folder or images are set. */
const demoSlide = (top, bottom, sun, sunX, sunY, far, near) =>
  "data:image/svg+xml," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 160 90">
    <linearGradient id="s" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
    <path fill="url(#s)" d="M0 0h160v90H0z"/>
    <circle cx="${sunX}" cy="${sunY}" r="9" fill="${sun}"/>
    <path fill="${far}" d="M0 62 32 36l22 18 30-28 34 32 18-12 24 18v26H0z"/>
    <path fill="${near}" d="M0 74q40-18 82-4t78-6v26H0z"/>
  </svg>`);
const DEMO_IMAGES = [
  demoSlide("#5aa9e6", "#d7eefc", "#fff3c4", 124, 20, "#6c8ea8", "#4d8b5b"),
  demoSlide("#5b3a78", "#ff9e6d", "#ffe08a", 52, 40, "#7a4568", "#3b2546"),
  demoSlide("#0f1b3d", "#3c5488", "#f2f4ff", 118, 18, "#263a66", "#111c38"),
];
const DEMO_INTERVAL = 3;

const MAX_FOLDERS = 500; // limit for "subfolders", so a huge library can't flood Home Assistant
const PARALLEL_REQUESTS = 5;

const isImage = (item) =>
  item.media_class === "image" || (item.media_content_type || "").startsWith("image/");
const isMediaSource = (id) => id.startsWith("media-source://");

class DiashowCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: block; height: 100%; }
        ha-card {
          display: block; position: relative; overflow: hidden;
          width: 100%; height: 100%; box-sizing: border-box; cursor: pointer;
        }
        img {
          position: absolute; inset: 0; width: 100%; height: 100%;
          opacity: 0; transition: opacity var(--fade) ease-in-out;
        }
        img.active { opacity: 1; }
        p {
          position: absolute; inset: 0; margin: 0; padding: 16px;
          display: grid; place-items: center; text-align: center;
          color: var(--secondary-text-color); pointer-events: none;
        }
        p:empty { display: none; }
        .demo p {
          inset: auto 0 0; padding: 6px 12px; font-size: 12px;
          color: #fff; background: rgba(0, 0, 0, 0.45);
        }
      </style>
      <ha-card><img alt=""><img alt=""><p></p></ha-card>`;
    this._card = this.shadowRoot.querySelector("ha-card");
    this._imgs = [...this.shadowRoot.querySelectorAll("img")];
    this._message = this.shadowRoot.querySelector("p");
    this._run = 0; // increases on every restart, so outdated async work can stop
    this._card.addEventListener("click", (ev) => {
      const box = this._card.getBoundingClientRect();
      this._step(ev.clientX - box.left < box.width / 3 ? -1 : 1);
    });
  }

  setConfig(config) {
    // The editor sends cleared fields as undefined, and an empty YAML value is null.
    const isSet = ([, value]) => value !== undefined && value !== null && value !== "";
    const c = { ...DEFAULTS, ...Object.fromEntries(Object.entries(config).filter(isSet)) };
    if (!Array.isArray(c.images)) throw new Error("'images' must be a list");
    if (!(Number(c.interval) >= 1)) throw new Error("'interval' must be at least 1 second");
    if (!(Number(c.fade) >= 0)) throw new Error("'fade' must be 0 or more");
    this._config = c;
    this._demo = !c.folder && !c.images.some(Boolean);
    this._card.classList.toggle("demo", this._demo);
    this._card.style.aspectRatio = String(c.aspect_ratio).replace(":", "/");
    this._card.style.setProperty("--fade", `${Number(c.fade)}s`);
    this._imgs.forEach((img) => (img.style.objectFit = c.fit));
    this._stop();
    this._start();
  }

  set hass(hass) {
    this._hass = hass;
    this._start(); // does nothing if already running
  }

  connectedCallback() {
    this._start();
  }

  disconnectedCallback() {
    this._stop();
  }

  _stop() {
    this._run++;
    clearTimeout(this._timer);
    this._running = false;
    this._busy = false;
  }

  async _start() {
    if (this._running || !this._hass || !this._config || !this.isConnected) return;
    this._running = true;
    const run = this._run;
    this._list = [];
    this._index = -1;
    if (!this._current) this._message.textContent = "Loading…";
    await this._load(run);
    if (run === this._run) this._step(1);
  }

  /** Builds the image list. Keeps the old one if the folder can't be read. */
  async _load(run) {
    const { folder, images, shuffle } = this._config;
    let list = this._demo ? DEMO_IMAGES : images.filter(Boolean);
    this._error = "";
    if (folder) {
      try {
        list = list.concat(await this._folderImages(folder, run));
      } catch (err) {
        this._error = `Can't read folder: ${err.message || err}`;
        if (this._list.length) return;
      }
    }
    if (run !== this._run) return;
    if (shuffle && !this._demo) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    }
    this._list = list;
  }

  async _browse(id) {
    const result = await this._hass.callWS({ type: "media_source/browse_media", media_content_id: id });
    const children = result.children || [];
    return {
      images: children.filter(isImage).map((c) => c.media_content_id),
      folders: children.filter((c) => !isImage(c) && c.can_expand).map((c) => c.media_content_id),
      count: children.length,
    };
  }

  /** Image ids of the folder, and of everything below it if "subfolders" is on. */
  async _folderImages(folder, run) {
    const root = await this._browse(folder);
    const images = [...root.images];
    if (this._config.subfolders) {
      const seen = new Set([folder, ...root.folders]);
      const queue = [...seen].slice(1, MAX_FOLDERS + 1);
      let next = 0;
      while (next < queue.length && run === this._run) {
        const batch = queue.slice(next, next + PARALLEL_REQUESTS);
        next += batch.length; // a batch can be short, and adds its own subfolders to the queue
        // An unreadable subfolder is skipped.
        const results = await Promise.all(batch.map((id) => this._browse(id).catch(() => undefined)));
        for (const result of results.filter(Boolean)) {
          images.push(...result.images);
          for (const id of result.folders) {
            if (seen.has(id) || queue.length >= MAX_FOLDERS) continue;
            seen.add(id);
            queue.push(id);
          }
        }
      }
    }
    if (!images.length && run === this._run) {
      if (!root.count) this._error = "The folder is empty";
      else if (!root.folders.length) this._error = "No images in this folder, only other files";
      else if (this._config.subfolders) this._error = "No images in this folder or its subfolders";
      else this._error = 'No images in this folder, only subfolders. Turn on "Include subfolders" to show their images.';
    }
    return images;
  }

  async _step(dir) {
    if (this._busy || !this._running) return;
    this._busy = true;
    clearTimeout(this._timer);
    const run = this._run;
    let shown = false;

    // Broken images are skipped; give up after one full pass.
    for (let tries = 0; tries < Math.max(this._list.length, 1) && !shown; tries++) {
      let next = this._index + dir;
      if (next >= this._list.length && this._index >= 0) {
        await this._load(run); // end of the round: pick up new files, reshuffle
        if (run !== this._run) return;
        next = 0;
      }
      if (!this._list.length) break;
      this._index = (next + this._list.length) % this._list.length;
      shown = await this._show(this._list[this._index], run);
      if (run !== this._run) return;
    }

    this._message.textContent = shown
      ? (this._demo ? "Example pictures: choose a folder or images" : "")
      : this._error || (this._list.length ? "No image could be loaded" : "No images found");
    if (!shown) {
      this._imgs.forEach((img) => img.classList.remove("active"));
      this._current = undefined;
    }
    this._busy = false;
    const interval = this._demo ? DEMO_INTERVAL : Number(this._config.interval);
    this._timer = setTimeout(() => this._tick(run), (shown ? interval : 30) * 1000);
  }

  async _tick(run) {
    if (!this._list.length) await this._load(run); // e.g. folder was empty or unreachable
    if (run === this._run) this._step(1);
  }

  async _show(id, run) {
    if (id === this._current) return true;
    const active = this._imgs.find((img) => img.classList.contains("active"));
    const target = this._imgs.find((img) => img !== active);
    try {
      // Media URLs are signed and expire, so resolve them right before use.
      const url = isMediaSource(id)
        ? (await this._hass.callWS({ type: "media_source/resolve_media", media_content_id: id })).url
        : id;
      if (run !== this._run) return false;
      target.src = url;
      await target.decode();
    } catch (err) {
      return false;
    }
    if (run !== this._run) return false;
    target.classList.add("active");
    if (active) active.classList.remove("active");
    this._current = id;
    return true;
  }

  getCardSize() {
    return 4;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 3, min_rows: 2 };
  }

  static getStubConfig() {
    return { folder: "", interval: 10 }; // no folder: the picker previews the example pictures
  }

  static async getConfigElement() {
    if (!customElements.get("ha-form")) {
      // Home Assistant loads its form elements on demand; opening a built-in editor pulls them in.
      const helpers = await window.loadCardHelpers();
      const card = await helpers.createCardElement({ type: "entities", entities: [] });
      await card.constructor.getConfigElement();
    }
    return document.createElement("diashow-card-editor");
  }
}

const EDITOR_LABELS = {
  folder: "Media folder",
  browse: "Browse media",
  images: "Single images (URL or /local/...)",
  interval: "Seconds per image",
  fade: "Fade duration",
  fit: "Image fit",
  aspect_ratio: "Aspect ratio",
  shuffle: "Shuffle",
  subfolders: "Include subfolders",
};
const EDITOR_HELPERS = {
  folder: "e.g. media-source://media_source/local/photos",
  browse: "Pick a folder, or any image in it to use its folder",
};
const EDITOR_SCHEMA = [
  { name: "folder", selector: { text: {} } },
  // "directory" makes folders pickable (Home Assistant 2026.8+). Older versions only offer files.
  { name: "browse", selector: { media: { accept: ["directory", "image/*"] } } },
  { name: "subfolders", selector: { boolean: {} } },
  { name: "images", selector: { text: { multiple: true } } },
  { name: "interval", selector: { number: { min: 1, max: 3600, mode: "box", unit_of_measurement: "s" } } },
  { name: "fade", selector: { number: { min: 0, max: 5, step: 0.1, unit_of_measurement: "s" } } },
  { name: "fit", selector: { select: { mode: "dropdown", options: ["cover", "contain"] } } },
  { name: "aspect_ratio", selector: { text: {} } },
  { name: "shuffle", selector: { boolean: {} } },
];

/** The folder of a media picker value: the picked folder itself, or the one containing the picked image. */
const pickedFolder = ({ media_content_id: id, media_content_type: type, metadata }) =>
  ((type || "").startsWith("image/") && metadata?.navigateIds?.at(-1)?.media_content_id) || id || "";

/** Visual editor. "browse" exists only in the form; the config keeps the folder as a plain string. */
class DiashowCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  _render() {
    if (!this._config || !this._hass) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.schema = EDITOR_SCHEMA;
      this._form.computeLabel = (field) => EDITOR_LABELS[field.name];
      this._form.computeHelper = (field) => EDITOR_HELPERS[field.name];
      this._form.addEventListener("value-changed", (ev) => this._changed(ev));
      this.append(this._form);
    }
    const folder = this._config.folder || "";
    if (folder !== (this._browse?.media_content_id || "")) {
      this._browse = folder ? { media_content_id: folder, media_content_type: "" } : undefined;
    }
    this._form.hass = this._hass;
    if (this._dataConfig !== this._config) {
      this._dataConfig = this._config;
      this._form.data = { ...this._config, browse: this._browse };
    }
  }

  _changed(ev) {
    ev.stopPropagation();
    const { browse, ...config } = ev.detail.value;
    if (browse !== this._browse) {
      config.folder = browse ? pickedFolder(browse) : "";
      // Keep the location, so the picker reopens where it was left.
      this._browse = {
        media_content_id: config.folder,
        media_content_type: "",
        metadata: { navigateIds: browse?.metadata?.navigateIds },
      };
    }
    this._config = config;
    this._render();
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
  }
}

if (!customElements.get("diashow-card")) {
  customElements.define("diashow-card", DiashowCard);
  customElements.define("diashow-card-editor", DiashowCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "diashow-card",
    name: "Diashow Card",
    description: "Simple image slideshow with crossfade",
    preview: true,
    documentationURL: "https://github.com/LundiNord/diashow-card",
  });
}
