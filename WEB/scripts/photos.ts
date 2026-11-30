/*
  photos.ts — puts the car photos where the site serves them from.

  Run:      node scripts/photos.ts
  Usually:  it is the first step of `npm run build`, and the watcher in
            server.ts does the same whenever a photo in cars/ changes.

  Every .jpg in cars/<slug>/ has its metadata taken out (in place, without
  touching the picture), is copied to www/photos/<slug>/ under a name that
  carries a hash of its content, and gets smaller copies next to it for srcset.
  Whatever in www/photos no longer has a source is cleared away. The why of
  every part of that is in lib/photos.ts.

  It goes first because the page builders after it — cars.ts and car-pages.ts —
  only look at what is on disk: a photo that is not in www/photos yet does not
  go into a page.

  The smaller copies are made by sips, which only a Mac has. On Cloudflare's
  Linux the copies are found in the repository; if some are missing there, the
  build still goes through, and those photos go out at full size until the next
  build on the Mac.
*/

import { fail } from "../lib/site.ts";
import { publishPhotos, type PhotoReport } from "../lib/photos.ts";

let report: PhotoReport;
try {
  report = await publishPhotos();
} catch (error) {
  fail((error as Error).message);
}

const list = (what: string, items: string[]) => {
  if (!items.length) return;
  console.log(`${what}: ${items.length}`);
  for (const item of items.slice(0, 10)) console.log(`  • ${item}`);
  if (items.length > 10) console.log(`  … and ${items.length - 10} more`);
};

console.log(`Photos in cars/: ${report.photos}`);
list("Metadata taken out (author, Canva, camera, location)", report.cleaned);
list("Put on the site", report.copied);
list("Smaller copies made", report.made);
list("Removed, no longer in cars/", report.removed);
if (report.missing)
  console.log(`⚠ ${report.missing} smaller copies are missing, and this machine has no sips to make them. ` +
              "Those photos go out at full size; a build on the Mac makes the copies.");
if (!report.cleaned.length && !report.copied.length && !report.made.length && !report.removed.length &&
    !report.missing)
  console.log("Nothing to update — everything already matches.");
