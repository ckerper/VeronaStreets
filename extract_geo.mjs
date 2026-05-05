// One-off: read the Dane County RoadCenterlines shapefile, filter to ZIP 53593
// records whose FullStNm is one of our 126 real streets, reproject from
// NAD_1983_2011_WISCRS_Dane_Feet to WGS84, merge segments per street, and emit
// streets.geojson.

import * as shapefile from 'shapefile';
import proj4 from 'proj4';
import fs from 'fs';

const PROJ_SRC = 'PROJCS["NAD_1983_2011_WISCRS_Dane_Feet",GEOGCS["GCS_NAD_1983_2011",DATUM["D_NAD_1983_2011",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.017453292519943295]],PROJECTION["Lambert_Conformal_Conic"],PARAMETER["False_Easting",811000.0],PARAMETER["False_Northing",480943.886],PARAMETER["Central_Meridian",-89.422222222222231],PARAMETER["Standard_Parallel_1",43.0695160375],PARAMETER["Scale_Factor",1.0000384786],PARAMETER["Latitude_Of_Origin",43.0695160375],UNIT["Foot_US",0.30480060960121924]]';
const project = proj4(PROJ_SRC, 'WGS84').forward;

const html = fs.readFileSync('index.html', 'utf8');
const realLiteral = '[' + html.match(/const REAL_DATA = \[([\s\S]*?)\];/)[1] + ']';
const REAL_DATA = eval(realLiteral);
const realFullSet = new Set(REAL_DATA.map(d => (d[0] + ' ' + d[1] + ' ' + d[2]).toLowerCase()));

const segmentsByName = new Map();

const src = await shapefile.open('centerlines_extract/RoadCenterlines.shp', 'centerlines_extract/RoadCenterlines.dbf');
let total = 0, kept = 0;
while (true) {
  const r = await src.read();
  if (r.done) break;
  total++;
  const p = r.value.properties;
  const inZip = p.ZIPCode_L === '53593' || p.ZIPCode_R === '53593';
  if (!inZip) continue;
  if (!p.FullStNm) continue;
  const key = p.FullStNm.toLowerCase();
  if (!realFullSet.has(key)) continue;
  const g = r.value.geometry;
  if (!g) continue;
  const linesIn = g.type === 'LineString' ? [g.coordinates] :
                  g.type === 'MultiLineString' ? g.coordinates : [];
  if (!linesIn.length) continue;
  // Reproject and round to 6 decimals (~11 cm resolution — plenty for a city map)
  const linesOut = linesIn.map(line => line.map(([x, y]) => {
    const [lon, lat] = project([x, y]);
    return [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6];
  }));
  if (!segmentsByName.has(key)) segmentsByName.set(key, []);
  segmentsByName.get(key).push(...linesOut);
  kept++;
}

console.log('Total records:', total, '| Kept:', kept, '| Streets:', segmentsByName.size);

// Build a name lookup keyed by the canonical "Adj Noun Type" form for game-side lookup.
const out = {};
for (const [adj, noun, type] of REAL_DATA) {
  const k = (adj + ' ' + noun + ' ' + type).toLowerCase();
  const segs = segmentsByName.get(k);
  if (!segs || !segs.length) {
    console.warn('NO SEGMENTS for', adj, noun, type);
    continue;
  }
  // Compute bbox: [west, south, east, north]
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const line of segs) for (const [lon, lat] of line) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  out[k] = {
    name: `${adj} ${noun} ${type}`,
    lines: segs,
    bbox: [
      Math.round(west * 1e6) / 1e6,
      Math.round(south * 1e6) / 1e6,
      Math.round(east * 1e6) / 1e6,
      Math.round(north * 1e6) / 1e6,
    ],
  };
}

fs.writeFileSync('streets.json', JSON.stringify(out));
const stat = fs.statSync('streets.json');
console.log('Wrote streets.json — ' + stat.size + ' bytes');
