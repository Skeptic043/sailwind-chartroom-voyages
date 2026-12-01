// A world's heatmap: for each cell of a grid, how many different voyages passed through it. Counting voyages
// rather than positions keeps one long idle stretch from outweighing everyone else. Each leg between readings
// counts every cell it crosses, so a fine grid doesn't come out as dots. There are two grids: a coarse one for
// the whole chart and a fine one that keeps the lanes between nearby islands apart when zoomed in.
//
// When a world's islands are provided, any leg whose origin or destination is a secret island (or that enters
// a secret island's vicinity) is separated into `spoilerCells` so players with spoilers off never see a trail
// pointing to a secret island.
import { MAX_SEGMENT_DEG } from "./race.mjs";

export const CELL_DEGREES = [0.2, 0.02];
const ISLAND_VISIT_DEG = 0.25;
const SECRET_PROXIMITY_DEG = 0.35;

// The keys of the cells a leg from a to b crosses, from a's cell to b's. A leg long enough to be a recording
// gap counts only its ends.
function cellsAlong(a, b, size) {
  let row = Math.floor(a.lat / size);
  let column = Math.floor(a.lon / size);
  const keys = [`${row},${column}`];
  const endRow = Math.floor(b.lat / size);
  const endColumn = Math.floor(b.lon / size);
  const dLat = b.lat - a.lat;
  const dLon = b.lon - a.lon;
  if (Math.hypot(dLat, dLon) > MAX_SEGMENT_DEG) return [...keys, `${endRow},${endColumn}`];
  const stepRow = Math.sign(endRow - row);
  const stepColumn = Math.sign(endColumn - column);
  // How far along the leg, from 0 to 1, the next row and column edges are, and how far one whole cell is.
  const deltaRow = size / Math.abs(dLat);
  const deltaColumn = size / Math.abs(dLon);
  let nextRow = stepRow ? ((stepRow > 0 ? (row + 1) * size - a.lat : a.lat - row * size) / Math.abs(dLat)) : Infinity;
  let nextColumn = stepColumn ? ((stepColumn > 0 ? (column + 1) * size - a.lon : a.lon - column * size) / Math.abs(dLon)) : Infinity;
  for (let steps = Math.abs(endRow - row) + Math.abs(endColumn - column); steps > 0; steps--) {
    if (column === endColumn || (row !== endRow && nextRow < nextColumn)) { row += stepRow; nextRow += deltaRow; }
    else { column += stepColumn; nextColumn += deltaColumn; }
    keys.push(`${row},${column}`);
  }
  return keys;
}

function nearestIsland(point, islands) {
  let best = null;
  let bestDist = Infinity;
  for (const island of islands) {
    const reach = Math.max(ISLAND_VISIT_DEG, island.reachDeg ?? 0);
    const d = Math.hypot(point.lat - island.lat, point.lon - island.lon);
    if (d <= reach && d < bestDist) { best = island; bestDist = d; }
  }
  return best;
}

// Splits a voyage's points into island-to-island legs and marks each leg as spoiler if its origin or
// destination is a secret island, or if any point on the leg passes close to a secret island.
function splitVoyageLegs(points, islands) {
  if (!islands?.length) return [{ points, spoiler: false }];
  const secrets = islands.filter((island) => island.secret === true);
  if (!secrets.length) return [{ points, spoiler: false }];

  const legs = [];
  let origin = nearestIsland(points[0], islands);
  let startIndex = 0;
  let awayFromOrigin = false;

  const pushLeg = (endIndex, dest) => {
    const slice = points.slice(startIndex, endIndex + 1);
    const touchesSecret = Boolean(origin?.secret || dest?.secret)
      || slice.some((p) => secrets.some((s) => Math.hypot(p.lat - s.lat, p.lon - s.lon) < SECRET_PROXIMITY_DEG));
    legs.push({ points: slice, spoiler: touchesSecret });
  };

  for (let i = 1; i < points.length; i++) {
    const hit = nearestIsland(points[i], islands);
    if (!hit) {
      awayFromOrigin = true;
    } else if (!origin) {
      pushLeg(i, hit);
      origin = hit;
      startIndex = i;
      awayFromOrigin = false;
    } else if (hit.id !== origin.id || awayFromOrigin) {
      pushLeg(i, hit);
      origin = hit;
      startIndex = i;
      awayFromOrigin = false;
    }
  }
  if (startIndex < points.length - 1 || legs.length === 0) {
    pushLeg(points.length - 1, nearestIsland(points.at(-1), islands));
  }
  return legs;
}

function addLegCells(points, size, targetSet) {
  if (!points.length) return;
  targetSet.add(`${Math.floor(points[0].lat / size)},${Math.floor(points[0].lon / size)}`);
  for (let index = 1; index < points.length; index++) {
    for (const key of cellsAlong(points[index - 1], points[index], size)) targetSet.add(key);
  }
}

function buildLevel(voyages, size, islands) {
  const cells = {};
  const spoilerCells = {};
  for (const voyage of voyages) {
    const points = voyage.points;
    if (!points?.length) continue;
    const normalSeen = new Set();
    const spoilerSeen = new Set();
    for (const leg of splitVoyageLegs(points, islands)) {
      addLegCells(leg.points, size, leg.spoiler ? spoilerSeen : normalSeen);
    }
    for (const cell of normalSeen) cells[cell] = (cells[cell] ?? 0) + 1;
    for (const cell of spoilerSeen) {
      if (!normalSeen.has(cell)) spoilerCells[cell] = (spoilerCells[cell] ?? 0) + 1;
    }
  }
  const hasSpoilers = Object.keys(spoilerCells).length > 0;
  return {
    cellDegrees: size,
    cells,
    ...(hasSpoilers && { spoilerCells }),
    max: Object.values(cells).reduce((most, count) => Math.max(most, count), 0)
  };
}

// { levels: [{ cellDegrees, cells: { "row,column": count }, spoilerCells?, max }, ...] from coarse to fine, voyages }.
export function buildHeatmap(voyages, islands = null) {
  return { levels: CELL_DEGREES.map((size) => buildLevel(voyages, size, islands)), voyages: voyages.length };
}
