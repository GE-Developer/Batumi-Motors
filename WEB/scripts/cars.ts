/*
  cars.ts — takes the cars from cars/ and lays them out across the fleet pages,
  in all three languages.

  How it differs from update.ts
      update.ts distributes the site's own text: header, footer, phone number.
      Its markers carry a hash:           <!--#footer--> … <!--#-->
      cars.ts distributes the catalog: the cars themselves.
      Its markers carry an at sign:       <!--@cars-->   … <!--@-->

      The scripts do not get in each other's way, and the order they run in does
      not matter: each one sees only its own markers.

  What it fills
      <!--@cars-->        the grid of cards on the fleet page, and the pinned
                          cars on the home page
      <!--@fleet-size-->  the number of cars on the "About" page

  Where it takes things from
      data.txt          the WhatsApp number
      text/*.txt        the translation of codes: the "economy" code becomes the
                        word for it in each of the three languages
      cars/<slug>/      the cars themselves: car.txt, the photos
                        (read by lib/catalog.ts, the photos by lib/photos.ts)

      The car files hold codes, not words. So a new car needs nothing translated
      again, and forgetting Georgian is impossible: a missing key stops the
      script, and it says which one.

  Only cars with is_active = yes are shown. Switch it to no and the car
  disappears from all three languages on the next run.

  Run:   node cars.ts   (photos.ts first, if a photo was added — npm run build
                         runs both, in that order)
*/

import { LANGS, fail, readData, readText, fillMarkers, word, plural, escape, escapeAttr, noteOnce,
         type Lang, type Values } from "../lib/site.ts";
import { loadCars, type Car } from "../lib/catalog.ts";
import { published, srcsetAttrs, CARD_WIDTHS, CARD_SIZES, type Published } from "../lib/photos.ts";
import { minPrice } from "../lib/tariffs.ts";

export type { Car };

/** A car's photos as the site serves them, in the car's own order. A photo that
    publishPhotos() has not put in place yet is left out and named in the
    terminal: the page goes out with the photos it has rather than with a broken
    image.

    It lives here rather than in car-pages.ts because the gallery is not its only
    caller — the car's structured data has to name the same pictures the page
    shows, and two lists built by two pieces of code drift apart. */
export function livePhotos(car: Car): Published[] {
  const working: Published[] = [];
  for (const photo of car.photos) {
    const live = published(photo);
    if (live) working.push(live);
    else noteOnce(`  ⚠ ${car.slug}: ${photo.file} is not on the site yet — run npm run build ` +
                  "(or node scripts/photos.ts) to put it there");
  }
  return working;
}

/** "from $35 per day" — as a whole template, not assembled from pieces.

    In Georgian "from" goes at the end: დღეში $35-დან. Build the string out of
    separate words and Georgian falls apart. So the dictionary holds the whole
    phrase, and a hash marks the place for the price.
*/
function priceLine(text: Values, price: number, page: string): string {
  const template = word(text, "price-from", page);
  if (!template.includes("#"))
    // throw, not fail(): this function is called from card() inside render(),
    // and the watcher in server.ts pokes render() whenever cars/ changes.
    // process.exit() here would mean a malformed line in text/*.txt takes down
    // the whole server.
    throw new Error(`${page}: the hash is missing from the price-from key — the script has nowhere to put the price`);
  const [before, after] = [template.slice(0, template.indexOf("#")),
                           template.slice(template.indexOf("#") + 1)];

  // Air around the number only where the text has a space. In Georgian "-დან"
  // is glued tight to the number and must not be pushed away: it is a word
  // ending, not a separate caption.
  const classes = ["price__value"];
  if (/\s$/.test(before)) classes.push("price__value--gap-left");
  if (/^\s/.test(after)) classes.push("price__value--gap-right");

  // The template pieces are ours, from text/*.txt, and right now they hold
  // neither angle brackets nor quotes. escape() here is not about distrusting
  // our own file but about a single rule: nothing reaches the markup bypassing
  // escaping — otherwise one day somebody forgets this path was special.
  return `<span class="muted small">${escape(before)}</span>` +
         `<span class="${classes.join(" ")}">$${price}</span>` +
         `<span class="muted small">${escape(after)}</span>`;
}

/** The heading level for a car's name. It differs from page to page, and that is
    not decoration: on the fleet page the cards come directly under the page's
    <h1>, while on the home page they come under the "Fleet" <h2>. Nail the level
    down and one of the two pages gets a hole in its outline: h1 → h3. A screen
    reader reads the page by exactly that outline. The level changes nothing
    visually: the whole look of .card__name comes from the class. */
type Level = "h2" | "h3";

function card(car: Car, lang: Lang, text: Values, data: Values,
              first: boolean, page: string, level: Level): string {
  const name = `${car.brand} ${car.model}`;
  // escapeAttr(), not merely escape(): the caption goes into alt="…", which is
  // an attribute — a quote in the make or model (should there ever be one) has
  // to become &quot;, otherwise it closes alt early and tears up the rest of the
  // tag.
  const caption = escapeAttr(word(text, "photo-alt", page).replace("#", `${name} ${car.year}`));

  // The cover is the first photo in the car's folder.
  const cover = livePhotos(car)[0];
  let media: string;
  if (cover) {
    // The first card loads immediately, the rest when they are scrolled to.
    const loadingAttrs = first ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
    // escapeAttr() on the address: it carries a file name from the car's
    // folder, and a quote in it would close src early, turning the rest of the
    // tag into markup on the page. The widths and sizes, measured on the real
    // card, are explained in lib/photos.ts.
    const sized = srcsetAttrs(cover, CARD_WIDTHS, CARD_SIZES);
    media = `<img class="photo" src="${escapeAttr(cover.url)}" alt="${caption}"${sized}\n` +
            `                   width="545" height="366" ${loadingAttrs} decoding="async">`;
  } else {
    media = `<div class="photo--empty">${escape(word(text, "photo-soon", page))}</div>`;
  }

  // Clicking the card leads to the car's page, which car-pages.ts makes under
  // the same folder name. The catalog only hands over cars whose folder name is
  // fit for an address, so the link always has a page behind it.
  const carHref = escapeAttr(`/${lang}/cars/${car.slug}/`);

  // The button opens WhatsApp with the message already written: the manager sees
  // straight away which car this is about, and the client has nothing to type.
  const message = word(text, "wa-text", page).replace("#", `${name} ${car.year}`);
  const bookingUrl = `https://wa.me/${data["whatsapp"]}?text=${encodeURIComponent(message)}`;

  const chips: string[] = [];
  if (car.class) chips.push(word(text, `class-${car.class}`, page));
  if (car.transmission) chips.push(word(text, `trans-${car.transmission}`, page));
  if (car.seats)
    chips.push(`${car.seats} ${word(text, "seats-" + plural(lang, car.seats), page)}`);

  const chipsHtml = chips.map((c) => `                <li class="chip">${escape(c)}</li>`).join("\n");

  return `        <li>
          <article class="card">

            <div class="card__media">
              ${media}
            </div>

            <div class="card__body">
              <${level} class="card__name">
                <a href="${carHref}">${escape(name)}<span class="card__year">${car.year}</span></a>
              </${level}>

              <ul class="chips">
${chipsHtml}
              </ul>

              <div class="card__foot">
                <p class="price">${priceLine(text, minPrice(car.tariffs), page)}</p>
                <a class="btn btn--ghost card__more" href="${bookingUrl}" rel="noopener">${escape(word(text, "cta", page))}</a>
              </div>
            </div>

          </article>
        </li>`;
}

/** Lay the cars out across the pages. Returns the list of files touched.
    Separate from main because the watcher in server.ts does the same thing: it
    notices an edit in cars/ and calls this function itself. */
export function render(cars: Car[], data: Values = readData()): string[] {
  const changed: string[] = [];

  for (const lang of LANGS) {
    const page = `www/${lang}/cars/index.html`;
    const text = readText(lang);

    const wrap = (list: string[]) =>
      '      <ul class="grid">\n' + list.join("\n") + "\n      </ul>";

    const cards = cars.map((car, i) => card(car, lang, text, data, i === 0, page, "h2"));
    if (fillMarkers(page, { cars: wrap(cards) }, "cars")) changed.push(page);

    // The home page is a shop window, not a catalogue: only cars with
    // is_pinned = yes. If none is pinned, we show the whole fleet: an empty
    // window is worse than a full one.
    const homeCars = `www/${lang}/index.html`;
    const pinned = cars.filter((car) => car.is_pinned);
    const forHome = pinned.length ? pinned : cars;

    // The home page cards are built afresh rather than reused: the first card
    // gets loading="eager", and on the home page the first one must be the first
    // PINNED car, not the first car of the fleet.
    const homeCards = forHome.map((car, i) => card(car, lang, text, data, i === 0, homeCars, "h3"));
    if (fillMarkers(homeCars, { cars: wrap(homeCards) }, "cars")) changed.push(homeCars);

    // The number of cars on the "About" page — from the catalog as well.
    // Otherwise it drifts away from the fleet one day and nobody notices.
    const about = `www/${lang}/about/index.html`;
    const counter = `          <dt class="stat__num">${cars.length}</dt>`;
    if (fillMarkers(about, { "fleet-size": counter }, "the car count")) changed.push(about);
  }
  return changed;
}

function main(): void {
  // Everything below throws an Error rather than killing the process (see
  // lib/site.ts) — caught right here, so a one-off run on a malformed file ends
  // with the usual "✖ …" rather than a raw stack.
  let cars: Car[];
  let changed: string[];
  try {
    cars = loadCars();
    if (!cars.length)
      return fail("cars/ has no car that is switched on — check is_active in the car.txt files");

    console.log(`Cars switched on (is_active): ${cars.length}`);
    const pinnedCount = cars.filter((car) => car.is_pinned).length;
    console.log(pinnedCount
      ? `On the home page: ${pinnedCount} pinned (is_pinned)`
      : "On the home page: the whole fleet — no car has is_pinned = yes");
    for (const car of cars)
      console.log(`  • ${car.brand} ${car.model} ${car.year} — from $${minPrice(car.tariffs)}`);

    changed = render(cars);
  } catch (error) {
    return fail((error as Error).message);
  }

  if (changed.length) {
    console.log(`Pages updated: ${changed.length}`);
    for (const page of changed) console.log(`  • ${page}`);
  } else {
    console.log("Nothing to update — everything already matches.");
  }
}

// Run directly (node cars.ts) — do the work. Imported from server.ts — stay quiet.
if (process.argv[1] && import.meta.filename === process.argv[1]) main();
