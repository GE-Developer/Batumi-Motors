/*
  lib/catalog.ts — the cars and the deals, read from the files that hold them.

      cars/<slug>/car.txt               everything about a car but its words and pictures
      cars/<slug>/ru.txt en.txt ka.txt  its description; a blank line starts a new paragraph
      cars/<slug>/*.jpg                 its photos, in name order (lib/photos.ts)
      deals/<slug>.txt                  one deal: the circle, a title and a text per language

  Until 30.11.2026 all of this lived in Supabase, and every build went over the
  network for it. Now it is part of the repository. What is committed is what
  the site shows — a push can no longer carry along a price somebody changed in
  a dashboard and meant to publish later — a build needs no network at all, and
  every price the site ever had is in git's history.

  The loaders hand over what the database used to: only what is switched on
  (is_active), in sort_order, in the same shape. Everything downstream builds the
  pages exactly as it did.

  A file that cannot be understood stops the run, naming the file, the line and
  what was expected there. That is deliberate. Skipping a car over a typo would
  take it off the site — car-pages.ts deletes the pages of a car that has gone —
  for a slip of the finger. A failed build on Cloudflare leaves the live site as
  it was, and the watcher in server.ts says what is wrong once and waits for the
  fix. A car that is switched off is the exception: it is not read past its
  is_active line, so a half-written draft blocks nothing.
*/

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, LANGS, readText, noteOnce, type Lang, type Values } from "./site.ts";
import { sourcePhotos, type Photo } from "./photos.ts";
import type { Tariffs } from "./tariffs.ts";

const CARS_DIR = join(ROOT, "cars");
const DEALS_DIR = join(ROOT, "deals");

// The folder's name is the car's address, /ru/cars/<slug>/: lowercase Latin
// letters and digits, a hyphen between words. A space would break the link, a
// slash would nest folders, anything non-Latin would make a dirty address.
const SLUG_OK = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export type Car = {
  slug: string;
  is_active: boolean;
  is_pinned: boolean;        // shown on the home page as well
  sort_order: number | null; // smaller first; empty goes to the end
  brand: string;
  model: string;
  year: number;
  class: string | null;
  body: string | null;
  transmission: string | null;
  fuel: string | null;
  fuel_grade: string | null;
  tank_l: number | null;
  drive: string | null;
  steering: string | null;
  seats: number | null;
  doors: number | null;
  engine_l: number | null;
  power_hp: number | null;
  torque_nm: number | null;
  acceleration_s: number | null;
  consumption_l: number | null;
  trunk_l: number | null;
  clearance_mm: number | null;
  weight_kg: number | null;
  features: string[];
  tariffs: Tariffs;
  deposit_usd: number | null;
  insurance: string | null;
  min_driver_age: number | null;
  min_experience_y: number | null;
  mileage_limit_km: number | null;
  mileage_free_from_days: number | null;
  delivery_city_usd: number | null;
  delivery_airport_usd: number | null;
  cross_border: boolean | null;
  photos: Photo[];
  content: Partial<Record<Lang, { description?: string }>>;
};

export type Deal = {
  slug: string;
  sort_order: number | null;
  badge: string | null;
  content: Partial<Record<Lang, { title?: string; text?: string; badge?: string }>>;
};

type Field = { value: string; line: number };

/** "key = value" lines, each remembered with its line number, so that a
    complaint can point at the very line. A key written twice is a mistake rather
    than an override: one of the two values is the one somebody meant, and
    silently taking the last could be the wrong guess. */
function readFields(path: string, name: string): Map<string, Field> {
  const fields = new Map<string, Field>();
  readFileSync(path, "utf8").replace(/^﻿/, "").split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const at = line.indexOf("=");
    if (at === -1) throw new Error(`${name}, line ${index + 1}: no "=" sign — "${line}"`);
    const key = line.slice(0, at).trim();
    const earlier = fields.get(key);
    if (earlier)
      throw new Error(`${name}, line ${index + 1}: ${key} is written twice — the first time on line ${earlier.line}`);
    fields.set(key, { value: line.slice(at + 1).trim(), line: index + 1 });
  });
  return fields;
}

/** Turns one file's values into the types the pages need, and keeps count of
    which keys were asked for: whatever is left at the end is a key nobody reads —
    almost always a misspelt one, which would otherwise vanish without a word. */
class Reader {
  private asked = new Set<string>();
  // Plain fields rather than "constructor(private name: …)": Node runs this
  // file by stripping the types away, and that shorthand is more than types.
  private name: string;
  private fields: Map<string, Field>;
  private dictionary: Values;

  constructor(name: string, fields: Map<string, Field>, dictionary: Values = {}) {
    this.name = name;
    this.fields = fields;
    this.dictionary = dictionary;
  }

  /** The field, or null when it is missing or empty — the same thing here:
      "not stated". */
  private take(key: string): Field | null {
    this.asked.add(key);
    const field = this.fields.get(key);
    return field && field.value !== "" ? field : null;
  }

  private wrong(key: string, field: Field, expected: string): Error {
    return new Error(`${this.name}, line ${field.line}: ${key} = ${field.value} — ${expected}`);
  }

  required<T>(key: string, value: T | null): T {
    if (value === null) throw new Error(`${this.name}: ${key} is empty — a car needs at least a brand, a model and a year`);
    return value;
  }

  text(key: string): string | null {
    return this.take(key)?.value ?? null;
  }

  /** A whole number. Signed only where a minus makes sense, in sort_order. */
  whole(key: string, signed = false): number | null {
    const field = this.take(key);
    if (!field) return null;
    if (!(signed ? /^-?\d+$/ : /^\d+$/).test(field.value))
      throw this.wrong(key, field, "expected a whole number");
    return Number(field.value);
  }

  /** A number that may have a fraction: 2.5 litres, 10.4 seconds. A comma is
      refused rather than guessed at — in "1,575" it could just as well separate
      thousands. */
  amount(key: string): number | null {
    const field = this.take(key);
    if (!field) return null;
    if (!/^\d+(\.\d+)?$/.test(field.value))
      throw this.wrong(key, field, "expected a number, with a point for a fraction: 2.5, not 2,5");
    return Number(field.value);
  }

  yesNo(key: string): boolean | null {
    const field = this.take(key);
    if (!field) return null;
    if (/^(yes|true)$/i.test(field.value)) return true;
    if (/^(no|false)$/i.test(field.value)) return false;
    throw this.wrong(key, field, "expected yes or no");
  }

  /** The codes text/*.txt has words for under this prefix: "class" → economy,
      comfort, … from the class-economy, class-comfort entries. */
  private known(prefix: string): string[] {
    return Object.keys(this.dictionary)
      .filter((k) => k.startsWith(prefix + "-"))
      .map((k) => k.slice(prefix.length + 1));
  }

  private check(key: string, field: Field, prefix: string, value: string): string {
    const known = this.known(prefix);
    if (!known.includes(value))
      throw this.wrong(key, field, `"${value}" is not a code text/*.txt has words for. ` +
                                   `Known ones: ${known.join(", ")} (the ${prefix}-* entries). ` +
                                   `A new one goes into all three text/*.txt files first`);
    return value;
  }

  /** One code, checked against the dictionary here, where the line number is
      still known. Left to the page builders, a typo in "crossover" would surface
      as a dictionary without a key — true, and no help at all. */
  code(key: string, prefix: string): string | null {
    const field = this.take(key);
    return field ? this.check(key, field, prefix, field.value) : null;
  }

  /** Codes separated by commas, in the order written. */
  codes(key: string, prefix: string): string[] {
    const field = this.take(key);
    if (!field) return [];
    const list = field.value.split(",").map((part) => part.trim()).filter(Boolean);
    return [...new Set(list.map((value) => this.check(key, field, prefix, value)))];
  }

  /** The price ladder, "1: 55, 3: 50, 8: 45" — from which day, the price per
      day — into the { "1": 55, "3": 50, "8": 45 } that lib/tariffs.ts reads. */
  ladder(key: string): Tariffs {
    const field = this.take(key);
    if (!field) return {};
    const ladder: Tariffs = {};
    for (const step of field.value.split(",").map((part) => part.trim()).filter(Boolean)) {
      const match = step.match(/^(\d+)\s*:\s*(\d+(?:\.\d+)?)$/);
      if (!match || Number(match[1]) < 1)
        throw this.wrong(key, field, `"${step}" is not a step. Steps look like "1: 55, 3: 50, 8: 45" — ` +
                                     "the day the price starts from, a colon, the price per day");
      if (match[1] in ladder) throw this.wrong(key, field, `day ${match[1]} is given two prices`);
      ladder[match[1]] = Number(match[2]);
    }
    return ladder;
  }

  /** Every key in the file has to have been asked for by now. */
  finish(): void {
    for (const [key, field] of this.fields)
      if (!this.asked.has(key))
        throw new Error(`${this.name}, line ${field.line}: there is no field called "${key}" — a typo? ` +
                        "README.md lists the fields");
  }
}

/** A text file as it is, minus what an editor may add around it. */
function readProse(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8").replace(/^﻿/, "").replace(/\r\n?/g, "\n").trim();
  return text || undefined;
}

/** One car, or null if it is switched off. */
function readCar(slug: string, dictionary: Values): Car | null {
  const dir = join(CARS_DIR, slug);
  const name = `cars/${slug}/car.txt`;
  const read = new Reader(name, readFields(join(dir, "car.txt"), name), dictionary);

  // Switched off — the rest of the file is not looked at. See the note at the top.
  const is_active = read.yesNo("is_active") ?? true;
  if (!is_active) return null;

  const content: Car["content"] = {};
  for (const lang of LANGS) {
    const description = readProse(join(dir, `${lang}.txt`));
    if (description) content[lang] = { description };
  }

  const car: Car = {
    slug,
    is_active,
    is_pinned: read.yesNo("is_pinned") ?? false,
    sort_order: read.whole("sort_order", true),
    brand: read.required("brand", read.text("brand")),
    model: read.required("model", read.text("model")),
    year: read.required("year", read.whole("year")),
    class: read.code("class", "class"),
    body: read.code("body", "body"),
    transmission: read.code("transmission", "trans"),
    fuel: read.code("fuel", "fuel"),
    fuel_grade: read.code("fuel_grade", "grade"),
    tank_l: read.amount("tank_l"),
    drive: read.code("drive", "drive"),
    steering: read.code("steering", "steering"),
    seats: read.whole("seats"),
    doors: read.whole("doors"),
    engine_l: read.amount("engine_l"),
    power_hp: read.amount("power_hp"),
    torque_nm: read.amount("torque_nm"),
    acceleration_s: read.amount("acceleration_s"),
    consumption_l: read.amount("consumption_l"),
    trunk_l: read.amount("trunk_l"),
    clearance_mm: read.amount("clearance_mm"),
    weight_kg: read.amount("weight_kg"),
    features: read.codes("features", "feature"),
    tariffs: read.ladder("tariffs"),
    deposit_usd: read.amount("deposit_usd"),
    insurance: read.code("insurance", "insurance"),
    min_driver_age: read.whole("min_driver_age"),
    min_experience_y: read.whole("min_experience_y"),
    mileage_limit_km: read.whole("mileage_limit_km"),
    mileage_free_from_days: read.whole("mileage_free_from_days"),
    delivery_city_usd: read.amount("delivery_city_usd"),
    delivery_airport_usd: read.amount("delivery_airport_usd"),
    cross_border: read.yesNo("cross_border"),
    photos: sourcePhotos(slug),
    content,
  };
  read.finish();
  return car;
}

/** sort_order first, empty ones last, and the name as a tie-break, so that the
    order never depends on how the disk happened to list the folders. */
function byOrder(a: { sort_order: number | null; slug: string }, b: { sort_order: number | null; slug: string }): number {
  return ((a.sort_order ?? Infinity) - (b.sort_order ?? Infinity)) || a.slug.localeCompare(b.slug);
}

/** The cars that are switched on, in sort_order. */
export function loadCars(): Car[] {
  if (!existsSync(CARS_DIR)) throw new Error("could not find the cars/ folder");
  // The codes are checked against the Russian dictionary: update.ts already
  // makes sure all three hold the same keys.
  const dictionary = readText("ru");

  const cars: Car[] = [];
  for (const entry of readdirSync(CARS_DIR, { withFileTypes: true })) {
    // A dot or an underscore in front: not a car, a place to keep things.
    if (!entry.isDirectory() || /^[._]/.test(entry.name)) continue;
    if (!SLUG_OK.test(entry.name)) {
      noteOnce(`  ⚠ cars/${entry.name}/: the folder's name is the car's address, so only lowercase ` +
               "Latin letters, digits and hyphens — this car stays off the site until it is renamed");
      continue;
    }
    if (!existsSync(join(CARS_DIR, entry.name, "car.txt"))) {
      noteOnce(`  ⚠ cars/${entry.name}/ has no car.txt — not a car yet, skipped`);
      continue;
    }
    const car = readCar(entry.name, dictionary);
    if (car) cars.push(car);
  }
  return cars.sort(byOrder);
}

/** The deals that are switched on, in sort_order. */
export function loadDeals(): Deal[] {
  if (!existsSync(DEALS_DIR)) throw new Error("could not find the deals/ folder");

  const deals: Deal[] = [];
  for (const file of readdirSync(DEALS_DIR).filter((f) => f.endsWith(".txt"))) {
    const name = `deals/${file}`;
    const read = new Reader(name, readFields(join(DEALS_DIR, file), name));
    if (!(read.yesNo("is_active") ?? true)) continue;

    const deal: Deal = {
      slug: file.slice(0, -".txt".length),
      sort_order: read.whole("sort_order", true),
      badge: read.text("badge"),
      content: {},
    };
    for (const lang of LANGS) {
      const entry: { title?: string; text?: string; badge?: string } = {};
      for (const part of ["title", "text", "badge"] as const) {
        const value = read.text(`${lang}.${part}`);
        if (value !== null) entry[part] = value;
      }
      deal.content[lang] = entry;
    }
    read.finish();
    deals.push(deal);
  }
  return deals.sort(byOrder);
}
