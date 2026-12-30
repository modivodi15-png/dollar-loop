# Dollarloop

A live macro dashboard for the US dollar: crisis map, stress indexes, forecasts and headlines.

Site: https://dollarloop.pages.dev/ (also at https://modivodi15-png.github.io/dollar-loop/)

- `public/` is the website.
- `data/model.json` holds the evidence, events and index parts.
- `tools/update.py` runs every hour on GitHub. It fetches headlines (title, source and link only) and public market figures, checks them with `tools/feed.py`, and builds the site. If a check fails, the site stays as it was.
- `alerts/` is a small Cloudflare Worker that sends push alerts to installed copies of the app. It stores only anonymous delivery addresses. Its timer also starts the update at :12 and :42 each hour, using a GitHub key kept as the Cloudflare secret `GH_KEY`.
- `address/` is the small Cloudflare Pages program behind dollarloop.pages.dev. It keeps no copy: it passes on the current files from GitHub Pages.
- The `calendar` list in `data/model.json` holds data releases and central bank dates, with forecasts, results and sources. It also feeds the rows of the US economy list.
- `tools/sync.py` rebuilds `data/model.json` after the analysis update.

The odds come from a simple model that rests partly on judgement. They are not a forecast you should trade on, and this isn't investment advice.
