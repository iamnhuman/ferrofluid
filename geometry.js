import { BufferAttribute, BufferGeometry, IcosahedronGeometry, Vector2, Vector3 } from "./vendor/three.module.min.js";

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

export function sphereMesh() {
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
  const indices = tessellateCells(sites, 23, 7, 1.04, ({ n, seed, radius, height }, x, y) => {
    directions.push(n.x, n.y, n.z);
    cells.push(x, y, height);
    seeds.push(seed, radius);
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(directions), 3));
  geometry.setAttribute("aCell", new BufferAttribute(new Float32Array(cells), 3));
  geometry.setAttribute("aSite", new BufferAttribute(new Float32Array(seeds), 2));
  geometry.setIndex(indices);
  return geometry;
}

function shellCells(count) {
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
  return nuclei.map(n => {
    const up = Math.abs(n.y) < 0.9 ? new Vector3(0,1,0) : new Vector3(1,0,0);
    const tangent = up.cross(n).normalize();
    const bitangent = n.clone().cross(tangent);
    let polygon = [new Vector2(-2,-2), new Vector2(2,-2), new Vector2(2,2), new Vector2(-2,2)];
    // On the tangent plane, each spherical Voronoi bisector is a straight line.
    for (const other of nuclei) {
      if (other === n) continue;
      const normal = new Vector2(other.dot(tangent), other.dot(bitangent));
      const limit = 1 - n.dot(other);
      const clipped = [];
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j], b = polygon[(j+1) % polygon.length];
        const da = a.dot(normal) - limit, db = b.dot(normal) - limit;
        if (da <= 0) clipped.push(a);
        if ((da < 0) !== (db < 0)) clipped.push(a.clone().lerp(b, da / (da-db)));
      }
      polygon = clipped;
    }
    const ordered = polygon.map(p => ({ p,
      corner: n.clone().addScaledVector(tangent,p.x).addScaledVector(bitangent,p.y).normalize() }));
    const area = 0.5*polygon.reduce((sum,p,j) => sum + p.cross(polygon[(j+1)%polygon.length]), 0);
    const project = v => new Vector2(v.dot(tangent),v.dot(bitangent)).divideScalar(v.dot(n));
    return { n, tangent, bitangent, project, ordered, radius: Math.sqrt(area/Math.PI), seed: random() };
  });
}

function cellLayer(count) {
  const sites = shellCells(count);
  const coarse = count < 30;
  for (const site of sites) {
    const offset = site.radius * (0.06 + 0.18*site.seed);
    site.well = new Vector2(Math.cos(39*site.seed), Math.sin(39*site.seed)).multiplyScalar(offset);
    const elongation = coarse ? 0 : 0.09 + 0.14*site.seed;
    site.stretch = new Vector2(Math.cos(53*site.seed), Math.sin(53*site.seed)).multiplyScalar(elongation);
    site.edges = site.ordered.map(({ p }, i) => {
      const b = site.ordered[(i + 1) % site.ordered.length].p;
      const outward = new Vector2(b.y - p.y, p.x - b.x);
      return outward.divideScalar(outward.dot(p));
    });
  }
  return { sites, power: coarse ? 6 : 4, blendStart: coarse ? 0.28 : 0.42, slopes: [], profiles: [] };
}

export function cellShellMesh(fineCount = 74, coarseCount = 17) {
  const fine = cellLayer(fineCount), coarse = cellLayer(coarseCount);
  const positions = [];
  const point = new Vector3(), gradient = new Vector3();

  function sample(layer, site, x, y, planeScale) {
    const { power, blendStart, slopes, profiles } = layer;
    const blendWidth = 0.95-blendStart;
    const { n, tangent, bitangent, radius, seed, edges, well, stretch } = site;
    // Each supporting plane has value one at its polygon edge. A smooth
    // maximum rounds the corners and gives an analytic slope inside the cell.
    let sum = 0;
    let dx = 0;
    let dy = 0;
    for (const edge of edges) {
      const distance = Math.max(0, edge.x * x + edge.y * y);
      const weight = distance ** (power-1);
      sum += weight * distance;
      dx += weight * edge.x;
      dy += weight * edge.y;
    }
    const radial = sum ** (1/power);
    const derivative = radial > 0.00001 ? radial ** (1-power) : 0;
    dx *= derivative;
    dy *= derivative;
    // An elliptical well rounds into the common wall shared with its neighbours.
    const wellX = x - well.x, wellY = y - well.y;
    const gx = (1+stretch.x)*wellX + stretch.y*wellY;
    const gy = (1-stretch.x)*wellY + stretch.y*wellX;
    const length = Math.sqrt(Math.max(0,wellX*gx + wellY*gy));
    const circular = length/radius;
    const t = Math.max(0, Math.min(1, (radial-blendStart)/blendWidth));
    const mix = t*t*(3-2*t);
    const polygonWeight = mix + (radial-circular)*6*t*(1-t)/blendWidth;
    const circleWeight = length ? (1-mix)/(radius*length) : 0;
    dx = polygonWeight*dx + circleWeight*gx;
    dy = polygonWeight*dy + circleWeight*gy;
    gradient.copy(tangent).multiplyScalar(dx).addScaledVector(bitangent, dy)
      .addScaledVector(n, -(x * dx + y * dy)).multiplyScalar(planeScale);
    slopes.push(gradient.x, gradient.y, gradient.z, radius);
    profiles.push(circular + (radial-circular)*mix, seed);
  }

  // Both reliefs live on one watertight shell. Sample the coarse polygon at
  // the exact same material point as the fine well, including its derivative.
  const indices = tessellateCells(fine.sites, 23, 8, 1, (site,x,y) => {
    point.copy(site.n).addScaledVector(site.tangent,x).addScaledVector(site.bitangent,y);
    const scale = point.length();
    point.divideScalar(scale);
    positions.push(point.x,point.y,point.z);
    sample(fine,site,x,y,scale);
    let plate = coarse.sites[0], closest = point.dot(plate.n);
    for (let i = 1; i < coarse.sites.length; i++) {
      const candidate = coarse.sites[i], alignment = point.dot(candidate.n);
      if (alignment > closest) { plate = candidate; closest = alignment; }
    }
    sample(coarse,plate,point.dot(plate.tangent)/closest,point.dot(plate.bitangent)/closest,1/closest);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  for (const [name, layer] of [["Cell",fine],["Plate",coarse]]) {
    geometry.setAttribute("a"+name+"Slope", new BufferAttribute(new Float32Array(layer.slopes),4));
    geometry.setAttribute("a"+name+"Profile", new BufferAttribute(new Float32Array(layer.profiles),2));
  }
  geometry.setIndex(indices);
  return geometry;
}
