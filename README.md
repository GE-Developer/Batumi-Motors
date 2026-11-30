# Batumi Motors

The website of Batumi Motors, a car rental company in Batumi, Georgia —
[batumimotors.com](https://batumimotors.com). Three languages, a catalog kept in
plain text files, zero dependencies, and static HTML at the end of it.

## Overview

The site shows the fleet, gives every car its own page with a price calculator,
and carries the current deals, the rental terms and a page about the company.
Russian, English and Georgian are three complete versions of the site, each at its
own addresses — not one set of pages with a language switch on top.

There is no database and no content management system. Every car is a folder in
this repository and every deal is a text file; a build turns them into finished
HTML, and Cloudflare serves the result. Add a car folder and the car appears in the
fleet with its own page in all three languages. Delete the folder and the page goes,
together with every link to it and its entry in the sitemap.

## Highlights

**No dependencies.** `package.json` has no `dependencies` section at all. Node runs
the TypeScript directly, with no compile step and no bundler. The whole toolchain is
seven build steps, a local server and four small libraries.

**Everything in the repository.** What is committed is exactly what visitors get. A
build needs no network, every price change is in the history, and the pages load
nothing from any other domain.

**Light pages.** A page weighs between 120 and 185 KB before compression — markup,
styles, fonts and scripts, photos aside. The fonts are split by alphabet, so each
page downloads only the sets its language needs, and the stylesheet, the largest
file, travels as about 17 KB.

**Photos sized for the screen.** The build cuts every photo into exactly the widths
the pages ask for, and `srcset` lets the browser pick the one that fits. Every file
name carries a hash of the photo's content, so photos are cached for a year and a
replaced photo still shows up at once.

**Photos without metadata.** Author names, editor account IDs, camera details and GPS
positions are removed from every photo, in the originals and in every copy. The
picture itself is not re-encoded: decoded pixels were checked to be identical. Only a
colour profile and an orientation flag stay, so a phone photo stored on its side
still shows upright.

**A strict Content-Security-Policy.** Scripts run only from the site itself or by the
hash of their exact text, and images load only from the site's own domain. The build
rewrites the policy whenever an inline script changes, so the two never drift apart.

**Accessible.** The contrast of every text and background pair is computed with the
WCAG formula and meets level AA in both themes. There is full keyboard navigation, a
visible focus ring and a correct heading hierarchy, and every animation respects
`prefers-reduced-motion`.

**Dark theme without a flash.** The saved theme is applied before the first paint, so
a dark page never flashes white on its way in.

**Three languages, kept in step.** The build checks the three dictionaries against
each other — 147 keys in each — and stops when one falls behind. Georgian is handled
down to its grammar: a numeral there takes the singular, and "from" is a suffix
rather than a word, so such phrases come from templates instead of joined strings.

**Ready for search engines.** All the text is in the HTML itself. Pages point to their
other-language versions with `hreflang`, describe the business and each car in
JSON-LD, carry Open Graph tags for link previews, and are listed in a sitemap whose
dates change only when a page's content does.

## How it works

Pages are assembled by substitution into marked regions. The two kinds of marker
divide the work:

```html
<!--#header-->  …  <!--#-->     the site's own text: shared blocks, dictionaries, settings
<!--@cars-->    …  <!--@-->     the catalog: cars and deals
```

Each script fills only its own markers and leaves the rest alone, so any of them can
run over the same page, in any order.

| Script | What it does |
|---|---|
| `photos.ts` | publishes the car photos and their smaller copies, without metadata |
| `update.ts` | spreads the site's own text: header, footer, dictionaries, language links |
| `cars.ts` | builds the grid of car cards |
| `deals.ts` | builds the deals |
| `car-pages.ts` | creates, updates and removes the page of each car |
| `sitemap.ts` | writes `sitemap.xml` and `robots.txt` by walking the finished site |
| `headers.ts` | writes the Content-Security-Policy line in `www/_headers` |
| `server.ts` | runs a local server that rebuilds pages as `cars/` and `deals/` change |

`server.ts` never reaches the host. It exists so that edits show up at once, and it
tells the browser not to cache anything.

## Cars

Each car is a folder in `WEB/cars/`. The folder's name becomes the car's address —
`/en/cars/toyota-rav4-2017/` — so it may contain only lowercase Latin letters,
digits and hyphens.

```
WEB/cars/toyota-rav4-2017/
├── car.txt          everything about the car, as "key = value" lines
├── ru.txt           the description; a blank line starts a new paragraph
├── en.txt
├── ka.txt
└── 1.jpg 2.jpg …    the photos, in name order; the first one is the cover
```

To add a car, copy a folder, rename it, edit `car.txt` and the descriptions, and put
the photos in. To take a car off the site, set `is_active = no` or delete its folder.
Folders whose names start with `_` are skipped.

In `car.txt`, an empty value means "not stated", and that line is simply left off the
page. Codes refer to dictionary entries: `class = suv` shows the text of `class-suv`,
so a new car needs nothing translated. A misspelt key, an unknown code or a letter in
a number stops the build, which names the file and the line.

| Field | Meaning |
|---|---|
| `is_active` | `no` takes the car and its pages off the site |
| `is_pinned` | `yes` also shows the car on the home page; with no car pinned, the home page shows the whole fleet |
| `sort_order` | position in the fleet, smaller first |
| `brand`, `model`, `year` | required |
| `class`, `body`, `transmission`, `fuel`, `fuel_grade`, `drive`, `steering`, `insurance` | codes from the `class-*`, `body-*`, `trans-*`, `fuel-*`, `grade-*`, `drive-*`, `steering-*`, `insurance-*` entries |
| `seats`, `doors`, `engine_l`, `power_hp`, `torque_nm`, `acceleration_s`, `consumption_l`, `tank_l`, `trunk_l`, `clearance_mm`, `weight_kg` | numbers, with a point for fractions |
| `features` | comma-separated codes from the `feature-*` entries |
| `tariffs` | the price ladder, `1: 55, 3: 50, 8: 45` — the number of days each price starts from, and the price per day in US dollars |
| `deposit_usd` | `0` reads "no deposit" |
| `min_driver_age`, `min_experience_y` | whole numbers |
| `mileage_limit_km` | per day; empty reads "no mileage limit" |
| `mileage_free_from_days` | the rental length, in days, from which the limit no longer applies |
| `cross_border` | `yes` or `no` |
| `delivery_city_usd`, `delivery_airport_usd` | the price of one leg; `0` reads "free", empty means not offered |

A car's pages are published only when it has a description in all three languages
and a price ladder, so that no language ever links to a page the others lack.

## Deals

Each deal is a text file in `WEB/deals/`:

```
is_active  = yes
sort_order = 10
badge      = −10%

ru.title = Именинникам
ru.text  = Скидка распространяется на весь срок аренды. …
en.title = Birthday discount
en.text  = The discount applies to the entire rental. …
ka.title = დაბადების დღეზე
ka.text  = …
```

`badge` is the text in the circle; leave it empty and there is no circle. A language
can have its own — `ru.badge`, `en.badge`, `ka.badge` — when the badge has words in
it.

## Running locally

```bash
cd WEB
npm start        # local server at http://localhost:4444, rebuilding as cars/ and deals/ change
npm run build    # rebuild every page and every photo
```

Node 24 or newer is required: it runs TypeScript without a compile step.

The smaller photo copies are made with `sips`, the image tool built into macOS, so a
change to the photos is built on a Mac and committed together with its copies.

## Deployment

The live site is a Cloudflare Worker that serves static files (`WEB/wrangler.jsonc`).
Workers Builds rebuilds and publishes it on every push to `main`. Its build settings
name `WEB` as the root directory, with `npm run build` as the build command and
`npx wrangler deploy` as the deploy command. The Linux build machine has no `sips`,
so it takes the photo copies from the repository; should any be missing, those photos
go out at full size until the next build on a Mac.

Styles, scripts and photos carry a hash of their content in their addresses, and the
fonts never change, so all of them are cached for a year. Pages are checked for
changes on every visit.

## Repository layout

```
├── Notes/               project notes, encrypted
├── Scripts/             encryption.command, which locks and unlocks Notes/
└── WEB/                 the site; Cloudflare builds from here
    ├── blocks/          header, footer, <head> — markup shared by every page
    ├── cars/            one folder per car
    ├── deals/           one file per deal
    ├── lib/             catalog, photos, dictionaries, marker substitution, pricing
    ├── scripts/         the build steps and the local server
    ├── templates/       the car page template
    ├── text/            the dictionaries: ru, en, ka
    ├── data.txt         domain, contacts, intercity delivery prices
    └── www/             the finished site, as served
        ├── ru/ en/ ka/  16 pages per language
        ├── photos/      car photos and their copies, written by the build only
        └── assets/      styles, fonts, scripts
```

Only the encrypted archive of the notes, `Notes/Notes.enc`, is in the repository.

## Fonts

Nunito and Noto Sans Georgian, both under the SIL Open Font License 1.1.

---

Made by [GE-Developer](https://ge-developer.tilda.ws).
