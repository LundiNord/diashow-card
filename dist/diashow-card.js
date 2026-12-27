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
 */
const DEFAULTS = {
  folder: "",
  images: [],
  interval: 10,
  fade: 1,
  fit: "cover",
  aspect_ratio: "16/9",
  shuffle: false,
};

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
    const c = { ...DEFAULTS, ...config };
    if (!Array.isArray(c.images)) throw new Error("'images' must be a list");
    if (!(Number(c.interval) >= 1)) throw new Error("'interval' must be at least 1 second");
    if (!(Number(c.fade) >= 0)) throw new Error("'fade' must be 0 or more");
    this._config = c;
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
    await this._load(run);
    if (run === this._run) this._step(1);
  }

  /** Builds the image list. Keeps the old one if the folder can't be read. */
  async _load(run) {
    const { folder, images, shuffle } = this._config;
    let list = images.filter(Boolean);
    this._error = "";
    if (folder) {
      try {
        const result = await this._hass.callWS({
          type: "media_source/browse_media",
          media_content_id: folder,
        });
        list = list.concat(
          (result.children || [])
            .filter((c) => c.media_class === "image" || (c.media_content_type || "").startsWith("image/"))
            .map((c) => c.media_content_id)
        );
      } catch (err) {
        this._error = `Can't read folder: ${err.message || err}`;
        if (this._list.length) return;
      }
    }
    if (run !== this._run) return;
    if (shuffle) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    }
    this._list = list;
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
      ? ""
      : this._error || (this._list.length ? "No image could be loaded" : "No images found");
    if (!shown) {
      this._imgs.forEach((img) => img.classList.remove("active"));
      this._current = undefined;
    }
    this._busy = false;
    this._timer = setTimeout(() => this._tick(run), (shown ? Number(this._config.interval) : 30) * 1000);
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
    return { folder: "media-source://media_source/local/photos", interval: 10 };
  }

  static getConfigForm() {
    const labels = {
      folder: "Media folder",
      images: "Single images (URL or /local/...)",
      interval: "Seconds per image",
      fade: "Fade duration",
      fit: "Image fit",
      aspect_ratio: "Aspect ratio",
      shuffle: "Shuffle",
    };
    return {
      schema: [
        { name: "folder", selector: { text: {} } },
        { name: "images", selector: { text: { multiple: true } } },
        { name: "interval", selector: { number: { min: 1, max: 3600, mode: "box", unit_of_measurement: "s" } } },
        { name: "fade", selector: { number: { min: 0, max: 5, step: 0.1, unit_of_measurement: "s" } } },
        { name: "fit", selector: { select: { mode: "dropdown", options: ["cover", "contain"] } } },
        { name: "aspect_ratio", selector: { text: {} } },
        { name: "shuffle", selector: { boolean: {} } },
      ],
      computeLabel: (field) => labels[field.name],
    };
  }
}

if (!customElements.get("diashow-card")) {
  customElements.define("diashow-card", DiashowCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "diashow-card",
    name: "Diashow Card",
    description: "Simple image slideshow with crossfade",
  });
}
