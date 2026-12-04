import { BufferAttribute, BufferGeometry, IcosahedronGeometry, SphereGeometry, Vector2, Vector3 } from "./vendor/three.module.min.js";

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
    const up = Math.abs(n.y) > 0.92 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const tangent = up.cross(n).normalize();
    const bitangent = n.clone().cross(tangent);
    const project = (v) => new Vector2(v.dot(tangent), v.dot(bitangent)).divideScalar(v.dot(n));
    const ordered = corners.map((corner) => ({ corner, p: project(corner) }));
    ordered.sort((a, b) => Math.atan2(a.p.y, a.p.x) - Math.atan2(b.p.y, b.p.x));
    const radius = Math.min(...ordered.map(({ p }, edge) => {
      const next = ordered[(edge + 1) % ordered.length].p;
      return Math.abs(p.cross(next)) / p.distanceTo(next);
    }));
    return { n, tangent, bitangent, project, ordered, radius, seed };
  });
}

function tessellateCells(sites, radialSegments, arcSegments, exponent, vertex) {
  const indices = [];
  let count = 0;
  for (const site of sites) {
    const { ordered, project } = site;
    const ring = [];
    for (let edge = 0; edge < ordered.length; edge++) {
      const a = ordered[edge];
      const b = ordered[(edge + 1) % ordered.length];
      for (let col = 0; col < arcSegments; col++) {
        ring.push(project(a.corner.clone().lerp(b.corner, col / arcSegments)));
      }
    }
    const centre = count++;
    vertex(site, 0, 0);
    for (let row = 1; row <= radialSegments; row++) {
      const r = (row / radialSegments) ** exponent;
      const first = count;
      for (let col = 0; col < ring.length; col++) {
        vertex(site, ring[col].x * r, ring[col].y * r);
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
  function vertex({ n, seed, radius, height, reach }, x, y, sleeve) {
    directions.push(n.x, n.y, n.z);
    cells.push(x, y, height, sleeve);
    seeds.push(seed, radius, reach);
  }
  const indices = tessellateCells(sites, detailed ? 32 : 23, detailed ? 10 : 7, 1.04,
    (site, x, y) => vertex(site, x, y, -1));
  // A long needle can meet an opposing point from outside the frame. Give
  // both sides of that contact the very same site, depth and deformation.
  const sides = detailed ? 16 : 12;
  for (const site of sites) {
    if (site.height < 1.45 && site.reach < 1.20) continue;
    for (const t of [0, 0.12, 0.42, 1]) {
      const start = directions.length / 3;
      for (let i = 0; i < sides; i++) {
        const angle = 2*Math.PI*i/sides;
        vertex(site, Math.cos(angle), Math.sin(angle), t);
        if (t === 0) continue;
        const a = start+i, b = start+(i+1)%sides;
        indices.push(a-sides, b-sides, a, b-sides, b, a);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(directions), 3));
  geometry.setAttribute("aCell", new BufferAttribute(new Float32Array(cells), 4));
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
  const createGeometry = detailed => new SphereGeometry(1, detailed ? 448 : 320, detailed ? 296 : 208);
  return { createGeometry, sites, update };
}
