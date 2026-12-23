/** CONVERT's units, by their size in the base unit of their kind. Unit names
 * are case-sensitive, as in Excel: "m" is a metre and "Mm" a megametre. */

import { atFifteenDigits } from "../numbers";
import { ERR, type SheetError } from "../values";

type Kind = "mass" | "length" | "time" | "pressure" | "force" | "energy" | "power" | "magnetism" | "temperature" | "volume" | "area" | "information" | "speed";
/** `prefix` is the power a metric prefix is raised to: km is 1000 m, km2 is 1000² m2. No prefix is allowed without it. */
type Unit = { kind: Kind; size: number; prefix?: number };

const INCH = 0.0254;
const FOOT = 12 * INCH;
const MILE = 5280 * FOOT;
const NAUTICAL_MILE = 1852;
const LIGHT_YEAR = 9460730472580800;
const POINT = INCH / 72;
const SURVEY_MILE = (5280 * 1200) / 3937;
const POUND = 453.59237;
const GALLON = 231 * INCH ** 3;
const UK_GALLON = 0.00454609;
const POUND_FORCE = 4.4482216152605;

/** The units of one kind: "name other-name": size. */
function units(kind: Kind, sizes: Record<string, number>, prefix?: number): [string, Unit][] {
  return Object.entries(sizes).flatMap(([names, size]) => names.split(" ").map((name): [string, Unit] => [name, { kind, size, prefix }]));
}

const UNITS = new Map<string, Unit>([
  ...units("mass", { g: 1, u: 1.660538782e-24 }, 1),
  ...units("mass", { sg: (1000 * POUND_FORCE) / FOOT, lbm: POUND, ozm: POUND / 16, grain: POUND / 7000, "cwt shweight": 100 * POUND, "uk_cwt lcwt hweight": 112 * POUND, stone: 14 * POUND, ton: 2000 * POUND, "uk_ton LTON brton": 2240 * POUND }),
  ...units("length", { m: 1, ang: 1e-10, ly: LIGHT_YEAR, "parsec pc": 30856775812815532 }, 1),
  ...units("length", { mi: MILE, Nmi: NAUTICAL_MILE, in: INCH, ft: FOOT, yd: 3 * FOOT, ell: 45 * INCH, "Picapt Pica": POINT, pica: 12 * POINT, survey_mi: SURVEY_MILE }),
  ...units("time", { "sec s": 1 }, 1),
  ...units("time", { yr: 31557600, "day d": 86400, hr: 3600, "mn min": 60 }),
  ...units("pressure", { "Pa p": 1, "atm at": 101325, mmHg: 133.322 }, 1),
  ...units("pressure", { psi: POUND_FORCE / INCH ** 2, Torr: 101325 / 760 }),
  ...units("force", { N: 1, "dyn dy": 1e-5, pond: 0.00980665 }, 1),
  ...units("force", { lbf: POUND_FORCE }),
  ...units("energy", { J: 1, e: 1e-7, c: 4.184, cal: 4.1868, "eV ev": 1.602176487e-19, "Wh wh": 3600 }, 1),
  ...units("energy", { "HPh hh": 550 * FOOT * POUND_FORCE * 3600, flb: FOOT * POUND_FORCE, "BTU btu": 1055.05585262 }),
  ...units("power", { "W w": 1 }, 1),
  ...units("power", { "HP h": 550 * FOOT * POUND_FORCE, PS: 735.49875 }),
  ...units("magnetism", { T: 1, ga: 1e-4 }, 1),
  ...units("temperature", { "K kel": 1 }, 1),
  ...units("temperature", { "C cel": 1, "F fah": 5 / 9, Rank: 5 / 9, Reau: 1.25 }),
  ...units("volume", { "l L lt": 0.001 }, 1),
  ...units("volume", { "m3 m^3": 1, "ang3 ang^3": 1e-30 }, 3),
  ...units("volume", { tsp: GALLON / 768, tspm: 5e-6, tbs: GALLON / 256, oz: GALLON / 128, cup: GALLON / 16, "pt us_pt": GALLON / 8, qt: GALLON / 4, gal: GALLON, uk_pt: UK_GALLON / 8, uk_qt: UK_GALLON / 4, uk_gal: UK_GALLON, barrel: 42 * GALLON, bushel: 2150.42 * INCH ** 3, "in3 in^3": INCH ** 3, "ft3 ft^3": FOOT ** 3, "yd3 yd^3": 27 * FOOT ** 3, "mi3 mi^3": MILE ** 3, "Nmi3 Nmi^3": NAUTICAL_MILE ** 3, "ly3 ly^3": LIGHT_YEAR ** 3, "Picapt3 Picapt^3 Pica3 Pica^3": POINT ** 3, "GRT regton": 100 * FOOT ** 3, MTON: 40 * FOOT ** 3 }),
  ...units("area", { "m2 m^2": 1, "ang2 ang^2": 1e-20 }, 2),
  ...units("area", { ar: 100 }, 1),
  ...units("area", { ha: 10000, uk_acre: 43560 * FOOT ** 2, us_acre: SURVEY_MILE ** 2 / 640, Morgen: 2500, "in2 in^2": INCH ** 2, "ft2 ft^2": FOOT ** 2, "yd2 yd^2": 9 * FOOT ** 2, "mi2 mi^2": MILE ** 2, "Nmi2 Nmi^2": NAUTICAL_MILE ** 2, "ly2 ly^2": LIGHT_YEAR ** 2, "Picapt2 Picapt^2 Pica2 Pica^2": POINT ** 2 }),
  ...units("information", { bit: 1, byte: 8 }, 1),
  ...units("speed", { "m/s m/sec": 1, "m/h m/hr": 1 / 3600 }, 1),
  ...units("speed", { mph: MILE / 3600, kn: NAUTICAL_MILE / 3600, admkn: 6080 * FOOT / 3600 }),
]);

const METRIC: Record<string, number> = { Y: 24, Z: 21, E: 18, P: 15, T: 12, G: 9, M: 6, k: 3, h: 2, da: 1, e: 1, d: -1, c: -2, m: -3, u: -6, n: -9, p: -12, f: -15, a: -18, z: -21, y: -24 };
const BINARY: Record<string, number> = { ki: 10, Mi: 20, Gi: 30, Ti: 40, Pi: 50, Ei: 60, Zi: 70, Yi: 80 };

/** A unit by its name, which may start with a prefix ("km", "Mbyte", "kibyte"). A plain name wins over a prefixed one. */
function findUnit(name: string): Unit | null {
  const plain = UNITS.get(name);
  if (plain) return plain;
  for (const length of [2, 1]) {
    const lead = name.slice(0, length);
    const unit = UNITS.get(name.slice(length));
    if (!unit?.prefix) continue;
    if (unit.kind === "information" && lead in BINARY) return { ...unit, size: unit.size * 2 ** BINARY[lead] };
    if (lead in METRIC) return { ...unit, size: unit.size * Number(`1e${METRIC[lead] * unit.prefix}`) };
  }
  return null;
}

/** Where a temperature scale has its zero, in kelvins. */
const ZERO_POINTS: Record<string, number> = { C: 273.15, cel: 273.15, Reau: 273.15, F: 459.67 * (5 / 9), fah: 459.67 * (5 / 9) };

export function convert(value: number, from: string, to: string): number | SheetError {
  const source = findUnit(from);
  const target = findUnit(to);
  if (!source || !target || source.kind !== target.kind) return ERR.na;
  if (from === to) return value;
  if (source.kind !== "temperature") return atFifteenDigits((value * source.size) / target.size);
  const kelvins = value * source.size + (ZERO_POINTS[from] ?? 0);
  // Going through kelvins leaves noise in the last digits: 68 °F is 20 °C, not 20.0000000000001.
  return Number(((kelvins - (ZERO_POINTS[to] ?? 0)) / target.size).toFixed(10));
}
