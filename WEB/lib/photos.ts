/*
  lib/photos.ts — the car photos: where they come from, and what the site
  serves in their place.

  The source is the car's own folder: cars/<slug>/1.jpg, 2.jpg … — exactly the
  files someone dropped there, taken in name order (2.jpg before 10.jpg), the
  first one being the cover on the card.

  The site never links to those. It serves its own copies from www/photos/:

      www/photos/toyota-rav4-2017/1.3f9c2a1b04.jpg        the photo, byte for byte
      www/photos/toyota-rav4-2017/1.3f9c2a1b04-600.jpg    the same, 600 pixels wide
                                                          … one per width it is
                                                          shown at (see below)

  The folder is written by publishPhotos() and by nothing else. Do not put files
  there by hand: whatever has no source in cars/ is cleared away.

  Why several widths. A card shows a photo about 390 points wide, and the source
  is 1500 pixels: on an ordinary screen the browser would download and decode
  four times more pixels than it needs, in the middle of scrolling. With a set
  of widths in srcset it takes the smallest copy that is still sharp on its own
  screen. Measured when Supabase was still making these copies: photo weight on
  the fleet page fell from 774 KB to 158 KB on a 1440 retina display, and the
  decoding work by 72%. The copies here are made to the same standard.

  Why the hash in the name. It is taken from the photo's bytes, so a replaced
  photo is a new name. Two things follow. The browser may keep a photo for a
  year without asking again (www/_headers) — an edit can never get stuck in
  somebody's cache, because the edited photo lives at an address nobody has
  fetched yet. And a copy that exists is a copy that is up to date: there are no
  dates to compare, and a fresh clone of the repository is not mistaken for a
  pile of changed files.

  Who makes the copies: sips, the image tool built into every Mac. Node cannot
  shrink a picture on its own, and this project takes no dependencies — so the
  copies are made on the Mac and committed along with the pages. Cloudflare
  builds on Linux, where there is no sips: it finds the copies in the repository
  and uses them as they are. A copy missing there is not an error, that photo
  simply goes out at full size, and the build log says how many are missing.

  Metadata. A JPEG carries more than its picture. The ones exported from Canva
  name the Canva account and document they came from and the author, in EXIF and
  again in XMP; a photo straight off a phone adds the camera, the time and often
  the GPS position of where it was taken. None of that is needed to show the
  picture, and all of it would go out to every visitor and to GitHub with the
  repository. So publishPhotos() takes it out — of the photos in cars/ as well,
  in place, since those are committed too — and out of every copy sips makes.
  Nothing is re-encoded: the bytes of the picture itself are kept as they were,
  so not a single pixel changes (stripMetadata() below says exactly what stays).
*/

import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, mkdirSync, copyFileSync,
         renameSync, rmSync, rmdirSync } from "node:fs";
import { join, extname, basename } from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { availableParallelism } from "node:os";
import { ROOT, escapeAttr, noteOnce } from "./site.ts";

const SOURCE_DIR = join(ROOT, "cars");
const SITE_DIR = join(ROOT, "www", "photos");
const WEB_DIR = "/photos";

/* ── The widths the pages ask for ──────────────────────────────────────────
   They live here, next to the code that makes the copies, so that the list of
   copies made and the list of copies asked for cannot drift apart.

   The card on the fleet page and on the home page. The widths and sizes are
   set FROM MEASUREMENTS of the real card, not by eye: erring low gives mush,
   erring high only costs traffic, so everything carries a small margin upwards.

   The fleet grid lays itself out (auto-fill from 330px), and the card width
   changes in jumps:
     window up to ~750 — one column,   the photo takes 86–93% of the window width
     window 800–1100   — two columns,  43–45%
     window from 1200  — three columns, and then it hits the width of the content
                         column: 361–381px and it stops growing.
   Hence "400px" as the third case — not a fraction of the window but an exact
   number.

   The fractions are trimmed close rather than padded, and the 1000 step exists
   precisely for that: the browser takes the smallest copy that is NOT SMALLER
   than it needs, and an inflated fraction bumps it up a step. At double pixel
   density and a window around 900 points, the old "47vw" asked for 846 points
   and dragged it onto the 1200 copy instead of 800 — twice the pixels to decode
   where a smaller copy was enough. */
export const CARD_WIDTHS = [400, 600, 800, 1000, 1200];
export const CARD_SIZES = "(min-width: 1200px) 400px, (min-width: 1000px) 46vw, " +
                          "(min-width: 800px) 44vw, 95vw";

/* The gallery on a car's page. Measured: the large photo takes 93% of the
   window width on a phone, 50–55% from 1000px, and from 1200px it hits
   687–725px and stops growing. A thumbnail is always around a hundred points. */
export const MAIN_WIDTHS = [600, 900, 1200, 1500];
export const MAIN_SIZES = "(min-width: 1200px) 760px, (min-width: 1000px) 56vw, 95vw";
export const THUMB_WIDTHS = [200, 300];
export const THUMB_SIZES = "110px";

/* Which copies get made. Every photo is in its car's gallery, the large frame
   and the thumbnails; only the cover — the first photo — also goes on a card.
   So the others are not given the card's in-between widths: those would be
   files no page ever names, a quarter of the folder's weight.

   A copy is made only below the photo's own width. The 1500 entry is there for
   a source wider than that; a 1500-pixel source serves as its own 1500w
   candidate. Nothing is ever enlarged. */
const ascending = (list: number[]) => [...new Set(list)].sort((a, b) => a - b);
const GALLERY_WIDTHS = ascending([...MAIN_WIDTHS, ...THUMB_WIDTHS]);
const COVER_WIDTHS = ascending([...GALLERY_WIDTHS, ...CARD_WIDTHS]);

// sips counts quality on its own scale, not on libvips's. 55 here was chosen by
// measurement on 30.11.2026, against the copies Supabase made at its 80, on two
// photos at 600 and at 1200 pixels: mean compression error 1.53 and 1.17 out
// of 255 against Supabase's 1.59 and 1.23, files 10–18% larger. At 50 the size
// matched but the error was the larger of the two. Side by side the copies
// cannot be told apart.
const QUALITY = 55;

// Folded into every hash, so changing how copies are made — the quality, or
// what is stripped from them — renames every copy and they are all made again,
// rather than old copies passing for new ones.
const RECIPE = `sips q${QUALITY}, no metadata`;

// A name publishPhotos() gave a file: "<stem>.<hash>.jpg" or
// "<stem>.<hash>-<width>.jpg", and ".part" while sips is still writing it.
const GENERATED = /^[a-z0-9-]+\.[0-9a-f]{10}(?:-\d+)?\.jpg(?:\.part)?$/;

// The same rule as the car's address, since the photo folder is named after it.
const SLUG_OK = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** One photo in a car's folder. size and modified are there so the hash below is
    computed once rather than on every pass of the watcher in server.ts. */
export type Photo = { slug: string; file: string; path: string; size: number; modified: number };

/** What a photo became on the site: the full-size address, its real width, and
    whichever smaller copies are in place. */
export type Published = { url: string; width: number; copies: Map<number, string> };

/** The .jpg files of one car, in name order. Other pictures — .png, .heic —
    are not published: they are reported, so a dropped-in phone photo does not
    vanish without a word. */
export function sourcePhotos(slug: string): Photo[] {
  const dir = join(SOURCE_DIR, slug);
  const photos: Photo[] = [];
  for (const file of readdirSync(dir).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) {
    const ext = extname(file).toLowerCase();
    if (ext === ".jpg" || ext === ".jpeg") {
      const path = join(dir, file);
      const info = statSync(path);
      if (info.isFile()) photos.push({ slug, file, path, size: info.size, modified: info.mtimeMs });
    } else if ([".png", ".heic", ".heif", ".webp", ".gif", ".tif", ".tiff"].includes(ext)) {
      noteOnce(`  ⚠ cars/${slug}/${file}: only .jpg photos go on the site — save it as .jpg`);
    }
  }
  return photos;
}

/* ── Reading a JPEG ─────────────────────────────────────────────────────────
   A JPEG is a row of segments, each "FF <marker> <two-byte length> <data>",
   up to the start of the image data (FF DA). Everything the code below needs —
   the size, the orientation, which segments are metadata — sits in that row,
   so it is read from the bytes rather than asked of sips: Cloudflare's build
   has no sips and still has to know how wide a photo is. */

const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

type Segment = { marker: number; start: number; end: number };

/** The segments before the image data, or null for something that does not
    read as a JPEG. The last one is the start of the image data (FF DA). */
function segments(bytes: Buffer): Segment[] | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const found: Segment[] = [];
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at += 1; continue; }                                  // padding
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) { at += 2; continue; } // no length
    if (marker === 0xd9) return null;                                            // ended with no image
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    if (end > bytes.length) return null;
    found.push({ marker, start: at, end });
    if (marker === 0xda) return found;
    at = end;
  }
  return null;
}

/** The EXIF orientation, 1 to 8 — 1 is upright, and also the answer when the
    segment does not say. */
function exifOrientation(bytes: Buffer, segment: Segment): number {
  const tiff = segment.start + 10;                 // after FF E1, the length and "Exif\0\0"
  if (tiff + 8 > segment.end) return 1;
  const little = bytes.toString("latin1", tiff, tiff + 2) === "II";
  const u16 = (at: number) => (little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at));
  const u32 = (at: number) => (little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
  const directory = tiff + u32(tiff + 4);
  if (directory + 2 > segment.end) return 1;
  for (let k = 0; k < u16(directory); k++) {
    const entry = directory + 2 + k * 12;
    if (entry + 12 > segment.end) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

const isExif = (bytes: Buffer, s: Segment) =>
  s.marker === 0xe1 && bytes.toString("latin1", s.start + 4, s.start + 10) === "Exif\0\0";

/** How wide the photo is as a person sees it, and whether it is stored on its
    side. A phone often stores a photo turned, with a note in EXIF to turn it
    back (orientations 5 to 8); the width on screen is then the height written
    in the frame header. */
function jpegGeometry(bytes: Buffer): { width: number; turned: boolean } | null {
  const found = segments(bytes);
  if (!found) return null;
  // SOF0–SOF15 carry the frame size; C4, C8 and CC share the range but are
  // something else.
  const frame = found.find((s) => s.marker >= 0xc0 && s.marker <= 0xcf &&
                                  s.marker !== 0xc4 && s.marker !== 0xc8 && s.marker !== 0xcc);
  if (!frame) return null;
  const exif = found.find((s) => isExif(bytes, s));
  const turned = exif ? exifOrientation(bytes, exif) >= 5 : false;
  return { width: bytes.readUInt16BE(frame.start + (turned ? 5 : 7)), turned };
}

/** An EXIF segment that says the orientation and nothing else. */
function orientationOnly(orientation: number): Buffer {
  const segment = Buffer.alloc(4 + 32);
  segment.writeUInt16BE(0xffe1, 0);
  segment.writeUInt16BE(2 + 32, 2);
  segment.write("Exif\0\0", 4, "latin1");
  segment.write("MM", 10, "latin1");           // the TIFF header: big-endian,
  segment.writeUInt16BE(42, 12);               // the magic number,
  segment.writeUInt32BE(8, 14);                // the first directory right after it
  segment.writeUInt16BE(1, 18);                // one entry in that directory:
  segment.writeUInt16BE(0x0112, 20);           // Orientation,
  segment.writeUInt16BE(3, 22);                // a SHORT,
  segment.writeUInt32BE(1, 24);                // one of them,
  segment.writeUInt16BE(orientation, 28);      // this value; no next directory
  return segment;
}

/** The JPEG with its metadata taken out, or null when there is none to take
    out — or when the file does not read as a JPEG, which is left as it is.

    What stays, byte for byte:
      • the JFIF header (APP0);
      • a colour profile (APP2 "ICC_PROFILE"): without it a photo taken in a
        wider colour space, such as an iPhone's Display P3, would come out with
        the wrong colours;
      • the Adobe colour flag (APP14), which tells a decoder how the colours
        were stored;
      • every segment that describes the image, and the image data itself.
    What goes: EXIF and XMP (APP1), every other APPn — IPTC, Photoshop, camera
    makers' notes — comments (COM), and whatever is appended after the end of
    the image. If EXIF said the photo has to be turned, an EXIF saying exactly
    that and nothing else takes its place. */
export function stripMetadata(bytes: Buffer): Buffer | null {
  const found = segments(bytes);
  if (!found) return null;
  const scan = found[found.length - 1];
  const end = bytes.indexOf(EOI, scan.end);
  // Inside the image data a 0xFF byte is always followed by 0x00 or a restart
  // marker, so the first FF D9 after it is the end of the picture.
  if (end === -1) return null;

  let orientation = 1;
  const head: Buffer[] = [];
  const rest: Buffer[] = [];
  for (const s of found.slice(0, -1)) {
    const part = bytes.subarray(s.start, s.end);
    const keep = s.marker < 0xe0 ||
                 s.marker === 0xe0 ||
                 (s.marker === 0xe2 && bytes.toString("latin1", s.start + 4, s.start + 16) === "ICC_PROFILE\0") ||
                 s.marker === 0xee ||
                 (s.marker > 0xef && s.marker !== 0xfe);
    if (isExif(bytes, s)) orientation = exifOrientation(bytes, s);
    if (!keep) continue;
    // JFIF has to come first, straight after the start of the file.
    (s.marker === 0xe0 && !head.length && !rest.length ? head : rest).push(part);
  }

  const clean = Buffer.concat([
    SOI, ...head,
    ...(orientation === 1 ? [] : [orientationOnly(orientation)]),
    ...rest,
    bytes.subarray(scan.start, end + 2),
  ]);
  return clean.equals(bytes) ? null : clean;
}

type Inspected = { key: string; hash: string; width: number; turned: boolean };
const known = new Map<string, Inspected>();

/** The photo's hash and width, worked out once per version of the file. */
function inspect(photo: Photo): Inspected {
  const key = `${photo.size}:${photo.modified}`;
  const cached = known.get(photo.path);
  if (cached?.key === key) return cached;

  const bytes = readFileSync(photo.path);
  const geometry = jpegGeometry(bytes);
  if (!geometry) throw new Error(`cars/${photo.slug}/${photo.file} does not read as a JPEG — save it again as .jpg`);
  const entry = {
    key,
    hash: createHash("sha256").update(RECIPE).update(bytes).digest("hex").slice(0, 10),
    ...geometry,
  };
  known.set(photo.path, entry);
  return entry;
}

/** "1.jpg" → "1", "IMG 8222.JPG" → "img-8222". Only to keep the address
    readable: the hash is what makes it unique. */
function stem(file: string): string {
  return basename(file, extname(file)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
         "photo";
}

function names(photo: Photo): { full: string; copy: (width: number) => string; width: number; turned: boolean } {
  const { hash, width, turned } = inspect(photo);
  const base = `${stem(photo.file)}.${hash}`;
  return { full: `${base}.jpg`, copy: (w) => `${base}-${w}.jpg`, width, turned };
}

/** The photo as the site serves it, or null if publishPhotos() has not put it
    in place yet. Touches nothing on disk — it only looks. */
export function published(photo: Photo): Published | null {
  const { full, copy, width } = names(photo);
  const dir = join(SITE_DIR, photo.slug);
  if (!existsSync(join(dir, full))) return null;

  const copies = new Map<number, string>();
  for (const w of COVER_WIDTHS)
    if (w < width && existsSync(join(dir, copy(w)))) copies.set(w, `${WEB_DIR}/${photo.slug}/${copy(w)}`);
  return { url: `${WEB_DIR}/${photo.slug}/${full}`, width, copies };
}

/** A bare "address width, address width" list for srcset. An empty string means
    there is nothing to choose between, and the browser takes src as it is. A
    width with no copy is skipped, and the browser picks from the rest. */
export function srcsetFor(photo: Published, widths: number[]): string {
  const entries: string[] = [];
  let copies = 0;
  for (const w of widths) {
    if (w < photo.width) {
      const url = photo.copies.get(w);
      if (url) { entries.push(`${url} ${w}w`); copies++; }
    } else {
      // This step is as wide as the photo itself or wider: the full-size file
      // stands in for it, under its true width, and the steps above it would
      // only repeat it.
      entries.push(`${photo.url} ${photo.width}w`);
      break;
    }
  }
  // The full-size file alone is no choice at all — src already names it.
  return copies ? entries.join(", ") : "";
}

/** The same, as attributes ready for an <img> tag. */
export function srcsetAttrs(photo: Published, widths: number[], sizes: string): string {
  const set = srcsetFor(photo, widths);
  return set ? ` srcset="${escapeAttr(set)}" sizes="${escapeAttr(sizes)}"` : "";
}

/** The car folders that can carry photos. A folder starting with a dot or an
    underscore is not a car; one with a name unfit for an address is reported by
    the catalog (lib/catalog.ts), not here. */
function carFolders(): string[] {
  if (!existsSync(SOURCE_DIR)) throw new Error("could not find the cars/ folder");
  return readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && SLUG_OK.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

/** What the watcher in server.ts compares between passes: every photo of every
    car, switched on or not, by name, size and date. Cheap — nothing is read. */
export function photoState(): string[] {
  return carFolders().flatMap((slug) =>
    sourcePhotos(slug).map((p) => `${slug}/${p.file}:${p.size}:${p.modified}`));
}

let sipsAvailable: boolean | null = null;

function hasSips(): boolean {
  sipsAvailable ??= process.platform === "darwin" && existsSync("/usr/bin/sips");
  return sipsAvailable;
}

/** A copy `width` pixels wide as seen on screen. sips itself counts width
    before any turning — measured: a photo stored on its side and asked for
    --resampleWidth 600 came out 400 wide on screen — so for a turned photo the
    on-screen width is asked for as a height. sips keeps the note to turn, and
    stripMetadata() keeps it too while it drops everything else sips carried
    over from the source or added of its own (JFIF density, Photoshop/IPTC). */
function shrink(source: string, width: number, turned: boolean, target: string): Promise<void> {
  // Written under a temporary name and renamed once complete: a copy cut short
  // by Ctrl+C must not sit there under its real name, looking finished.
  const part = target + ".part";
  const args = ["-s", "format", "jpeg", "-s", "formatOptions", String(QUALITY),
                turned ? "--resampleHeight" : "--resampleWidth", String(width), source, "--out", part];
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/sips", args, (error) => {
      try {
        if (error) throw new Error(`sips could not make ${basename(target)}: ${error.message}`);
        const clean = stripMetadata(readFileSync(part));
        if (clean) writeFileSync(part, clean);
        renameSync(part, target);
        resolve();
      } catch (failure) {
        reject(failure);
      }
    });
  });
}

/** Versions of photos in cars/ already known to carry no metadata, so that a
    pass of the watcher does not read every photo again to find out. */
const knownClean = new Map<string, string>();

/** Take the metadata out of a photo in cars/, in place — the photos there are
    committed and pushed to GitHub with everything else. Returns the photo as it
    now is on disk. The picture itself is not touched: see stripMetadata(). */
function cleanSource(photo: Photo, report: PhotoReport): Photo {
  if (knownClean.get(photo.path) === `${photo.size}:${photo.modified}`) return photo;
  const clean = stripMetadata(readFileSync(photo.path));
  if (clean) {
    // The same care as for the copies: never a half-written photo under the
    // real name. ".part" is not .jpg, so sourcePhotos() does not pick it up.
    writeFileSync(photo.path + ".part", clean);
    renameSync(photo.path + ".part", photo.path);
    report.cleaned.push(`${photo.slug}/${photo.file}`);
    const info = statSync(photo.path);
    photo = { ...photo, size: info.size, modified: info.mtimeMs };
  }
  knownClean.set(photo.path, `${photo.size}:${photo.modified}`);
  return photo;
}

export type PhotoReport = {
  photos: number;     // source photos, all cars together
  cleaned: string[];  // photos in cars/ that had their metadata taken out
  copied: string[];   // full-size files put in place
  made: string[];     // smaller copies made
  removed: string[];  // files that no longer had a source
  missing: number;    // smaller copies this machine could not make
};

/** Bring www/photos in line with cars/: take the metadata out of the photos in
    cars/, put every photo on the site under its hashed name, make the smaller
    copies this machine can make, and clear away what no longer has a source.
    Running it twice in a row does nothing the second time. */
export async function publishPhotos(): Promise<PhotoReport> {
  const report: PhotoReport = { photos: 0, cleaned: [], copied: [], made: [], removed: [], missing: 0 };
  const expected = new Map<string, Set<string>>();
  const jobs: Array<{ source: string; width: number; turned: boolean; target: string; label: string }> = [];

  for (const slug of carFolders()) {
    const keep = new Set<string>();
    expected.set(slug, keep);
    const dir = join(SITE_DIR, slug);

    for (const [index, found] of sourcePhotos(slug).entries()) {
      report.photos++;
      // First, so that the hash — and with it the name on the site — is taken
      // from the photo as it will stay.
      const photo = cleanSource(found, report);
      const { full, copy, width, turned } = names(photo);
      keep.add(full);
      if (!existsSync(join(dir, full))) {
        mkdirSync(dir, { recursive: true });
        copyFileSync(photo.path, join(dir, full + ".part"));
        renameSync(join(dir, full + ".part"), join(dir, full));
        report.copied.push(`${slug}/${full}`);
      }
      for (const w of index === 0 ? COVER_WIDTHS : GALLERY_WIDTHS) {
        if (w >= width) break;
        keep.add(copy(w));
        if (!existsSync(join(dir, copy(w))))
          jobs.push({ source: photo.path, width: w, turned, target: join(dir, copy(w)), label: `${slug}/${copy(w)}` });
      }
    }
  }

  if (jobs.length && !hasSips()) {
    report.missing = jobs.length;
  } else {
    // A few at a time: sips is one process per copy, about a quarter of a
    // second each, and a new car brings dozens of them.
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        await shrink(job.source, job.width, job.turned, job.target);
        report.made.push(job.label);
      }
    };
    await Promise.all(Array.from({ length: Math.min(availableParallelism(), jobs.length) }, worker));
  }

  // Clearing away. A safety catch first: with not a single source photo
  // anywhere, the likelier story is a broken checkout rather than a fleet with
  // no pictures — and wiping www/photos on Cloudflare's Linux could not be
  // undone there, since it has no sips to make the copies again.
  if (!existsSync(SITE_DIR)) return report;
  if (!report.photos) {
    noteOnce("  ⚠ cars/ holds no photos at all — leaving www/photos untouched");
    return report;
  }
  for (const entry of readdirSync(SITE_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(SITE_DIR, entry.name);
    const keep = expected.get(entry.name) ?? new Set<string>();
    for (const file of readdirSync(dir)) {
      if (keep.has(file) || file.startsWith(".")) continue;
      // Only what this function names is ever deleted. Anything else was put
      // here by a person, and a person should decide about it.
      if (!GENERATED.test(file)) {
        noteOnce(`  ⚠ www/photos/${entry.name}/${file} was not made by the build — not touching it`);
        continue;
      }
      rmSync(join(dir, file));
      report.removed.push(`${entry.name}/${file}`);
    }
    // A car that is gone, or has no photos left, leaves no empty folder behind.
    if (!readdirSync(dir).some((f) => !f.startsWith("."))) {
      rmSync(join(dir, ".DS_Store"), { force: true });
      rmdirSync(dir);
    }
  }
  return report;
}
