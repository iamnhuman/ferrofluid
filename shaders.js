import { sampleField } from "./surface-field.js";

const surfaceHeader = /* glsl */ `
  precision highp float;

  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  uniform mat3 normalMatrix;
  uniform float uTime;
  uniform float uGrip;
  uniform vec3 uMusic;
  uniform vec2 uMagnet;
  uniform float uLevel;
  uniform float uKick;
  uniform vec3 uResonance;
  uniform float uTravel;
  uniform float uMacro;

  in vec3 position;
  out vec3 vNormal;
  out float vCoverage;
  out vec4 vCell;
  out float vCollar;

  void surface(vec3 point, vec3 normal, float coverage) {
    vNormal = normalize(normalMatrix * normal);
    vCoverage = coverage;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
    vCell = vec4(0.0);
    vCollar = 0.0;
  }
` + sampleField;

const rippleField = /* glsl */ `
  uniform vec4 uRipples[4];

  float travellingWaves(vec2 point, float speed) {
    float height = 0.0;
    for (int i = 0; i < 4; i++) {
      vec4 wave = uRipples[i];
      float age = max(0.0, uTime - wave.z);
      float travel = length(point - wave.xy) - age * speed;
      float packet = exp(-4.9 * travel * travel - 1.65 * age);
      height += wave.w * packet * sin(travel * 9.4);
    }
    return height;
  }
`;

export const sphereVertex = surfaceHeader + /* glsl */ `
  uniform vec3 uFieldAxis;
  in vec2 aCell;
  in vec2 aSite;

  vec4 lattice(uvec4 k) {
    k ^= k >> 16u;
    k *= 2246822519u;
    k ^= k >> 13u;
    k *= 3266489917u;
    k ^= k >> 16u;
    return vec4(k >> 8u) * (1.0/16777215.0);
  }

  // Value and analytic spatial gradient of the drop's irregular skin. The
  // normal probes can reuse this differential without resampling the lattice.
  vec4 skinNoise(vec3 p, float frequency) {
    vec3 x = p*frequency + 31.73;
    ivec3 cell = ivec3(floor(x));
    uint key = uint(cell.x + 197*cell.y + 797*cell.z);
    uvec4 corners = key + uvec4(0,1,197,198);
    vec4 lo = lattice(corners), hi = lattice(corners + 797u);
    vec3 f = fract(x);
    vec3 blend = f*f*(3.0-2.0*f);
    vec4 z = mix(lo, hi, blend.z);
    vec2 row = mix(z.xz, z.yw, blend.x);
    vec4 dz = hi-lo;
    vec3 gradient = vec3(mix(z.y-z.x, z.w-z.z, blend.y), row.y-row.x,
                         mix(mix(dz.x,dz.y,blend.x), mix(dz.z,dz.w,blend.x), blend.y));
    return vec4(mix(row.x,row.y,blend.y)-0.5, gradient*6.0*f*(1.0-f)*frequency);
  }

  vec3 spherePoint(vec2 q, mat3 basis, vec3 needleAxis, float amplitude, mat2 turn, vec3 sampleAt, vec4 skin) {
    vec3 d = normalize(basis * vec3(q, 1.0));

    float swell = sin(dot(d, vec3(4.45, 3.0, -3.65)) + uTravel * 0.41);
    float fold = sin(dot(d, vec3(6.2, -5.5, 5.3)) - swell * 0.7 - uTravel * 0.37)
               * sin(dot(d, vec3(3.6, 7.4, 4.1)) + uTravel * 0.29);
    float ring = sin(dot(d, uFieldAxis) * 19.0 - uTravel * 2.15 - uResonance.z);
    float wake = fieldAt(d.xy * 0.92).x;
    float returnPole = max(0.0, -dot(d, uFieldAxis));
    float radius = 1.102 + 0.029*swell + (0.012 + 0.009*uMusic.y)*fold
                 + skin.x + dot(skin.yzw, d-sampleAt) + ring*(0.006*uMusic.y + 0.012*uKick)
                 + 0.12*pow(returnPole, 24.0);
    radius = radius * (1.0 + 0.10*uLevel + 0.05*uMusic.x) + 0.13*wake;

    // Long, full-sided needles grow from a rounded collar. A softened triangular
    // cross section gives each needle a distinct face in the strip light.
    vec2 local = q / aSite.y;
    float radial = length(local);
    vec2 cut = (turn * local) * vec2(0.86, 1.03 + 0.18*aSite.x);
    float plane = max(cut.x, -0.5*cut.x + 0.8660254*abs(cut.y));
    float blade = mix(length(cut), 1.13*plane, 0.46);
    float collar = 1.0 - smoothstep(0.76, 1.0, radial);
    float shaft = max(0.0, 1.0 - blade*(0.68 + 0.32*blade)) * collar;
    float h = amplitude * shaft;
    vec3 bend = basis[0]*(aSite.x - 0.5) + basis[1]*sin(aSite.x*34.0 + uTravel*0.51);
    float squeeze = 0.11*uResonance.x - 0.14*uKick;
    vec3 bulk = d * radius * vec3(1.025 - 0.50 * squeeze, 0.955 + squeeze, 1.0 - 0.35 * squeeze);
    bulk.x += 0.19 * d.y * d.y * uResonance.y;
    return bulk + needleAxis*h + bend*h*shaft*(0.032 + 0.028*uResonance.z);
  }

  void main() {
    vec3 site = position;
    vec3 up = abs(site.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 tangent = normalize(cross(up, site));
    mat3 basis = mat3(tangent, cross(site, tangent), site);
    vec2 local = fieldAt(site.xy);
    vec3 trail = vec3(-uFieldAxis.y, uFieldAxis.x, 0.0);
    vec3 axis = normalize(site + (0.66 + 0.28*uGrip)*uFieldAxis
                  + trail*(0.14*local.x + 0.13*uResonance.y + 0.13*(aSite.x-0.5)));
    float alignment = dot(site, uFieldAxis);
    float activation = smoothstep(0.60 - 0.07*uLevel - 0.09*uMusic.x - 0.10*uKick - 0.08*uGrip,
                                  0.82, alignment + 0.20*local.x);
    float seed = aSite.x;
    float height = 0.28 + 0.36*seed + 0.45*seed*seed + 1.52*pow(seed, 6.2);
    float response = 0.56 + 0.44*smoothstep(0.46,0.90,seed);
    float tension = 0.94 + response*(0.39*uGrip + 0.39*uLevel + 0.57*uMusic.x + 0.79*uKick + 0.16*uMusic.y);
    float flutter = 1.0 + (0.08 + 0.24*uResonance.z)*sin(uTravel*1.75 + seed*29.0 + alignment*4.7);
    float force = height*activation*tension*flutter * clamp(0.92 + 0.22*uResonance.x + 0.88*local.y, 0.70, 1.34);

    vec2 q = aCell;
    float angle = 6.2831853*seed + 0.25*uResonance.y;
    float c = cos(angle), s = sin(angle);
    mat2 turn = mat2(c,s,-s,c);
    vec3 sampleAt = normalize(basis*vec3(q, 1.0));
    vec4 skin = 0.136*skinNoise(sampleAt, 2.65) + 0.052*skinNoise(sampleAt, 5.47)
              + 0.014*skinNoise(sampleAt, 11.28);
    vec2 e = vec2(0.001, 0.0);
    vec3 point = spherePoint(q, basis, axis, force, turn, sampleAt, skin);
    vec3 dx = spherePoint(q+e, basis, axis, force, turn, sampleAt, skin) - spherePoint(q-e, basis, axis, force, turn, sampleAt, skin);
    vec3 dy = spherePoint(q+e.yx, basis, axis, force, turn, sampleAt, skin) - spherePoint(q-e.yx, basis, axis, force, turn, sampleAt, skin);
    surface(point, cross(dx, dy), 1.0);
    float r = length(q)/aSite.y;
    vCell.x = smoothstep(0.03, 0.36, force) * (1.0-smoothstep(0.64, 0.99, r));
    vCell.yzw = normalize(normalMatrix*axis);
    vCollar = smoothstep(0.025,0.18,force)*smoothstep(0.19,0.55,r)*(1.0-smoothstep(0.69,0.98,r));
  }
`;

export const edgeVertex = surfaceHeader + /* glsl */ `
  in vec3 normal;
  void main() {
    surface(position,normal,1.0);
    vCell = vec4(0.30, normalize(-modelViewMatrix[1].xyz));
  }
`;

// Height and radial derivative of the same magnetic meniscus used by the mesh
// and by the reflected rays. Poles are in pool space, relative to the magnet.
const peakProfile = /* glsl */ `
  uniform vec4 uPoles[7];

  vec2 meniscus(float r) {
    float tip = 1.0 / (1.0 + r*(5.8 + 4.1*r));
    float foot = 1.0 / (1.0 + r*(0.52 + 1.33*r));
    return vec2(0.64*tip + 0.36*foot,
      -0.64*tip*tip*(5.8 + 8.2*r) - 0.36*foot*foot*(0.52 + 2.66*r));
  }
`;

export const peakVertex = surfaceHeader + rippleField + peakProfile + /* glsl */ `
  uniform float uPeakWidth;
  uniform vec2 uCrest;
  out vec3 vPool;

  float swell(vec2 p) {
    vec2 world = p + uCrest;
    vec2 state = fieldAt(world*vec2(0.24, 0.30));
    float longWave = sin(1.82*world.y + 0.33*world.x - uTravel*0.56
                       + 0.78*sin(0.98*world.x + 0.35*world.y));
    float crossWave = sin(1.08*world.x - 1.19*world.y + uTravel*0.41);
    float envelope = 1.0/(1.0 + dot(p,p)*0.055);
    return 0.05 + envelope*(0.21 + (0.065+0.067*uLevel)*longWave + 0.031*crossWave)
           + 0.43*state.x + 0.81*state.y + 0.37*travellingWaves(world, 2.8);
  }

  void main() {
    vec2 a = position.xy;
    // Each moving pole has a column through its exact summit at every aspect ratio.
    float column = 4.0*a.x + 3.0;
    int left = clamp(int(floor(column)), 0, 5);
    float t = clamp(column-float(left), 0.0, 1.0);
    float eased = smoothstep(0.0, 1.0, t);
    vec2 row = mix(uPoles[left].xy, uPoles[left+1].xy, vec2(mix(t, eased, 0.67), eased));
    float outside = column - clamp(column, 0.0, 6.0);
    float margin = 0.33*(uPoles[left+1].x - uPoles[left].x);
    float x = row.x + margin*outside + (uPeakWidth-abs(row.x)-margin)*outside*outside*outside;
    float depth = max(9.0, 4.4/projectionMatrix[1][1] - 4.0);
    vec2 p = vec2(x, 2.40*a.y + depth*a.y*a.y*a.y + row.y*exp(-3.2*a.y*a.y));
    float h = swell(p);
    vec2 e = vec2(0.012, 0.0);
    vec2 slope = vec2(swell(p+e)-swell(p-e), swell(p+e.yx)-swell(p-e.yx))/(2.0*e.x);
    for (int i=0; i<7; i++) {
      vec4 pole = uPoles[i];
      vec2 delta = p - pole.xy;
      float r = sqrt(dot(delta, delta) + 0.000009);
      vec2 jet = meniscus(r/pole.w);
      h += pole.z*jet.x;
      float derivative = pole.z*jet.y/pole.w;
      float k = 6.1 + 0.55*float(i);
      float phase = k*r - uTravel*(0.79 + 0.062*float(i)) + 2.27*float(i);
      float falloff = exp(-1.02*r);
      float collar = 1.0 - exp(-4.0*r*r);
      float amplitude = (0.008 + 0.010*uMusic.y + 0.008*uKick)*pole.z;
      float wave = amplitude*falloff*sin(phase);
      h += wave*collar;
      derivative += amplitude*falloff*k*cos(phase)*collar
                  + wave*(8.0*r*(1.0-collar) - 1.02*collar);
      slope += derivative*delta/r;
    }
    vPool = vec3(p,h);
    float horizon = p.y + 0.26*sin((p.x+uCrest.x)*0.58-uTravel*0.15);
    surface(vec3(p+uCrest, h), vec3(-slope, 1.0), 1.0-smoothstep(2.25, 6.45, horizon));
  }
`;

export const cellsVertex = surfaceHeader + rippleField + /* glsl */ `
  uniform float uCellWidth;
  uniform vec2 uHand;
  uniform vec3 uCellDrag;  // Screen-space drag direction and pointer influence.
  in vec4 aCellSlope;    // Object-space gradient of the cell radius, then angular size.
  in vec2 aCellProfile;  // Centre-to-edge coordinate and a stable per-face seed.

  vec3 rotateAbout(vec3 p, vec3 axis, float c, float s) {
    return c*p + s*cross(axis, p) + (1.0-c)*axis*dot(axis, p);
  }

  void main() {
    vec3 d = normalize(position);
    mat3 rotation = mat3(normalize(normalMatrix[0]), normalize(normalMatrix[1]), normalize(normalMatrix[2]));
    vec3 view = rotation * d;
    vec2 projectionScale = vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
    float viewRadius = uCellWidth*length(modelViewMatrix[0].xyz);
    vec2 screen = (modelViewMatrix[3].xy + viewRadius*view.xy)*projectionScale;
    vec2 underMouse = (uHand/projectionScale-modelViewMatrix[3].xy)/viewRadius;
    float brushRadius = clamp(0.62/(max(projectionScale.x,projectionScale.y)*viewRadius),0.26,0.59);
    float falloff = 1.0/(brushRadius*brushRadius);
    vec2 fieldUV = mix(view.xy, 0.73*screen, uCellDrag.z);
    vec2 state = fieldAt(fieldUV);
    vec2 e = vec2(2.0 / 112.0, 0.0);
    vec2 waterSlope = vec2(fieldAt(fieldUV + e).x - fieldAt(fieldUV - e).x,
                           fieldAt(fieldUV + e.yx).x - fieldAt(fieldUV - e.yx).x) / (2.0 * e.x);
    waterSlope *= mix(vec2(1.0),0.73*viewRadius*projectionScale,uCellDrag.z);

    vec3 longAxis = vec3(2.3, -1.7, 2.6);
    vec3 crossAxis = vec3(-3.1, 2.3, 1.6);
    float roll = dot(d, longAxis) + uTravel * 0.22;
    float crossRoll = dot(d, crossAxis) - uTravel * 0.16;
    float wave = travellingWaves(view.xy * uCellWidth, 2.28);
    float body = 1.0 + 0.044*sin(roll) + 0.029*sin(crossRoll) + 0.078*state.x + 0.043*wave;
    vec3 gradient = 0.044*cos(roll)*longAxis + 0.029*cos(crossRoll)*crossAxis
                  + transpose(rotation) * vec3(0.078*waterSlope, 0.0);

    float seed = aCellProfile.y;
    float pole = smoothstep(-0.18, 0.94, dot(view, normalize(vec3(uMagnet, 0.72))));
    vec2 delta = view.xy - underMouse;
    float contact = exp(-dot(delta,delta)*falloff)*smoothstep(-0.03,0.45,view.z);
    pole = mix(pole,contact,uCellDrag.z);
    float patchField = 0.51 * dot(d, normalize(vec3(-0.46, 0.54, 0.82)))
                     + 0.35 * pole + 0.16 * sin(crossRoll + 0.42*sin(roll)) + 0.14 * state.x;
    float cluster = smoothstep(-0.20, 0.58, patchField);
    float pressure = (0.22*uMusic.x + 0.23*uKick + 0.28*uGrip + 0.18*uCellDrag.z) * pole;
    float breath = dot(uMusic, vec3(0.16*seed, 0.13*(1.0-seed), 0.08))
                 * sin(uTravel * (0.64+0.25*seed) + 6.283*seed) + 0.10*state.x;
    float original = min(1.0, aCellProfile.x);
    float r = original + breath*original*(1.0-original);
    float t = clamp((r-0.10)/0.90, 0.0, 1.0);
    float cap = 1.0 - t*t*(3.0-2.0*t);
    float capSlope = -6.0*t*(1.0-t)/0.90;
    float hollow = (0.23 + 0.13*seed + 0.12*pressure) * exp(-9.0*r*r);
    float profile = cap*(1.0-hollow);
    float slope = (capSlope*(1.0-hollow) + cap*18.0*r*hollow) * (1.0 + breath*(1.0-2.0*original));
    float thickness = aCellSlope.w * (0.28 + 0.20*seed + pressure + 0.15*uLevel
                                     + 0.16*uResonance.z*(0.5+0.5*sin(40.0*seed)))
                                     * (0.42 + 0.58*cluster);
    float radius = body + thickness*profile;
    gradient += thickness*slope*aCellSlope.xyz;
    gradient -= d*dot(d, gradient);
    vec3 shape = vec3(1.04 + 0.045*uKick, 0.96 + 0.065*uResonance.x, 0.99 - 0.025*uResonance.x);
    vec3 p = d*radius;
    vec3 normal = d-gradient/radius;
    // Differential rotation transports neighbouring faces together. Its
    // inverse-transpose also moves the reflected cards across the liquid.
    vec3 axis = normalize(vec3(0.34 + 0.28*uMagnet.x, 0.91, 0.21 + 0.16*uMagnet.y));
    float strain = 0.32*uResonance.y + 0.23*uKick + 0.26*uGrip + 0.12*uMusic.y*sin(0.47*uTravel);
    float latitude = 2.35*dot(p, axis) + 0.23*uTravel;
    float twist = strain*sin(latitude);
    normal -= axis * (2.35*strain*cos(latitude)*dot(cross(axis,p), normal));
    float c = cos(twist), s = sin(twist);
    p = rotation*(rotateAbout(p,axis,c,s)*shape);
    normal = rotation*(rotateAbout(normal,axis,c,s)/shape);
    // A moving magnetic patch shears the near surface. Transport its normal
    // with the inverse transpose of that same shear so highlights follow it.
    delta = p.xy - underMouse;
    float field = exp(-dot(delta,delta)*falloff)*uCellDrag.z;
    float tFront = clamp((p.z+0.03)/0.48,0.0,1.0);
    float influence = field*tFront*tFront*(3.0-2.0*tFront);
    vec3 grad = vec3(-2.0*falloff*influence*delta, field*(6.0/0.48)*tFront*(1.0-tFront));
    vec3 shift = vec3(0.15*uCellDrag.xy, 0.048 + 0.082*uGrip + 0.030*length(uCellDrag.xy));
    normal -= grad * (dot(shift,normal)/max(0.35,1.0+dot(grad,shift)));
    p += shift*influence;
    surface(transpose(rotation)*p*uCellWidth, transpose(rotation)*normal, 1.0);
    vCell = vec4(r, seed, view.z, cluster);
  }
`;

// The film is monochrome. Three linear exposure ranges fit in RGB8 and remain
// additive through alpha blending, MSAA resolves, and mipmap filtering.
const filmEncoding = /* glsl */ `
  const vec3 filmRanges = vec3(0.0625, 0.9375, 7.0);

  vec3 exposeFilm(float light) {
    return clamp((vec3(light) - vec3(0.0, 0.0625, 1.0))/filmRanges, 0.0, 1.0);
  }

  float displayFilm(vec3 film) {
    float light = max(0.0, dot(film, filmRanges));
    if (light > 0.66) light = 1.0 - 0.34*exp((0.66-light)/0.34);
    return light < 0.0031308 ? 12.92*light : 1.055*pow(light, 1.0/2.4)-0.055;
  }
`;

const studioLight = filmEncoding + /* glsl */ `
  float softbox(vec3 ray, vec3 axis, vec2 size) {
    vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), axis));
    vec3 up = cross(axis, side);
    float towards = dot(ray, axis);
    vec2 q = vec2(dot(ray, side), dot(ray, up)) / max(towards, 0.1) / size;
    return exp(-dot(q, q)) * smoothstep(0.0, 0.21, towards);
  }

  // A strip with a broad penumbra and a much brighter, narrow centre.
  // The centre stays attached to the reflected light as the surface rolls.
  float stripCore(float reflection) {
    float r2 = reflection*reflection;
    return r2*r2;
  }
`;

export const liquidFragment = /* glsl */ `
  precision highp float;
  uniform float uCloseup;
  uniform float uMacro;
  in vec3 vNormal;
  in vec4 vCell;
  in float vCollar;
  out vec4 outColor;
` + studioLight + /* glsl */ `

  float cellRadiance(vec3 n, vec3 ray) {
    float r = vCell.x;
    float seed = vCell.y;
    float face = smoothstep(-0.08, 0.76, vCell.z);
    float macro = smoothstep(0.31, 0.82, uMacro);
    float side = smoothstep(-0.90, 0.78, ray.y - 0.52*ray.x);
    float tint = 0.08 + 0.92*smoothstep(0.06, 0.87, seed);

    // Broad studio diffusion catches the shoulders of a face. Its centre
    // reflects the black opening in the lighting rig, and the seam stays wet.
    float band = (r - (0.64 + 0.07*(seed-0.5))) / (0.36 - 0.07*macro);
    float shoulder = exp(-band*band) * smoothstep(0.085, 0.51, r) * (1.0 - smoothstep(0.78, 1.02, r));
    float scrim = softbox(ray, normalize(vec3(-0.41, 0.55, 0.73)), vec2(0.71, 0.35));
    float grey = shoulder * tint * (0.20 + 0.80*face) * (0.23 + 0.77*side);
    float diffusion = grey * (0.39 + 0.16*scrim) * (1.0 - 0.67*macro) * (0.11 + 0.89*vCell.w);
    float light = diffusion / (1.0 + 1.25*diffusion);
    light += 0.28*shoulder*tint*face*vCell.w*stripCore(scrim);
    // A smaller white card catches a few of the curved faces as the mass rolls.
    float card = softbox(ray, normalize(vec3(-0.34,0.32,0.88)), vec2(0.49,0.33));
    float litWall = shoulder*face*smoothstep(0.49,0.90,seed)*(0.16+0.84*vCell.w);
    light += litWall*(0.19*card + 1.21*stripCore(card))*(1.0-0.42*macro);
    float seam = smoothstep(0.74, 0.95, r);
    float slit = softbox(ray, normalize(vec3(0.81, 0.31, -0.46)), vec2(0.23, 0.039))
               + softbox(ray, normalize(vec3(-0.68, 0.64, -0.36)), vec2(0.038, 0.20));
    light += seam*(0.34*slit + 1.9*stripCore(slit));
    float crease = (r-0.92)/(0.017 + fwidth(r));
    float seamCard = softbox(ray, normalize(vec3(-0.59, 0.46, 0.67)), vec2(0.34, 0.074))
                   + 0.68*softbox(ray, normalize(vec3(0.52, -0.19, 0.83)), vec2(0.062, 0.26));
    light += exp(-crease*crease)*(0.60*seamCard + 2.5*stripCore(seamCard));
    float rim = pow(1.0 - clamp(n.z, 0.0, 1.0), 3.8);
    light += rim * (0.018 + 0.28*softbox(ray, normalize(vec3(-0.46, 0.36, -0.81)), vec2(1.20, 0.39)));

    // Limit the crown glint to one small reflection per cup, including when
    // a face turns away or its projected size drops below a pixel.
    float footprint = max(0.0001, fwidth(r));
    float width = 0.015 + footprint;
    float pin = exp(-r*r/(width*width)) * (0.015*0.015)/(width*width);
    float crown = softbox(ray, normalize(vec3(-0.10, 0.15, 0.98)), vec2(0.72, 0.67));
    light += pin * face * (0.08 + 2.7*crown);
    return 0.0010 + light;
  }

  void main() {
    vec3 n = normalize(vNormal);
    vec3 ray = reflect(vec3(0.0, 0.0, -1.0), n);
    if (uCloseup > 0.5) {
      outColor = vec4(exposeFilm(cellRadiance(n, ray)), 1.0);
      return;
    }
    float blade = vCell.x;
    float fresnel = 0.085 + 0.82*pow(1.0-clamp(n.z, 0.0, 1.0), 4.1);
    vec3 top = normalize(vec3(-0.28, 0.81, -0.51));
    float ceiling = softbox(ray, top, vec2(1.25, 0.65));
    float edge = softbox(ray, top, vec2(0.82, 0.064));
    // One long white card on the camera side lights the flat side of a needle.
    // Black flags leave the opposite face and the belly of the drop in shadow.
    vec3 card = normalize(vec3(0.51, 0.34, 0.79));
    float key = softbox(ray, card, vec2(0.46, 0.79));
    float core = softbox(ray, card, vec2(0.19, 0.69));
    float shoulder = pow(max(0.0, dot(n, normalize(vec3(-0.44, 0.80, 0.39)))), 6.0);
    // The long side of the card appears as a continuous line on a shaft.
    // Project its half-vector onto the cross section to follow a tilting needle.
    vec3 axis = normalize(vCell.yzw);
    vec3 halfVector = normalize(normalize(vec3(-0.48,0.68,0.58)) + vec3(0.0,0.0,1.0));
    vec3 across = halfVector - axis*dot(axis,halfVector);
    float span = length(across);
    float cosArc = max(0.0, dot(n, across)/max(span,0.001));
    float glint = blade*smoothstep(0.42,0.88,span)*(0.057*pow(cosArc,17.0) + 1.12*pow(cosArc,75.0));
    float topLight = fresnel*(0.29*ceiling + (0.13+0.26*blade)*edge + 2.0*stripCore(edge));
    float needleLight = (0.032+0.58*blade)*(0.27*key + 0.54*core + 2.12*stripCore(core));
    float collarCard = softbox(ray, normalize(vec3(-0.37,0.56,0.74)), vec2(0.63,0.19));
    float collarLight = vCollar*(0.36*collarCard + 1.31*stripCore(collarCard));
    float ink = 0.0012 + topLight + needleLight + collarLight + glint + (0.039+0.054*blade)*shoulder;
    outColor = vec4(exposeFilm(ink), 1.0);
  }
`;

export const waterFragment = /* glsl */ `
  precision highp float;
  uniform mat3 normalMatrix;
  uniform vec2 uCrest;
  uniform vec3 uMusic;
  uniform float uTravel;
  in vec3 vPool;
  in vec3 vNormal;
  in float vCoverage;
  out vec4 outColor;
` + peakProfile + studioLight + /* glsl */ `
  // Slope of a band-limited capillary wave. Waves below a screen pixel
  // disappear gradually, especially on the far side of the pool.
  vec2 capillary(vec2 k, float phase, float amplitude) {
    float filterWidth = fwidth(phase);
    return k*(amplitude*cos(phase)*(1.0-smoothstep(0.60, 2.75, filterWidth)));
  }

  float reflectedStrip(vec3 origin, vec3 ray, float height, vec2 center, vec2 width) {
    float travel = (height-origin.z)/max(0.04,ray.z);
    vec2 uv = (origin.xy+travel*ray.xy-center)/width;
    return exp(-uv.y*uv.y)*exp(-0.38*uv.x*uv.x) * smoothstep(0.04,0.16,ray.z);
  }

  float reflectedPoles(vec3 p, vec3 ray) {
    float horizontal = max(0.001, length(ray.xy));
    vec2 along = ray.xy/horizontal;
    float elevation = ray.z/horizontal;
    float shadow = 0.0;
    for (int i=0; i<7; i++) {
      vec4 pole = uPoles[i];
      vec2 offset = pole.xy-p.xy;
      float distanceAlong = dot(offset, along);
      float across = abs(offset.x*along.y - offset.y*along.x);
      float column = 0.23 + pole.z*meniscus(across/pole.w).x;
      float rayHeight = p.z + distanceAlong*elevation;
      float penumbra = 0.12 + 0.063*max(0.0, distanceAlong);
      float inside = smoothstep(-penumbra, penumbra, column-rayHeight);
      shadow = max(shadow, inside*smoothstep(0.07, 0.34, distanceAlong));
    }
    return shadow * smoothstep(0.005, 0.12, ray.z);
  }

  void main() {
    vec2 p = vPool.xy + uCrest;
    vec2 k1 = vec2(0.69, 8.9), k2 = vec2(-2.47, 13.4), k3 = vec2(6.7, 20.1);
    float bend = sin(dot(p,vec2(0.72,0.86)) - 0.27*uTravel);
    float fine = 0.25 + 0.75*smoothstep(-3.2,-0.55,p.y);
    vec2 slopes = capillary(k1, dot(k1,p) + 1.15*bend - 1.78*uTravel, 0.0029 + 0.0027*uMusic.y)
                + fine*capillary(k2, dot(k2,p) - 1.53*bend - 2.34*uTravel, 0.0011 + 0.0015*uMusic.z)
                + fine*capillary(k3, dot(k3,p) + 2.11*bend + 3.38*uTravel, 0.0004 + 0.0008*uMusic.z);
    vec3 localN = normalize(transpose(normalMatrix)*normalize(vNormal));
    localN = normalize(localN - vec3(slopes*localN.z*smoothstep(0.15,0.80,localN.z), 0.0));
    vec3 n = normalize(normalMatrix*localN);
    vec3 ray = reflect(vec3(0.0,0.0,-1.0), n);
    vec3 localRay = transpose(normalMatrix)*ray;
    float occlusion = reflectedPoles(vPool, localRay)*smoothstep(0.30, 0.90, localN.z);
    float fresnel = 0.057 + 0.91*pow(1.0-clamp(n.z,0.0,1.0), 4.65);

    vec3 sky = normalize(vec3(-0.23,0.77,-0.59));
    float canopy = softbox(ray, sky, vec2(1.10,0.42));
    float strip = softbox(ray, normalize(vec3(-0.12,0.71,-0.70)), vec2(1.32,0.072));
    float window = softbox(ray, normalize(vec3(0.54,0.38,0.75)), vec2(0.30,0.64));
    float flag = softbox(ray, normalize(vec3(0.08,0.44,-0.89)), vec2(0.91,0.17));
    float studio = (0.014 + 0.55*canopy + 0.25*strip + 0.80*window
                   + 2.15*stripCore(strip) + 4.35*stripCore(window)) * (1.0 - 0.92*flag);
    // The near side sees the black studio floor and the reflections of two
    // finite strip lights. Their apparent widths shrink with viewing distance.
    vec3 origin = vec3(p,vPool.z);
    float longStrip = reflectedStrip(origin,localRay,2.65,vec2(-0.9,5.85),vec2(4.3,0.50));
    float edgeStrip = reflectedStrip(origin,localRay,3.32,vec2(1.5,1.70),vec2(2.6,0.22));
    float poolLight = 0.004 + 0.018*canopy*canopy + 0.22*longStrip + 0.21*edgeStrip
                    + 1.30*stripCore(longStrip) + 2.60*stripCore(edgeStrip);
    float foreground = smoothstep(-0.20, 2.65, -p.y)*smoothstep(0.57,0.95,localN.z);
    studio = mix(studio, poolLight, foreground);
    float reflected = mix(studio, 0.002 + 0.024*strip, 0.86*occlusion);
    float ink = 0.0006 + fresnel*reflected + 0.0008*max(n.y,0.0);
    outColor = vec4(exposeFilm(ink), vCoverage);
  }
`;

export const studioVertex = /* glsl */ `
  precision highp float;
  in vec3 position;
  out vec2 vScreen;
  void main() {
    vScreen = position.xy;
    gl_Position = vec4(position.xy, 0.98, 1.0);
  }
`;

export const studioFragment = /* glsl */ `
  precision highp float;
  uniform float uStudio;
  in vec2 vScreen;
  out vec4 outColor;
` + filmEncoding + /* glsl */ `
  void main() {
    vec2 p = vScreen * vec2(0.83, 0.73) - vec2(-0.06, 0.14);
    float vignette = dot(p, p);
    float cloud = exp(-vignette * 1.68);
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float glow = mix(0.017 + 0.033 * cloud, 0.619 + 0.090 * cloud, uStudio);
    float grey = glow + (noise - 0.5) * 0.0037;
    float light = grey < 0.04045 ? grey/12.92 : pow((grey+0.055)/1.055, 2.4);
    // Alpha is silhouette coverage for the lens. The studio is always visible.
    outColor = vec4(exposeFilm(light), 0.0);
  }
`;

export const lensFragment = /* glsl */ `
  precision highp float;
  uniform highp sampler2D uPicture;
  uniform highp sampler2D uDepth;
  uniform vec2 uPixel;
  uniform float uFocus;
  uniform float uAperture;
  uniform bool uSoftenSilhouette;
  in vec2 vScreen;
  out vec4 outColor;
` + filmEncoding + /* glsl */ `

  const vec2 pupil[10] = vec2[10](
    vec2(-0.41, -0.12), vec2(0.44, 0.15), vec2(0.17, -0.55), vec2(-0.16, 0.57),
    vec2(-0.73, 0.44), vec2(0.77, -0.35), vec2(-0.62, -0.72), vec2(0.59, 0.70),
    vec2(0.98, 0.09), vec2(-0.22, 0.94)
  );

  float circleOfConfusion(float depth, vec2 uv) {
    float z = 16.9 - 54.9 * depth;
    if (uSoftenSilhouette) {
      float focusPlane = uFocus + dot(uv-0.5, vec2(-1.15,0.39));
      float offset = z-focusPlane;
      float miss = max(0.0, abs(offset)-0.15);
      float falloff = mix(14.8, 12.6, smoothstep(-0.25,0.25,offset));
      return 0.42 + uAperture*min(20.0, falloff*miss);
    }
    float defocus = depth < 0.999 ? min(1.45, abs(z - uFocus)) : 0.16;
    return (0.34 + 6.6 * defocus) * uAperture + 1.6*uAperture*uAperture*uAperture;
  }

  // Continue the foreground focus distance just outside its silhouette. Both
  // sides of a soft edge then use the same aperture, including on a thin tip.
  // The studio has zero coverage, so empty background costs one mip lookup.
  float silhouetteRadius(vec2 uv, vec2 filmPixel) {
    float radius = 0.42 + 20.0*uAperture;
    float lod = log2(max(1.0, 2.0*radius*filmPixel.y/uPixel.y));
    if (textureLod(uPicture,uv,lod).a < 0.001) return 0.0;
    const vec2 compass[8] = vec2[8](vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1),
      vec2(0.707,0.707),vec2(-0.707,0.707),vec2(0.707,-0.707),vec2(-0.707,-0.707));
    float sum = 0.0, weight = 0.0;
    for (int ring=0; ring<3; ring++) {
      float span = radius*(ring==0 ? 0.09 : ring==1 ? 0.34 : 0.71);
      for (int i=0; i<8; i++) {
        vec2 at = uv + compass[i]*span*filmPixel;
        float depth = texture(uDepth,at).x;
        if (depth < 0.999) {
          float local = circleOfConfusion(depth,at);
          float w = smoothstep(span-1.25,span+0.75,local)/(0.85+span*span);
          sum += w*local;
          weight += w;
        }
      }
    }
    return sum/max(weight,0.00001);
  }

  void main() {
    vec2 uv = 0.5 + 0.5 * vScreen;
    float depth = texture(uDepth, uv).x;
    vec2 filmPixel = vec2(uPixel.x/uPixel.y,1.0)/900.0;
    float blur = uSoftenSilhouette && depth >= 0.999
               ? silhouetteRadius(uv,filmPixel) : circleOfConfusion(depth,uv);
    if (blur <= 0.0) {
      outColor = vec4(vec3(displayFilm(texture(uPicture,uv).rgb)),1.0);
      return;
    }
    vec2 radius = filmPixel*blur;
    // Prefilter a tap's footprint so a small out-of-focus highlight becomes
    // one soft spot rather than a visible copy at each aperture sample.
    float footprint = uSoftenSilhouette ? 0.63 : 0.49;
    float lod = log2(max(1.0, footprint*radius.y/uPixel.y));
    vec3 light = textureLod(uPicture, uv, lod).rgb * 2.0;
    float halo = 0.0;

    for (int i = 0; i < 10; i++) {
      vec2 tap = pupil[i];
      light += textureLod(uPicture, uv + tap * radius, lod).rgb;
      vec2 bloomRadius = vec2(uPixel.x / uPixel.y, 1.0) * (3.8 / 900.0);
      halo += texture(uPicture, uv + bloomRadius * tap).b;
    }

    vec3 film = light/12.0;
    film.b += 0.007*halo;
    outColor = vec4(vec3(displayFilm(film)), 1.0);
  }
`;
