# Diashow Card

A simple image slideshow card for Home Assistant dashboards. It crossfades through a media folder or a list of images.

## Installation (HACS)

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

| Option | Default | Description |
| --- | --- | --- |
| `folder` | | Media folder. Subfolders are not included. |
| `images` | `[]` | List of URLs, `/local/...` paths or `media-source://` IDs |
| `interval` | `10` | Seconds per image |
| `fade` | `1` | Crossfade in seconds |
| `fit` | `cover` | `cover` or `contain` |
| `aspect_ratio` | `16/9` | Ignored if the grid cell has a fixed height |
| `shuffle` | `false` | Random order, reshuffled every round |

Tap the left third of the card to go back, or anywhere else to go forward. New files in the folder are picked up after each full round.
