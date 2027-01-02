# Dollarloop

A live macro dashboard for the US dollar: crisis map, stress indexes, forecasts and headlines.

Site: https://dollarloop.pages.dev/ (also at https://modivodi15-png.github.io/dollar-loop/)

The backend is TypeScript. It runs on GitHub and Cloudflare for free, uses no AI for what public sources give, and has no packages at run time. Node 24 runs it as it is.

- `public/` is the website. `data/model.json` holds the evidence, events, index parts, calendar and map.
- `src/update.ts` runs every half hour. It fetches headlines (title, source and link only) and market figures, checks them, and builds the site. If a check fails, the site stays as it was.
- `src/daily.ts` runs once a day, after 01:00 UTC. It saves the figures and events, fills in results on the calendar, adds new US release dates, central bank meetings and the Cleveland and Atlanta Feds' estimates, updates the map, and commits `data/`. GitHub stops the timers of a public project after 60 days without a change, so this commit also keeps the site running.
- `src/sources.ts` lists where each figure comes from. `src/slow.ts` has the ones asked for only once a day: trade policy uncertainty, the extra interest on renewed Treasury debt, big tech's investment against its cash, and the Fed's own projection of its rate, which the forecasts lean on. `src/calendar.ts` and `src/world.ts` do the calendar and the map's warning flags. `src/banks.ts` (the central banks of Ukraine and Taiwan, and the places that take another central bank's rate because they use its money), `src/imfrates.ts` (past central bank rates from the IMF, through DBnomics, saved in `data/imf-rates.json` and refreshed by hand with `npm run imf-rates`, since DBnomics stopped updating that dataset in August 2025), `src/currencies.ts` (Bank for International Settlements, US Treasury) and `src/plants.ts` (UNIDO, OECD, Taiwan) cover the countries that the Fed's and Eurostat's files leave out, and `src/growth.ts` reads the United Nations' growth figures. `src/homes.ts` builds the map's two house price layers, saved in `data/homes.json`: the change in home prices over a year from the Bank for International Settlements, and home prices against household income, as a share of the long-run average, from the OECD. Where the OECD doesn't publish that share it is worked out from its index, only with 15 years or more of figures. `data/checked.json` lists which source checked each country, so the page can tell "no flag" from "not checked". `src/atlas.ts` refreshes the map's yearly figures and grades from 1995 on, fills gaps from a second source where it matches, and counts the rest. It saves them in `data/map.json`; `public/world.js` holds only the shapes and names. The summary of each daily run lists the gaps. `src/flags.ts` works out the warning flags at the end of each past year, with the same limits as today, and saves them in `data/flags.json`. `src/check.ts` holds the checks.
- `data/schedule.json` has the dates that are published once a year: central bank meetings, retail sales and industrial output. Add 2028 when it is out.
- `src/tell.ts` opens an issue in this project when a source has failed for two days in a row, and closes it when all is well again. It can't report a complete stop, because then it doesn't run either.
- `alerts/` is the Cloudflare Worker that sends push alerts. It stores only anonymous delivery addresses. Its timer also starts the update at :12 and :42 each hour, using a GitHub key kept as the Cloudflare secret `GH_KEY`. The site's Refresh button uses the same key through `/refresh`: all visitors together get one run every five minutes, and the once-a-day part at most once an hour. Figures set by hand don't change. Until both programs in `alerts/` and `address/` are updated on Cloudflare, the button only loads the latest published figures.
- `address/` is the Cloudflare Pages program behind dollarloop.pages.dev. It keeps no copy: it passes on the current files from GitHub Pages.
- `npm run workers` turns those two into the JavaScript that Cloudflare runs.

## What needs a person

36 of the 59 index parts have no free public source, such as private credit defaults or Oracle's bond spread. Most change monthly, quarterly or yearly. They keep their last figure and its date. To change one, open Actions, choose "Set a figure", and type the part, the value and the date. The summary of each daily run lists the overdue ones; so does `npm run overdue`.

A short Claude run, Tuesday to Saturday, looks up what is due: `npm run due` lists it, and `node src/add.ts found.json` saves it after the same checks. It covers the parts below when a new figure can be out, forecasts and releases outside the US, rating changes, big news events and political signs.

Economists' forecasts, and release dates outside the US other than central bank meetings, aren't fetched by the backend. Free feeds such as Forex Factory's don't allow a public site to show them.

Rating changes, written news events, evidence and the political signs on the map are judgements, so nothing updates them automatically. Political signs run out when nobody has checked them for some months. Countries without them show as "Politics not checked". The map's "Deadly conflict" flag is measured: `src/violence.ts` adds up the Uppsala Conflict Data Program's monthly files in `data/violence.json`. They are provisional.

Every sign on the Reverse test page is worded so that Yes supports the thesis. How often a bust followed is worked out by hand and saved as `hit` (when Yes) and `miss` (when No) in `data/model.json`. A bust is a Federal Reserve bond spread (`gz_spread`) of 3 points or more within the next 24 months. Months run from January 2000 to November 2024, leaving out those already in a bust. Core inflation, the Fed funds rate and Baa yields come from FRED, and China's export volumes and world factory output from the CPB World Trade Monitor. `basis` is the small text beside a figure, for a stand-in or a sign that isn't tested. For `recession`, `hit` and `miss` are how often a US recession (`USREC` on FRED) started within the next 12 months. `src/recession.ts` updates those four signs every day. The "Tested evidence only" range is the same bust count, from 1973 and from 2000, for months with none, one or both of the `pair` sign's two halves on. Its figures are worked out by hand and sit in `public/app.js`. It doesn't feed the model. The Yield curve page shows `data/curve.json`, which `src/curve.ts` updates every day. The table of the same signs since the 1800s is fixed text in `public/index.html`: a year counts if a crisis on the page's wider US list starts in either of the next two years.

Each sign has a `group`: `debt` (is debt building up), `credit` (today's credit risk) or `now` (how things look now). For `debt`, `hit` and `miss` are how often a crisis started within two years, in the Macrohistory Database's 18 countries from 1870 to 2018. `src/debt.ts` updates the US figures from FRED each day. The 5% limit for private credit defaults is a judgement.

## Working on it

`npm ci`, then `npm run types`, `npm test` and `npm run update`. A pull request runs the same checks, plus a trial run against the real sources.

The odds come from a simple model that rests partly on judgement. They are not a forecast you should trade on, and this isn't investment advice.
