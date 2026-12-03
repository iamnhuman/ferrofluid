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
  const stride = arcSegments + 1;
  let count = 0;
  for (const site of sites) {
    const { ordered, project } = site;
    for (let edge = 0; edge < ordered.length; edge++) {
      const a = ordered[edge];
      const b = ordered[(edge + 1) % ordered.length];
      const samples = Array.from({ length: stride }, (_, w) => {
        // Interpolate in 3D before projecting, so adjacent cells share edge vertices.
        return project(a.corner.clone().lerp(b.corner, w / arcSegments));
      });
      const first = count;

      for (let row = 0; row <= radialSegments; row++) {
        const r = (row / radialSegments) ** exponent;
        for (let col = 0; col < stride; col++) {
          vertex(site, samples[col].x * r, samples[col].y * r);
          count++;

          if (row < radialSegments && col < arcSegments) {
            const i = first + row * stride + col;
            indices.push(i, i + stride, i + 1, i + 1, i + stride, i + stride + 1);
          }
        }
      }
    }
  }
  return indices;
}

export function sphereMesh() {
  const directions = [];
  const cells = [];
  const seeds = [];
  const indices = tessellateCells(sphericalCells(3, 0.015), 16, 4, 1.52, ({ n, seed, radius }, x, y) => {
    directions.push(n.x, n.y, n.z);
    cells.push(x, y);
    seeds.push(seed, radius);
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(directions), 3));
  geometry.setAttribute("aCell", new BufferAttribute(new Float32Array(cells), 2));
  geometry.setAttribute("aSite", new BufferAttribute(new Float32Array(seeds), 2));
  geometry.setIndex(indices);
  return geometry;
}

function shellCells() {
  let state = 813729;
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }

  // Spread nuclei with a minimum separation, allowing dense and sparse patches.
  const nuclei = [];
  const candidate = new Vector3();
  const pole = new Vector3(-0.44, 0.30, 0.85).normalize();
  for (let i = 0; i < 78; i++) {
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

export function cellShellMesh() {
  const sites = shellCells();
  for (const site of sites) {
    site.edges = site.ordered.map(({ p }, i) => {
      const b = site.ordered[(i + 1) % site.ordered.length].p;
      const outward = new Vector2(b.y - p.y, p.x - b.x);
      return outward.divideScalar(outward.dot(p));
    });
  }
  const positions = [];
  const slopes = [];
  const profiles = [];
  const point = new Vector3();
  const gradient = new Vector3();
  const indices = tessellateCells(sites, 20, 7, 1, (site, x, y) => {
    const { n, tangent, bitangent, radius, seed, edges } = site;
    // Each supporting plane has value one at its polygon edge. A smooth
    // maximum rounds the corners and gives an analytic slope inside the cell.
    let sum = 0;
    let dx = 0;
    let dy = 0;
    for (const edge of edges) {
      const distance = Math.max(0, edge.x * x + edge.y * y);
      const weight = distance ** 5;
      sum += weight * distance;
      dx += weight * edge.x;
      dy += weight * edge.y;
    }
    const radial = sum ** (1/6);
    const derivative = radial > 0.00001 ? radial ** -5 : 0;
    dx *= derivative;
    dy *= derivative;
    // The dimple is round at its centre. The neighbouring cells only flatten
    // its shoulders, where the circular profile blends into the polygon.
    const length = Math.hypot(x,y);
    const circular = length/radius;
    const t = Math.max(0, Math.min(1, (radial-0.28)/0.67));
    const mix = t*t*(3-2*t);
    const polygonWeight = mix + (radial-circular)*6*t*(1-t)/0.67;
    const circleWeight = length ? (1-mix)/(radius*length) : 0;
    dx = polygonWeight*dx + circleWeight*x;
    dy = polygonWeight*dy + circleWeight*y;
    point.copy(n).addScaledVector(tangent, x).addScaledVector(bitangent, y);
    gradient.copy(tangent).multiplyScalar(dx).addScaledVector(bitangent, dy)
      .addScaledVector(n, -(x * dx + y * dy)).multiplyScalar(point.length());
    point.normalize();
    positions.push(point.x, point.y, point.z);
    slopes.push(gradient.x, gradient.y, gradient.z, radius);
    profiles.push(circular + (radial-circular)*mix, seed);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("aCellSlope", new BufferAttribute(new Float32Array(slopes), 4));
  geometry.setAttribute("aCellProfile", new BufferAttribute(new Float32Array(profiles), 2));
  geometry.setIndex(indices);
  return geometry;
}
