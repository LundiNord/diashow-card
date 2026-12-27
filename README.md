<img src="https://raw.githubusercontent.com/LundiNord/diashow-card/main/icon.svg" alt="" width="64" height="64">

# Diashow Card

A simple image slideshow card for Home Assistant dashboards. It crossfades through a media folder or a list of images.

## Installation (HACS)

[![Open your Home Assistant instance and open this repository in HACS.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=LundiNord&repository=diashow-card&category=plugin)

Click the button, add the repository, select **Download**, then reload the browser. Or add it by hand:

1. In HACS, open ⋮ → **Custom repositories**.
2. Paste the URL of this repository, choose the type **Dashboard**, and add it.
3. Open **Diashow Card** in HACS, select **Download**, then reload the browser.

Manual alternative: copy `dist/diashow-card.js` to `/config/www/` and add `/local/diashow-card.js` as a JavaScript module under Settings → Dashboards → ⋮ → Resources.

## Usage

```yaml
type: custom:diashow-card
folder: media-source://media_source/local/photos
interval: 10
shuffle: true
```

In the visual editor, **Browse media** opens the Home Assistant media browser: open a folder and pick it. Before Home Assistant 2026.8 folders can't be picked directly, so pick any image in the folder instead.

| Option | Default | Description |
| --- | --- | --- |
| `folder` | | Media folder |
| `subfolders` | `false` | Also show images from all subfolders (up to 500 folders) |
| `images` | `[]` | List of URLs, `/local/...` paths or `media-source://` IDs |
| `interval` | `10` | Seconds per image |
| `fade` | `1` | Crossfade in seconds |
| `fit` | `cover` | `cover` or `contain` |
| `aspect_ratio` | `16/9` | Ignored if the grid cell has a fixed height |
| `shuffle` | `false` | Random order, reshuffled every round |

Tap the left third of the card to go back, or anywhere else to go forward. New files in the folder are picked up after each full round.

## Development

```bash
npm install
npm test
```

The tests run the card in a simulated browser with a fake Home Assistant. They also run on GitHub for every pull request.
