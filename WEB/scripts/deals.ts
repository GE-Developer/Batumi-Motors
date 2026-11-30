/*
  deals.ts — takes the deals from deals/ and lays them out across the "Deals"
  pages, in all three languages.

  What it fills
      <!--@event-deals-->   the list of event deals, on the Deals page and on the
                            home page

  Where it takes things from
      deals/<slug>.txt      the deals themselves, one file each
                            (read by lib/catalog.ts)

  Event deals are discounts not tied to a car: birthdays, holidays, the season.
  Discounts on specific cars will be a separate list with a second marker on
  the same page.

  The text in the circle is the badge line: whatever you write is what shows
  up — "−15%", "20$", "24/7". Leave it empty and there is no circle.

  The rule "discounts do not stack, tell the manager" is written straight into
  the page: it is the same for every deal, and it has no business in the deal
  files.

  Only deals with is_active = yes are shown.

  Run:   node deals.ts
*/

import { LANGS, fail, fillMarkers, escape } from "../lib/site.ts";
import { loadDeals, type Deal } from "../lib/catalog.ts";

/** Every sentence on its own line — the same as on the other pages.

    The boundary is a period followed by whitespace. A period inside a number
    ($0.20, 10.5) has no space after it, so numbers do not get torn apart.
    We escape after splitting: <br> has to stay a tag, not become text. */
function sentencesToLines(text: string, indent: string): string {
  return text.trim().split(/(?<=\.)\s+/).map(escape).join(`<br>\n${indent}`);
}

export function render(deals: Deal[]): string[] {
  const changed: string[] = [];

  for (const lang of LANGS) {
    const page = `www/${lang}/deals/index.html`;

    const items = deals.map((deal) => {
      const entry = deal.content[lang];
      if (!entry?.title || !entry?.text)
        // throw, not fail(): render() is poked by the watcher in server.ts —
        // process.exit() here would mean one unfilled deal takes down the whole
        // server.
        throw new Error(`deals/${deal.slug}.txt: no ${lang}.title or ${lang}.text. ` +
             "Fill in all three languages, otherwise the page comes out full of holes");

      // The text in the circle is usually the same in every language: "−10%",
      // "$20" — there is nothing to translate. But when words end up in it
      // ("$90 per day"), it goes next to the title, one per language
      // (ru.badge, en.badge, ka.badge). Whatever the language has wins;
      // otherwise the shared badge is used.
      const badge = (entry.badge ?? deal.badge ?? "").trim();

      // The circle is optional: empty simply means no such line in the markup,
      // and the deal keeps its title and description.
      const badgeHtml = badge ? `\n          <p class="deal__badge">${escape(badge)}</p>` : "";

      return `        <li class="deal frame">${badgeHtml}
          <h2>${escape(entry.title)}</h2>
          <p class="muted">${sentencesToLines(entry.text, " ".repeat(10))}</p>
        </li>`;
    });

    if (fillMarkers(page, { "event-deals": items.join("\n") }, "deals")) changed.push(page);

    // Deals also show on the home page — the marker there is the same one.
    const home = `www/${lang}/index.html`;
    if (fillMarkers(home, { "event-deals": items.join("\n") }, "deals")) changed.push(home);
  }
  return changed;
}

function main(): void {
  // loadDeals() and render() throw an Error rather than killing the process —
  // caught right here: a one-off run ends with the usual "✖ …", and the watcher
  // in server.ts gets the same exception through its own try/catch.
  let changed: string[];
  try {
    const deals = loadDeals();
    if (!deals.length) {
      console.log("No deal is switched on (is_active) — the page will be empty.");
    } else {
      console.log(`Deals switched on (is_active): ${deals.length}`);
      for (const deal of deals)
        console.log(`  • ${(deal.badge ?? "—").padStart(6)}  ${deal.content.ru?.title ?? deal.slug}`);
    }
    changed = render(deals);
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

// Run directly — do the work. Imported from server.ts — stay quiet.
if (process.argv[1] && import.meta.filename === process.argv[1]) main();
