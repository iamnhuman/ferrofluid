import { BufferAttribute, BufferGeometry, IcosahedronGeometry, SphereGeometry, Vector2, Vector3 } from "./vendor/three.module.min.js";

function tangentFrame(n) {
  const up = Math.abs(n.y) > 0.92 ? new Vector3(1,0,0) : new Vector3(0,1,0);
  const x = up.cross(n).normalize(), y = n.clone().cross(x);
  return { x, y, project: v => new Vector2(v.dot(x),v.dot(y)).divideScalar(v.dot(n)) };
}

function footRadius(ordered) {
  return 0.98*Math.min(...ordered.map(({ p }, edge) => {
    const next = ordered[(edge+1)%ordered.length].p;
    return Math.abs(p.cross(next))/p.distanceTo(next);
  }));
}

function sphericalCells(detail, jitterAmount) {
  const scaffold = new IcosahedronGeometry(1, detail);
  const vertices = scaffold.getAttribute("position");
  const sites = [];
  const known = new Map();
  const triangles = [];

  for (let i = 0; i < vertices.count; i++) {
    const n = new Vector3().fromBufferAttribute(vertices, i);
    const key = [n.x, n.y, n.z].map((value) => Math.round(value * 100000)).join(",");
    let site = known.get(key);

    if (!site) {
      const id = sites.length;
      const random = Math.sin(id * 9.173 + 1.13) * 4159.67;
      const seed = random - Math.floor(random);
      const jitter = new Vector3(
        Math.sin(id * 1.27),
        Math.sin(id * 2.23 + 1),
        Math.sin(id * 3.93 + 2),
      ).multiplyScalar(jitterAmount);
      site = { n: n.add(jitter).normalize(), corners: [], seed };
      known.set(key, site);
      sites.push(site);
    }
    triangles.push(site);
  }
  scaffold.dispose();

  // Each face supplies a shared corner for the three surrounding spherical cells.
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]];
    const corner = b.n.clone().sub(a.n).cross(c.n.clone().sub(a.n)).normalize();
    if (corner.dot(a.n) < 0) corner.negate();
    a.corners.push(corner);
    b.corners.push(corner);
    c.corners.push(corner);
  }

  return sites.map(({ n, corners, seed }) => {
    const { project } = tangentFrame(n);
    const ordered = corners.map((corner) => ({ corner, p: project(corner) }));
    ordered.sort((a, b) => Math.atan2(a.p.y, a.p.x) - Math.atan2(b.p.y, b.p.x));
    return { n, project, ordered, radius: footRadius(ordered), seed };
  });
}

function tessellateCells(sites, radialSegments, arcSegments, vertex) {
  const indices = [];
  const innerRows = radialSegments - 3;
  let count = 0;
  for (const site of sites) {
    const { ordered, project } = site;
    const ring = [];
    for (let edge = 0; edge < ordered.length; edge++) {
      const a = ordered[edge];
      const b = ordered[(edge + 1) % ordered.length];
      for (let col = 0; col < arcSegments; col++) {
        const edgePoint = project(a.corner.clone().lerp(b.corner, col / arcSegments));
        const foot = edgePoint.clone().setLength(site.radius);
        ring.push({ foot, edgePoint });
      }
    }
    const centre = count++;
    vertex(site, 0, 0);
    for (let row = 1; row <= radialSegments; row++) {
      const inner = 1 - (1 - Math.min(1, row / innerRows)) ** 1.35;
      const outer = Math.max(0, row - innerRows) / (radialSegments - innerRows);
      const first = count;
      for (let col = 0; col < ring.length; col++) {
        const { foot, edgePoint } = ring[col];
        vertex(site, foot.x * inner + (edgePoint.x - foot.x) * outer,
                     foot.y * inner + (edgePoint.y - foot.y) * outer);
        count++;
        const a = first + col, b = first + (col + 1) % ring.length;
        if (row === 1) indices.push(centre, a, b);
        else indices.push(a-ring.length, a, b-ring.length, b-ring.length, a, b);
      }
    }
  }
  return indices;
}

// Farthest-point sampling leaves comparable gaps between the selected sites
// in every direction, including the hemisphere facing away from the camera.
function spreadSites(directions, count, first) {
  const chosen = [];
  const nearest = new Float32Array(directions.length).fill(-2);
  let next = first;
  for (let i = 0; i < count; i++) {
    chosen.push(next);
    const centre = directions[next];
    for (let j = 0; j < directions.length; j++) {
      nearest[j] = Math.max(nearest[j], directions[j].dot(centre));
    }
    for (let j = 0; j < nearest.length; j++) if (nearest[j] < nearest[next]) next = j;
  }
  return chosen;
}

// Insert small needles in the spaces between the original poles. In a site's
// tangent plane every spherical Voronoi bisector is a straight line.
function addFineNeedles(sites) {
  const corners = [...new Set(sites.flatMap(site => site.ordered.map(edge => edge.corner)))];
  const selected = spreadSites(corners, sites.length, 0);
  const fine = selected.map((j, i) => {
    const seed = ((i+1)*0.61803399) % 1;
    return { n: corners[j], seed, height: 0.25+0.37*seed, reach: 0.22+0.43*seed, weight: 0.996 };
  });
  const all = sites.concat(fine);
  for (const site of all) {
    const n = site.n;
    const { x, y, project } = tangentFrame(n);
    let polygon = [new Vector2(-1,-1),new Vector2(1,-1),new Vector2(1,1),new Vector2(-1,1)];
    for (const neighbour of all) {
      const alignment = n.dot(neighbour.n);
      if (site === neighbour || alignment < 0.84) continue;
      const weight = neighbour.weight ?? 1;
      const nx = -weight*neighbour.n.dot(x), ny = -weight*neighbour.n.dot(y);
      const offset = (site.weight ?? 1)-weight*alignment;
      const clipped = [];
      let last = polygon[polygon.length-1];
      let a = offset+nx*last.x+ny*last.y;
      for (const next of polygon) {
        const b = offset+nx*next.x+ny*next.y;
        if ((a < 0) !== (b < 0)) clipped.push(last.clone().lerp(next,a/(a-b)));
        if (b >= 0) clipped.push(next);
        last = next;
        a = b;
      }
      polygon = clipped;
    }
    site.project = project;
    site.ordered = polygon.map(p => ({ p, corner: n.clone().addScaledVector(x,p.x).addScaledVector(y,p.y).normalize() }));
    site.radius = footRadius(site.ordered);
  }
  return all;
}

export function sphereMesh(detailed = false) {
  const directions = [];
  const cells = [];
  const seeds = [];
  const sites = sphericalCells(3, 0.015);
  // A few persistent outer blades bracket the cluster of shorter needles.
  // They turn with the liquid, so the longest shaft survives a change of bearing.
  for (const site of sites) site.height = 0.21 + 0.43*site.seed + 0.48*site.seed**3;
  const blades = [
    [0.49,0.86,0.16,3.10], [-0.59,0.80,0.03,2.44],
    [-0.26,0.86,-0.42,1.72], [0.16,0.98,-0.09,1.50],
  ];
  for (const [x,y,z,height] of blades) {
    const direction = new Vector3(x,y,z).normalize();
    const nearest = sites.reduce((a,b) => b.n.dot(direction) > a.n.dot(direction) ? b : a);
    nearest.height = height;
  }
  for (const site of sites) site.reach = 0.21 + 0.66*site.seed;
  for (const i of spreadSites(sites.map(site => site.n), 34, 3)) {
    sites[i].reach = 1.20 + 0.58*sites[i].seed;
  }
  const needles = detailed ? addFineNeedles(sites) : sites;
  const indices = tessellateCells(needles, 23, 7, ({ n, seed, radius, height, reach }, x, y) => {
    directions.push(n.x, n.y, n.z);
    cells.push(x, y, height);
    seeds.push(seed, radius, reach);
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(directions), 3));
  geometry.setAttribute("aCell", new BufferAttribute(new Float32Array(cells), 3));
  geometry.setAttribute("aSite", new BufferAttribute(new Float32Array(seeds), 3));
  geometry.setIndex(indices);
  return geometry;
}

function cellNuclei(count) {
  let state = 813729;
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }

  // Spread nuclei with a minimum separation, allowing dense and sparse patches.
  const nuclei = [];
  const candidate = new Vector3();
  const pole = new Vector3(-0.44, 0.30, 0.85).normalize();
  for (let i = 0; i < count; i++) {
    const best = new Vector3();
    let bestScore = -1;
    for (let attempt = 0; attempt < 13; attempt++) {
      const z = 2*random() - 1;
      const angle = random()*2*Math.PI;
      const ring = Math.sqrt(1-z*z);
      candidate.set(ring*Math.cos(angle), ring*Math.sin(angle), z);
      let closest = -1;
      for (const n of nuclei) closest = Math.max(closest, candidate.dot(n));
      const score = (1-closest) * (1 + 0.41*candidate.dot(pole));
      if (score > bestScore) { best.copy(candidate); bestScore = score; }
    }
    nuclei.push(best);
  }
  if (count > 30) {
    // Paired wells and the wider spaces around them break up the close packing.
    const paired = new Set();
    for (let i = 4; i < count; i += 11) {
      const a = nuclei[i];
      if (paired.has(a)) continue;
      let nearest, alignment = -1;
      for (const n of nuclei) {
        const score = n.dot(a);
        if (n !== a && !paired.has(n) && score > alignment) { nearest = n; alignment = score; }
      }
      const midpoint = a.clone().add(nearest).normalize();
      a.lerp(midpoint,0.34).normalize();
      nearest.lerp(midpoint,0.34).normalize();
      paired.add(a);
      paired.add(nearest);
    }
  }
  return nuclei;
}

export const CELL_COUNT = 74;
const cellColumns = 384, cellRows = 248;
// Maximum angular separation within a triangle of either cell mesh.
export const CELL_TRIANGLE_SPAN = Math.hypot(2*Math.PI/cellColumns, Math.PI/cellRows) + 0.00001;

export function createCellSurface() {
  const centres = cellNuclei(CELL_COUNT);
  const anchors = spreadSites(centres, 17, 0);
  const sites = new Float32Array(CELL_COUNT*4);
  const families = centres.map((centre, i) => {
    const parent = anchors.reduce((best, j) =>
      centre.dot(centres[j]) > centre.dot(centres[best]) ? j : best);
    const across = 0.5 + 0.5*(0.75*centre.x - 0.40*centre.y + 0.48*centre.z);
    const seed = (i*0.61803399)%1;
    return { parent, start: 0.30*across + 0.11*seed, duration: 0.43 + 0.15*(1-seed) };
  });
  const moving = new Vector3();
  let previous = -1;
  function update(amount) {
    if (amount === previous) return;
    previous = amount;
    for (let i = 0; i < centres.length; i++) {
      const { parent, start, duration } = families[i];
      const t = i === parent ? 0 : Math.max(0, Math.min(1, (amount-start)/duration));
      const join = t*t*(3-2*t);
      moving.copy(centres[i]).lerp(centres[parent], join).normalize().toArray(sites, 4*i);
      // Log mass of the shrinking well. The parent stays at the same material
      // point throughout, and its neighbours physically slide into it.
      sites[4*i+3] = Math.log(Math.max(1e-12,1-join));
    }
  }
  update(0);
  // In the macro shot a single folded rim spans hundreds of screen pixels.
  const createGeometry = detailed => new SphereGeometry(1, detailed ? 544 : cellColumns, detailed ? 352 : cellRows);
  return { createGeometry, sites, update };
}
