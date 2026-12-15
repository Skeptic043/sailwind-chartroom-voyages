// Reads voyage files exported from Sailwind Chartroom (format "sailwind-voyage", version 1). The rules match
// Chartroom's src/voyages.mjs; a file that Chartroom can compare, this reads the same way.

export const VOYAGE_FORMAT = "sailwind-voyage";
export const VOYAGE_VERSION = 1;
const MAX_POINTS = 200000;
const MAX_VISITS = 5000;

export function parseVoyage(value) {
  if (value?.format !== VOYAGE_FORMAT) throw new Error("This isn't a route file. Save one from Chartroom with Voyage > Publish world/route or Save route to file.");
  if (!Number.isInteger(value.version) || value.version < 1) throw new Error("The route file has no readable version.");
  if (value.version > VOYAGE_VERSION) throw new Error("The route file is from a newer Chartroom than this site reads yet.");
  const points = (Array.isArray(value.points) ? value.points : []).slice(0, MAX_POINTS)
    .filter((point) => Number.isFinite(point?.t) && Number.isFinite(point?.lat) && Number.isFinite(point?.lon) && Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180)
    .map((point) => ({
      t: Number(point.t),
      lat: Number(point.lat),
      lon: Number(point.lon),
      ...(Number.isFinite(point.utc) && { utc: Number(point.utc) }),
      ...(Number.isFinite(point.knots) && { knots: Number(point.knots) }),
      ...(Number.isFinite(point.course) && { course: Number(point.course) }),
      ...(Number.isFinite(point.windFrom) && { windFrom: Number(point.windFrom) }),
      ...(Number.isFinite(point.windKnots) && { windKnots: Number(point.windKnots) }),
      ...(typeof point.boat === "string" && point.boat && { boat: point.boat.slice(0, 60) }),
      ...(Number.isFinite(point.hull) && { hull: Number(point.hull) })
    }))
    .sort((a, b) => a.t - b.t);
  if (points.length < 2) throw new Error("The route file has fewer than two positions.");
  const visits = (Array.isArray(value.visits) ? value.visits : []).slice(0, MAX_VISITS)
    .filter((visit) => Number.isFinite(visit?.t) && typeof visit?.port === "string")
    .map((visit) => ({
      kind: visit.kind === "depart" ? "depart" : "arrive",
      port: visit.port.slice(0, 100),
      island: Number.isInteger(visit.island) ? visit.island : -1,
      t: Number(visit.t),
      ...(Number.isFinite(visit.utc) && { utc: Number(visit.utc) })
    }))
    .sort((a, b) => a.t - b.t);
  const plugins = Array.isArray(value.plugins)
    ? value.plugins.slice(0, 500).map((plugin) => ({ guid: String(plugin?.guid ?? "").slice(0, 200), name: String(plugin?.name ?? "").slice(0, 200), version: String(plugin?.version ?? "").slice(0, 40) })).filter((plugin) => plugin.guid)
    : null;
  const world = value.world && typeof value.world === "object" && typeof value.world.kind === "string" ? value.world : { kind: "unknown" };
  const terra = terraIncognita(value.terraIncognita);
  return {
    name: String(value.name ?? "").trim().slice(0, 80),
    note: String(value.note ?? "").trim().slice(0, 500),
    world,
    ...(value.worldDeclared === true && world.kind !== "unknown" && { worldDeclared: true }),
    game: /^[0-9a-f]{16}$/.test(String(value.game ?? "")) ? value.game : "",
    plugins,
    points,
    visits,
    ...(terra && { terraIncognita: terra })
  };
}

// The islands Terra Incognita built for the voyage's game, so Chartroom can draw them when comparing it.
// The same rules as Chartroom's sanitizeTerraIncognita in src/mod-islands.mjs.
function terraIncognita(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.islands)) return null;
  const text = (entry, max) => typeof entry === "string" ? entry.trim().slice(0, max) : "";
  const islands = value.islands.slice(0, 200)
    .filter((island) => Number.isFinite(island?.lat) && Number.isFinite(island?.lon) && Math.abs(island.lat) <= 90 && Math.abs(island.lon) <= 360)
    .map((island) => ({
      id: text(island.id, 120),
      ...(text(island.name, 100) && { name: text(island.name, 100) }),
      ...(typeof island.prefab === "string" && /^[a-z]+_\d+$/.test(island.prefab) && { prefab: island.prefab }),
      ...([0, 90, 180, 270].includes(island.yaw) && { yaw: island.yaw }),
      lat: Number(island.lat), lon: Number(island.lon)
    }));
  if (!islands.length) return null;
  return {
    ...(Number.isInteger(value.seed) && { seed: value.seed }),
    ...(text(value.version, 40) && { version: text(value.version, 40) }),
    islands
  };
}

// Strips real-world wall-clock timestamps ("strip") or shifts them to elapsed seconds from 0 ("relative") so
// published files never expose the date or time of day a player was at their PC.
export function normalizeTimestamps(voyage, mode = "strip") {
  if (mode === "relative") {
    let base = Infinity;
    for (const point of voyage.points ?? []) {
      if (Number.isFinite(point.utc) && point.utc < base) base = point.utc;
    }
    for (const visit of voyage.visits ?? []) {
      if (Number.isFinite(visit.utc) && visit.utc < base) base = visit.utc;
    }
    if (!Number.isFinite(base)) return voyage;
    const shift = (utc) => Math.max(0, Math.round((utc - base) * 1000) / 1000);
    return {
      ...voyage,
      points: voyage.points.map((point) => (Number.isFinite(point.utc) ? { ...point, utc: shift(point.utc) } : point)),
      visits: (voyage.visits ?? []).map((visit) => (Number.isFinite(visit.utc) ? { ...visit, utc: shift(visit.utc) } : visit))
    };
  }
  const dropUtc = (entry) => {
    if (!("utc" in entry)) return entry;
    const { utc: _utc, ...clean } = entry;
    return clean;
  };
  return {
    ...voyage,
    points: voyage.points.map(dropUtc),
    visits: (voyage.visits ?? []).map(dropUtc)
  };
}

// What a stored voyage keeps: the parsed file plus who shared it and when. It stays a voyage file, so a
// download opens in Chartroom's Compare voyage.
export function storedVoyage(voyage, { id, submitter, submitted }) {
  return { format: VOYAGE_FORMAT, version: VOYAGE_VERSION, id, submitter, submitted, ...voyage };
}

// Two voyages from the same game whose times overlap are the same trip shared twice.
export function overlaps(a, b) {
  if (!a.game || a.game !== b.game) return false;
  return a.points[0].t <= b.points.at(-1).t && b.points[0].t <= a.points.at(-1).t;
}
