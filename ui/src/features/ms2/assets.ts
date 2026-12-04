import driversJson from "../../data/drivers.json" with { type: "json" };
import portraitsJson from "../../data/portraits.json" with { type: "json" };
import teamLogosJson from "../../data/team-logos.json" with { type: "json" };
import historicalTeamLogosJson from "./historical-team-logos.json" with { type: "json" };
import type { Credit } from "../../lib/data.ts";
import { logoFor, TEAM_CODES, teamCode, type TeamLogo, type TeamLogoFile } from "../../lib/teamMark.ts";

interface DriversCatalog {
  drivers: { id: number; ref: string }[];
  constructors: { id: number; ref: string; colour: Record<string, string> }[];
}

const CATALOG = driversJson as unknown as DriversCatalog;
const PORTRAITS = portraitsJson as unknown as Record<string, Credit>;
const BASE_LOGOS = teamLogosJson as unknown as TeamLogoFile;
const HIST_LOGOS = historicalTeamLogosJson as unknown as TeamLogoFile;
const LOGOS: TeamLogoFile = {
  ...BASE_LOGOS,
  logos: [...BASE_LOGOS.logos, ...HIST_LOGOS.logos],
};

export const TEAM_LOGO_CREDITS: TeamLogoFile = LOGOS;
export const PORTRAIT_CREDITS: Readonly<Record<string, Credit>> = PORTRAITS;

/** Historical and MS2 driver IDs mapped to their freely licensed portrait keys in portraits.json. */
const MS2_DRIVER_ID_TO_REF: Readonly<Record<number, string>> = {
  3: "rosberg",
  8: "raikkonen",
  9: "kubica",
  13: "massa",
  14: "coulthard",
  16: "sutil",
  18: "button",
  22: "barrichello",
  30: "michael_schumacher",
  56: "irvine",
  57: "hakkinen",
  102: "senna",
  117: "prost",
  154: "grosjean",
  155: "kobayashi",
  177: "keke_rosberg",
  200: "mass",
  222: "scheckter",
  328: "stewart",
  385: "bandini",
  403: "phil_hill",
  475: "moss",
  813: "maldonado",
  814: "resta",
  818: "vergne",
  820: "chilton",
  821: "gutierrez",
  824: "bianchi",
  826: "kvyat",
  827: "lotterer",
  828: "ericsson",
  829: "stevens",
  831: "nasr",
  833: "merhi",
  834: "rossi",
  835: "jolyon_palmer",
  836: "wehrlein",
  837: "haryanto",
  838: "vandoorne",
  841: "giovinazzi",
  843: "brendon_hartley",
  850: "pietro_fittipaldi",
  851: "aitken",
  853: "mazepin",
};

/** Face crop focus fractions (reused directly from components/Portrait.tsx). */
export const PORTRAIT_FOCUS: Readonly<Record<string, readonly [number, number]>> = {
  vettel: [0.5, 0.3],
  max_verstappen: [0.5, 0.22],
  hamilton: [0.5, 0.24],
  alonso: [0.5, 0.16],
};

/** Historical constructor codes for 2014 to 2021 teams not present in 2022 to 2024 drivers.json. */
const HISTORICAL_TEAM_CODES: Readonly<Record<string, string>> = {
  renault: "REN",
  racing_point: "RPT",
  toro_rosso: "STR",
  force_india: "FIN",
  lotus_f1: "LOT",
  marussia: "MAR",
  manor: "MRT",
  caterham: "CAT",
};

/** Historical constructor accent colors (all checked for dark-surface contrast via ringStyleForTeam). */
const HISTORICAL_TEAM_COLORS: Readonly<Record<string, string>> = {
  renault: "#FFF500",
  racing_point: "#F596C8",
  toro_rosso: "#469BFF",
  force_india: "#F596C8",
  lotus_f1: "#CFB53B",
  marussia: "#D93848",
  manor: "#E55A32",
  caterham: "#1FA866",
  alphatauri: "#6EA2CC",
};

const COUNTRY_CODES: Readonly<Record<string, string>> = {
  Monaco: "MCO",
  UK: "GBR",
  Italy: "ITA",
  Belgium: "BEL",
  Spain: "ESP",
  Austria: "AUT",
  Germany: "DEU",
  France: "FRA",
  Hungary: "HUN",
  Netherlands: "NLD",
  Canada: "CAN",
  USA: "USA",
  Brazil: "BRA",
  Japan: "JPN",
  Australia: "AUS",
  Bahrain: "BHR",
  UAE: "ARE",
  Singapore: "SGP",
  Mexico: "MEX",
  Azerbaijan: "AZE",
  Qatar: "QAT",
  "Saudi Arabia": "SAU",
  China: "CHN",
  Portugal: "PRT",
  Turkey: "TUR",
  Russia: "RUS",
  Malaysia: "MYS",
  India: "IND",
  Korea: "KOR",
  "South Africa": "ZAF",
  Argentina: "ARG",
  Switzerland: "CHE",
  Sweden: "SWE",
  Morocco: "MAR",
};

const driverRefById = new Map<number, string>([
  ...Object.entries(MS2_DRIVER_ID_TO_REF).map(([id, ref]): [number, string] => [Number(id), ref]),
  ...CATALOG.drivers.map((d): [number, string] => [d.id, d.ref]),
]);
const constructorById = new Map(CATALOG.constructors.map((c) => [c.id, c]));
const constructorRefById = new Map<number, string>(CATALOG.constructors.map((c) => [c.id, c.ref]));

/** Normalize a constructor name into a slug-like ref when absent from 2022 to 2024 drivers.json. */
export function normalizeTeamRef(constructorId: number, name: string): string {
  const known = constructorRefById.get(constructorId);
  if (known) return known;
  const lower = name.trim().toLowerCase();
  if (lower.includes("racing point")) return "racing_point";
  if (lower.includes("toro rosso")) return "toro_rosso";
  if (lower.includes("force india")) return "force_india";
  if (lower.includes("lotus f1")) return "lotus_f1";
  if (lower.includes("manor")) return "manor";
  if (lower.includes("marussia")) return "marussia";
  if (lower.includes("caterham")) return "caterham";
  if (lower.includes("renault")) return "renault";
  if (lower.includes("alphatauri")) return "alphatauri";
  return lower.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

export function driverRefOf(driverId: number): string | undefined {
  return driverRefById.get(driverId);
}

export function driverPortraitAsset(driverId: number): { ref: string; credit: Credit; url: string; focus: readonly [number, number] } | null {
  const ref = driverRefById.get(driverId);
  if (!ref) return null;
  const credit = PORTRAITS[ref];
  if (!credit) return null;
  const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : "/";
  const file = credit.small ?? credit.file;
  return {
    ref,
    credit,
    url: `${base}portraits/${file}`,
    focus: PORTRAIT_FOCUS[ref] ?? [0.5, 0.2],
  };
}

export function constructorLogoAsset(
  constructorId: number,
  name: string,
): { ref: string; logo: TeamLogo; url: string } | null {
  const ref = normalizeTeamRef(constructorId, name);
  const logo = logoFor(LOGOS, ref);
  if (!logo) return null;
  const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : "/";
  return {
    ref,
    logo,
    url: `${base}teams/${logo.file}`,
  };
}

export function constructorShortCode(constructorId: number, name: string): string {
  const ref = normalizeTeamRef(constructorId, name);
  if (TEAM_CODES[ref]) return TEAM_CODES[ref];
  if (HISTORICAL_TEAM_CODES[ref]) return HISTORICAL_TEAM_CODES[ref];
  const words = name
    .replace(/F1|Team|Racing|Grand Prix|Scuderia/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return (words[0].slice(0, 2) + words[1].slice(0, 1)).toUpperCase();
  }
  return teamCode(ref || name);
}

export function constructorAccentColor(constructorId: number, name: string, year = 2021): string {
  const known = constructorById.get(constructorId);
  if (known) {
    return known.colour[String(year)] ?? Object.values(known.colour)[0] ?? "#8da4c8";
  }
  const ref = normalizeTeamRef(constructorId, name);
  if (HISTORICAL_TEAM_COLORS[ref]) return HISTORICAL_TEAM_COLORS[ref];
  // Deterministic muted accent for classic teams (always >= 3.5:1 on dark canvas)
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const palette = ["#8da4c8", "#c8a768", "#7db8a2", "#c68989", "#a394c9", "#7cb2c9", "#c99b72"];
  return palette[(h >>> 0) % palette.length];
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0.25;
  const n = parseInt(clean, 16);
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

/** WCAG contrast ratio between two hex colors. */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Section 4.1 ring contrast rule:
 * Use the team color for the 2 px portrait ring when contrast against dark background is >= 3:1;
 * otherwise use neutral light ring and place the team color in a 4 px dot at lower right.
 */
export function ringStyleForTeam(teamHex: string): { ringColor: string; accentDotColor: string | null } {
  const bg = "#0b0c10";
  if (contrastRatio(teamHex, bg) >= 3.0) {
    return { ringColor: teamHex, accentDotColor: null };
  }
  return { ringColor: "#f2f2f0", accentDotColor: teamHex };
}

/** Blend team hex at alpha (0 to 1) over dark canvas (#0b0c10) for flat monogram fills (Section 5.4). */
export function blendOverDark(hex: string, alpha = 0.25): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#1b2029";
  const n = parseInt(clean, 16);
  const r = Math.round(((n >> 16) & 255) * alpha + 11 * (1 - alpha));
  const g = Math.round(((n >> 8) & 255) * alpha + 12 * (1 - alpha));
  const b = Math.round((n & 255) * alpha + 16 * (1 - alpha));
  return `rgb(${r}, ${g}, ${b})`;
}

/** Driver monogram initials from forename and surname (Section 5.4). */
export function driverInitials(firstName: string, lastName: string): string {
  const f = firstName.trim().charAt(0);
  const l = lastName.trim().charAt(0);
  const pair = `${f}${l}`.toUpperCase();
  if (pair.length === 2) return pair;
  return `${firstName}${lastName}`.replace(/[^a-zA-Z]/g, "").slice(0, 2).toUpperCase() || "DR";
}

export function circuitCountryCode(country: string): string {
  const exact = COUNTRY_CODES[country];
  if (exact) return exact;
  return country.replace(/[^a-zA-Z]/g, "").slice(0, 3).toUpperCase() || "CIR";
}

/** Shortened constructor label for narrow lanes while keeping official names readable (Section 4.2). */
export function shortConstructorName(name: string): string {
  if (name.length <= 13) return name;
  return name
    .replace(/\s+F1 Team$/i, "")
    .replace(/\s+Racing$/i, "")
    .replace(/\s+Grand Prix$/i, "");
}
