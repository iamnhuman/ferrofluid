import { CELL_COUNT, CELL_TRIANGLE_SPAN } from "./geometry.js";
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
  uniform bool uHD;

  in vec3 position;
  out vec3 vNormal;
  out float vCoverage;
  out vec3 vSurface;
  out vec3 vEyeRay;

  void surface(vec3 point, vec3 normal, float coverage) {
    vNormal = normalize(normalMatrix * normal);
    vCoverage = coverage;
    vec4 view = modelViewMatrix * vec4(point, 1.0);
    gl_Position = projectionMatrix * view;
    vEyeRay = view.xyz;
    vSurface = mat3(modelViewMatrix)*point;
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

// Height and tangent-plane gradient of the same needle in both shader stages.
const needleSection = /* glsl */ `
  vec3 needleProfile(vec2 q, vec2 spin, float seed) {
    float radius = length(q);
    if (radius >= 1.0) return vec3(0.0);
    vec2 outward = q/max(radius,0.00001);
    float r = radius;
    vec2 gradient = outward;
    if (radius < 0.84) {
      mat2 turn = mat2(spin.x,spin.y,-spin.y,spin.x);
      vec2 stretch = vec2(0.72,1.02+0.41*seed);
      vec2 cut = (turn*q)*stretch;
      float m = sqrt(dot(cut,cut)+0.00004);
      vec2 u = cut/m;
      float faces = u.x*(u.x*u.x-3.0*u.y*u.y);
      vec2 dFaces = 3.0*vec2(u.x*u.x-u.y*u.y,-2.0*u.x*u.y);
      dFaces = (dFaces-u*dot(u,dFaces))/m;
      vec2 bevel = sqrt(cut*cut+0.0009);
      float weight = 0.30+0.35*seed;
      float facet = mix(m-0.0063,0.83*(bevel.x+bevel.y-0.06),weight);
      vec2 dFacet = mix(u,0.83*cut/bevel,weight);
      float faceRadius = facet*(1.0+0.10*faces);
      vec2 faceGradient = transpose(turn)*(stretch*(dFacet*(1.0+0.10*faces)+0.10*facet*dFaces));
      float t = clamp((radius-0.50)/0.34,0.0,1.0);
      float blend = t*t*(3.0-2.0*t);
      r = mix(faceRadius,radius,blend);
      gradient = mix(faceGradient,outward,blend) + outward*((radius-faceRadius)*6.0*t*(1.0-t)/0.34);
    }
    // At the foot the height, slope and curvature all join the liquid skin.
    float h = max(0.0,1.0-r);
    float denominator = 0.036+h*(0.170+0.794*h);
    float scale = h*h/denominator;
    return vec3(h*scale,-gradient*scale*(0.108+h*(0.340+0.794*h))/denominator);
  }
`;

export const sphereVertex = surfaceHeader + needleSection + /* glsl */ `
  uniform vec3 uFieldAxis;
  uniform vec4 uPointerPole;  // Bearing and reach of the cursor field, and its strength.
  uniform float uRadialField; // Persists through gaps between notes.
  uniform vec4 uBursts[2];   // Camera-space poles and their onset/release envelopes.
  in vec3 aCell;  // Tangent-plane coordinates and height.
  in vec3 aSite;  // Seed, foot radius, and radial reach during playback.
  out vec2 vNeedleUV;
  flat out vec4 vNeedle;  // Face orientation, seed and extension of this site.
  out vec3 vSlopeX;
  out vec3 vSlopeY;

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

  // Return both the drop radius and its derivative along the unit sphere.
  vec4 dropRadius(vec3 d) {
    vec3 ka = vec3(4.45,3.0,-3.65), kb = vec3(4.6,-3.4,3.8);
    float a = dot(d,ka) + 0.41*uTravel, b = dot(d,kb) - 0.28*uTravel;
    vec4 skin = 0.115*skinNoise(d,2.45) + 0.036*skinNoise(d,4.9) + 0.008*skinNoise(d,9.8);
    if (uHD) skin += 0.0025*skinNoise(d,16.8);
    vec3 side = normalize(vec3(-uFieldAxis.y,uFieldAxis.x,0.19) - 0.72*uFieldAxis);
    float heel = max(0.0,dot(d,side)), back = max(0.0,-dot(d,uFieldAxis));
    float radius = 1.105 + skin.x + 0.031*sin(a) + 0.019*cos(b)
                 + 0.105*pow(heel,18.0) + 0.053*pow(back,13.0);
    vec3 slope = skin.yzw + 0.031*cos(a)*ka - 0.019*sin(b)*kb
               + 1.89*pow(heel,17.0)*side - 0.689*pow(back,12.0)*uFieldAxis;
    vec2 uv = d.xy*0.92, e = vec2(2.0/112.0,0.0);
    vec2 waterSlope = vec2(fieldAt(uv+e).x-fieldAt(uv-e).x, fieldAt(uv+e.yx).x-fieldAt(uv-e.yx).x);
    float swell = 0.99 + 0.043*uLevel + 0.021*uMusic.x;
    return vec4(radius*swell + 0.13*fieldAt(uv).x, slope*swell + vec3(waterSlope*(0.13*0.92/(2.0*e.x)),0.0));
  }

  void main() {
    vec3 site = position;
    vec3 up = abs(site.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 tangent = normalize(cross(up, site));
    mat3 basis = mat3(tangent, cross(site, tangent), site);
    vec2 local = fieldAt(site.xy);
    vec3 trail = vec3(-uFieldAxis.y, uFieldAxis.x, 0.0);
    float alignment = dot(site, uFieldAxis);
    float seed = aSite.x;
    vec3 fan = site - alignment*uFieldAxis;
    vec3 crownAxis = normalize((0.80+0.20*alignment+0.09*uGrip)*uFieldAxis
                + (1.28+0.22*seed)*fan + trail*(0.12*local.x+0.12*uResonance.y+0.15*(seed-0.5)));
    float activation = smoothstep(0.59-0.055*uLevel-0.055*uMusic.x-0.055*uKick-0.035*uGrip,
                                  0.81, alignment+0.16*local.x);
    float height = aCell.z;
    float response = 0.56 + 0.44*smoothstep(0.46,0.90,seed);
    float tension = 0.94 + response*(0.39*uGrip + 0.39*uLevel + 0.57*uMusic.x + 0.79*uKick + 0.16*uMusic.y);
    float flutter = 1.0 + (0.08 + 0.24*uResonance.z)*sin(uTravel*1.75 + seed*29.0 + alignment*4.7);
    float crown = height*activation*tension*flutter * clamp(0.92 + 0.22*uResonance.x + 0.88*local.y, 0.70, 1.34);

    // Timbre changes the stroke within each patch. Only the two consecutive
    // note envelopes can open needles, even when the whole spectrum is loud.
    vec3 latitudes = vec3(dot(site,vec3(0.89,0.34,-0.30)), dot(site,vec3(-0.21,0.93,0.30)),
                          dot(site,vec3(0.34,-0.24,0.91)));
    vec3 lobes = smoothstep(vec3(0.20),vec3(0.91),abs(latitudes));
    vec3 pulses = 0.64 + 0.36*sin(5.4*latitudes + uTravel*vec3(0.82,-1.36,1.91) + seed*2.3);
    float sound = uRadialField;
    vec3 bands = vec3(uMusic.x+0.84*uKick, 1.34*uMusic.y, 1.65*uMusic.z+0.48*max(0.0,uResonance.z));
    vec3 weights = 0.16+lobes*lobes;
    float bandPressure = dot(bands*pulses,weights)/dot(weights,vec3(1.0));
    vec3 viewSite = normalize(normalMatrix*site);
    float localPressure = 0.0;
    for (int i=0; i<2; i++) {
      float front = dot(viewSite,uBursts[i].xyz);
      float pressure = uBursts[i].w;
      localPressure += pressure*smoothstep(0.69-0.28*pressure+0.10*(seed-0.5),0.95,front);
    }
    float stroke = sound*localPressure*(1.08+0.40*uLevel+0.82*bandPressure+0.58*uKick
                                +0.23*clamp(uResonance.x,-0.5,1.0));
    float radial = aSite.z*stroke;
    vec3 radialAxis = normalize(site + 0.15*uMusic.y*basis[0]*pulses.y + 0.20*uMusic.z*basis[1]*pulses.z);

    float squeeze = 0.055*uResonance.x-0.084*uKick;
    vec3 shape = vec3(1.035-0.50*squeeze,0.97+squeeze,1.0-0.35*squeeze);
    vec3 pole = normalize(uPointerPole.xyz);
    float toward = dot(site,pole);
    vec3 across = site - pole*toward;
    float nearHand = uPointerPole.w*smoothstep(0.44+0.10*sound,0.85,toward);
    // Roots share a field bearing but keep their transverse normals. The
    // longest blades frame a fan of shorter tips even over the front face.
    vec3 handAxis = normalize((0.84+0.16*toward+0.10*uGrip)*pole + (1.15+0.30*seed)*across);
    float extension = length(uPointerPole.xyz) + 0.17*uGrip;
    float reach = extension*(0.09+max(0.77*height,0.97*aSite.z)+0.32*max(0.0,height-0.90));
    float crownWeight = (1.0-uPointerPole.w)*(1.0-sound*(uBursts[0].w+uBursts[1].w));
    vec3 displacement = crownAxis*crown*crownWeight + handAxis*reach*nearHand;
    displacement += radialAxis*radial*(1.0-0.50*nearHand);
    float force = length(displacement);
    vec2 q = aCell.xy;
    float inverseLength = inversesqrt(1.0+dot(q,q));
    vec3 d = (basis*vec3(q,1.0))*inverseLength;
    vec3 dqX = (basis[0]-d*dot(d,basis[0]))*inverseLength;
    vec3 dqY = (basis[1]-d*dot(d,basis[1]))*inverseLength;
    vec4 drop = dropRadius(d);
    vec3 skin = d*drop.x*shape;
    vec3 dx = (dqX*drop.x+d*dot(drop.yzw,dqX))*shape;
    vec3 dy = (dqY*drop.x+d*dot(drop.yzw,dqY))*shape;
    skin.x += 0.15*d.y*d.y*uResonance.y;
    dx.x += 0.30*d.y*dqX.y*uResonance.y;
    dy.x += 0.30*d.y*dqY.y*uResonance.y;
    vec3 skinNormal = cross(dx,dy);
    vNeedleUV = q/aSite.y;
    float angle = 6.2831853*seed + 0.25*uResonance.y;
    vNeedle = vec4(cos(angle),sin(angle),seed,force);
    if (force < 0.00001) {
      vSlopeX = vec3(0.0);
      vSlopeY = vec3(0.0);
      surface(skin,skinNormal,1.0);
      return;
    }
    vec3 axis = displacement/force;
    float shaft = needleProfile(vNeedleUV,vNeedle.xy,seed).x;
    vec3 bend = (basis[0]*(seed-0.5) + basis[1]*sin(34.0*seed+0.51*uTravel))*(0.036+0.024*uResonance.z);
    float foot = 1.0-shaft;
    vec3 shoulder = 0.25*(site-axis);
    vec3 offset = shaft*(axis+bend*shaft) + shoulder*(1.0-foot*foot*foot*foot);
    surface(skin+force*offset,skinNormal,1.0);

    // The cross product of the deformed tangents is linear in the two
    // profile slopes. Carry its smooth basis and evaluate the slopes per pixel.
    vec3 lift = force*(axis+2.0*bend*shaft+4.0*foot*foot*foot*shoulder);
    float scale = 1.0/(aSite.y*length(normalMatrix*skinNormal));
    vSlopeX = (normalMatrix*cross(lift,dy))*scale;
    vSlopeY = (normalMatrix*cross(dx,lift))*scale;
  }
`;

// Height and radial derivative of the same magnetic meniscus used by the mesh
// and by the reflected rays. Poles are in pool space, relative to the magnet.
const peakProfile = /* glsl */ `
  uniform vec4 uPoles[7];
  uniform vec2 uPoleLean[7];
  uniform float uWaterMotion;

  vec2 meniscus(float r) {
    float tip = 1.0 / (1.0 + r*(5.8 + 4.1*r));
    float foot = 1.0 / (1.0 + r*(0.52 + 1.33*r));
    return vec2(0.64*tip + 0.36*foot,
      -0.64*tip*tip*(5.8 + 8.2*r) - 0.36*foot*foot*(0.52 + 2.66*r));
  }

  // The smaller meniscus sits on the flank of the same moving magnet.
  vec4 flankPole(int i, vec4 pole) {
    const vec2 directions[7] = vec2[7](
      vec2(0.887,0.462),vec2(-0.966,0.259),vec2(0.538,-0.843),vec2(0.173,0.985),
      vec2(-0.793,-0.609),vec2(0.996,-0.087),vec2(-0.677,0.736));
    vec2 direction = directions[i];
    vec2 offset = direction*vec2(1.08,0.89)*pole.w;
    return vec4(pole.xy+offset, pole.z*(0.34+0.10*direction.y), pole.w*0.48);
  }

  // Return height and the gradient in rest-pool coordinates. A finite tip
  // rounds the small summit between mesh vertices as it slides with the pole.
  vec3 flankRelief(vec2 p, vec4 pole) {
    vec2 delta = p-pole.xy;
    float r = sqrt(dot(delta,delta)+0.0012*pole.w*pole.w);
    vec2 jet = meniscus(r/pole.w);
    return pole.z*vec3(jet.x,delta*(jet.y/(r*pole.w)));
  }
`;

export const peakVertex = surfaceHeader + rippleField + peakProfile + /* glsl */ `
  uniform float uPeakWidth;
  uniform vec2 uCrest;
  out vec3 vPool;
  out vec2 vRestPool;
  out vec2 vWaveSlope;

  float swell(vec2 p) {
    vec2 world = p + uCrest;
    vec2 state = fieldAt(world*vec2(0.24, 0.30));
    float longWave = sin(1.82*world.y + 0.33*world.x - uTravel*0.56
                       + 0.78*sin(0.98*world.x + 0.35*world.y));
    float crossWave = sin(1.08*world.x - 1.19*world.y + uTravel*0.41);
    float envelope = 1.0/(1.0 + dot(p,p)*0.055);
    float waves = envelope*((0.065+0.085*uLevel)*longWave + 0.048*crossWave)
                + 0.43*state.x + 0.81*state.y + 0.45*travellingWaves(world,2.8);
    return 0.05 + 0.21*envelope + uWaterMotion*waves;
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
    vec2 p = vec2(x, 1.68*a.y + (depth+0.72)*a.y*a.y*a.y + row.y*exp(-3.2*a.y*a.y));
    float h = swell(p);
    vec2 shear = vec2(0.0);
    vec2 e = vec2(0.012, 0.0);
    vec2 slope = vec2(swell(p+e)-swell(p-e), swell(p+e.yx)-swell(p-e.yx))/(2.0*e.x);
    for (int i=0; i<7; i++) {
      vec4 pole = uPoles[i];
      vec2 delta = p - pole.xy;
      float r = sqrt(dot(delta, delta) + 0.000009);
      vec2 jet = meniscus(r/pole.w);
      h += pole.z*jet.x;
      if (uHD) h += flankRelief(p,flankPole(i,pole)).x;
      shear += uPoleLean[i]*jet.x*jet.x;
      float k = 6.1 + 0.55*float(i);
      float phase = k*r - uTravel*(0.79 + 0.062*float(i)) + 2.27*float(i);
      float falloff = exp(-1.02*r);
      float collar = 1.0 - exp(-4.0*r*r);
      float amplitude = uWaterMotion*(0.008 + 0.014*uMusic.y + 0.012*uKick)*pole.z;
      float wave = amplitude*falloff*sin(phase);
      h += wave*collar;
      float derivative = amplitude*falloff*k*cos(phase)*collar
                       + wave*(8.0*r*(1.0-collar) - 1.02*collar);
      slope += derivative*delta/r;
    }
    vPool = vec3(p+shear,h);
    vRestPool = p;
    vWaveSlope = slope;
    float horizon = p.y + 0.26*sin((p.x+uCrest.x)*0.58-uTravel*0.15);
    surface(vec3(vPool.xy+uCrest,h), vec3(0.0,0.0,1.0), 1.0-smoothstep(2.25, 6.45, horizon));
  }
`;

const cellModel = /* glsl */ `
  uniform vec4 uCellSites[${CELL_COUNT}];
  uniform vec3 uCellDrag;

  struct CellMoments {
    float mass, squares, pigment;
    vec3 first, second;
  };

  CellMoments emptyMoments() {
    return CellMoments(0.0,0.0,0.0,vec3(0.0),vec3(0.0));
  }

  void addWell(inout CellMoments sums, int i, vec3 delta, float logWeight) {
    if (logWeight < -17.0) return;
    float w = exp(logWeight);
    sums.mass += w;
    sums.squares += w*w;
    sums.first += w*delta;
    sums.second += w*w*delta;
    sums.pigment += w*fract(0.618034*float(i)+0.37);
  }

  vec4 cellRelief(CellMoments sums, float size, float k, vec2 patchField, out vec2 material) {
    float mass = max(0.0000001,sums.mass);
    vec3 mean = sums.first/mass;
    float purity = sums.squares/(mass*mass);
    vec3 dPurity = 2.0*k*(sums.second/(mass*mass)-purity*mean);
    float t = clamp((purity-0.39)/0.61,0.0,1.0);
    float cap = t*t*t*(t*(6.0*t-15.0)+10.0);
    vec3 dCap = (30.0/0.61)*t*t*(1.0-t)*(1.0-t)*dPurity;
    float q = max(0.0,-2.0*log(mass)/(k*size*size));
    vec3 dQ = q > 0.0 ? -2.0*mean/(size*size) : vec3(0.0);
    float hollow = mix(0.36,0.21,uMacro)*exp(-5.5*q);
    float shoulder = 1.0/(1.0+0.28*q);
    float profile = shoulder*(1.0-hollow);
    vec3 derivative = shoulder*(5.5*hollow-0.28*profile)*dQ;
    if (uHD) {
      // A raised lip and a second, shallower hollow sit inside the same cup.
      // Scaling by cap below lets both merge smoothly into neighbouring wells.
      vec2 width = vec2(0.16,0.19);
      vec2 distance = (q-vec2(0.27,0.56))/width;
      vec2 folds = vec2(0.13,-0.073)*exp(-distance*distance);
      profile += folds.x+folds.y;
      derivative += dot(-2.0*distance/width,folds)*dQ;
    }
    float thickness = size*(0.37+0.14*uLevel+0.68*patchField.x)*(0.64+0.36*patchField.y);
    float distanceToWell = sqrt(q);
    float rounding = max(0.055-abs(distanceToWell-0.97),0.0);
    float edge = min(distanceToWell,0.97) - rounding*rounding/(4.0*0.055);
    material = vec2(mix(1.01,edge,cap),sums.pigment/mass);
    return thickness*vec4(cap*profile,profile*dCap+cap*derivative);
  }

  vec3 rotateAbout(vec3 p, vec3 axis, float c, float s) {
    return c*p + s*cross(axis,p) + (1.0-c)*axis*dot(axis,p);
  }

  vec3 deformCell(vec3 d, float radius, vec3 gradient, mat3 rotation, vec3 brush, out vec3 normal) {
    vec3 shape = vec3(1.04 + 0.045*uKick, 0.96 + 0.065*uResonance.x, 0.99 - 0.025*uResonance.x);
    vec3 p = d*radius;
    normal = d-(gradient-d*dot(d,gradient))/radius;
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
    vec2 delta = p.xy - brush.xy;
    float falloff = brush.z;
    float field = exp(-dot(delta,delta)*falloff)*uCellDrag.z;
    float tFront = clamp((p.z+0.03)/0.48,0.0,1.0);
    float influence = field*tFront*tFront*(3.0-2.0*tFront);
    vec3 grad = vec3(-2.0*falloff*influence*delta, field*(6.0/0.48)*tFront*(1.0-tFront));
    vec3 shift = vec3(0.15*uCellDrag.xy, 0.048 + 0.082*uGrip + 0.030*length(uCellDrag.xy));
    normal -= grad * (dot(shift,normal)/max(0.35,1.0+dot(grad,shift)));
    p += shift*influence;
    return p;
  }
`;

export const cellsVertex = surfaceHeader + rippleField + cellModel + /* glsl */ `
  uniform float uCellWidth;
  uniform vec2 uHand;
  out vec3 vCellDirection;
  out vec2 vCellXY;
  out vec4 vCellBody;
  out vec2 vPatch;
  flat out vec3 vBrush;
  flat out vec3 vCellAnchor;
  flat out highp uvec3 vNearby;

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

    float pole = smoothstep(-0.18, 0.94, dot(view, normalize(vec3(uMagnet, 0.72))));
    vec2 delta = view.xy - underMouse;
    float contact = exp(-dot(delta,delta)*falloff)*smoothstep(-0.03,0.45,view.z);
    pole = mix(pole,contact,uCellDrag.z);
    float patchField = 0.51 * dot(d, normalize(vec3(-0.46, 0.54, 0.82)))
                     + 0.35 * pole + 0.16 * sin(crossRoll + 0.42*sin(roll)) + 0.14 * state.x;
    float cluster = smoothstep(-0.20, 0.58, patchField);
    float pressure = (0.22*uMusic.x + 0.23*uKick + 0.28*uGrip + 0.18*uCellDrag.z) * pole;
    vCellDirection = d;
    vCellAnchor = d;
    vCellBody = vec4(body,gradient);
    vBrush = vec3(underMouse,falloff);
    vPatch = vec2(pressure,cluster);
    float size = mix(0.245,0.50,uMacro);
    float k = 6.8/(size*size);
    CellMoments sums = emptyMoments();
    vNearby = uvec3(0u);
    for (int i=0; i<${CELL_COUNT}; i++) {
      vec4 well = uCellSites[i];
      float logWeight = k*(dot(d,well.xyz)-1.0) + well.w;
      // Include every well that can reach any point of this triangle, even
      // when the provoking vertex is just outside its support.
      if (logWeight < -17.0-k*${CELL_TRIANGLE_SPAN}) continue;
      vNearby[i/32] |= 1u << uint(i%32);
      addWell(sums,i,well.xyz-d,logWeight);
    }
    vec2 material;
    vec4 relief = cellRelief(sums,size,k,vPatch,material);
    vec3 normal;
    vec3 p = deformCell(d,body+relief.x,gradient+relief.yzw,rotation,vBrush,normal);
    vCellXY = p.xy;
    surface(transpose(rotation)*p*uCellWidth,transpose(rotation)*normal,1.0);
  }
`;

// The film is monochrome. Three linear exposure ranges fit in RGB8 and remain
// additive through alpha blending, MSAA resolves, and mipmap filtering.
const filmRanges = "const vec3 filmRanges = vec3(0.0625, 0.9375, 7.0);\n";
const filmEncoding = filmRanges + /* glsl */ `

  float grain() {
    return fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  }

  vec3 exposeFilm(float light) {
    return clamp((vec3(light) - vec3(0.0, 0.0625, 1.0))/filmRanges, 0.0, 1.0);
  }

  float displayLight(float light) {
    light = max(0.0,light);
    if (light > 0.66) light = 1.0 - 0.34*exp((0.66-light)/0.34);
    return light < 0.0031308 ? 12.92*light : 1.055*pow(light, 1.0/2.4)-0.055;
  }

  float displayFilm(vec3 film) { return displayLight(dot(film,filmRanges)); }
`;

const studioLight = filmEncoding + /* glsl */ `
  // Integrate a Gaussian light with the reflected footprint of one pixel.
  // Its energy stays finite as a strip becomes narrower than a sample.
  float filteredCard(vec2 uv) {
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    vec2 variance = 1.0 + (dx*dx+dy*dy)/6.0;
    return exp(-dot(uv,uv/variance))*inversesqrt(variance.x*variance.y);
  }

  vec2 projectCard(vec3 ray, vec3 axis, vec2 size, out float facing) {
    vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), axis));
    vec3 up = cross(axis, side);
    float towards = dot(ray, axis);
    facing = smoothstep(0.0,0.21,towards);
    return vec2(dot(ray,side),dot(ray,up))/max(towards,0.1)/size;
  }

  float softbox(vec3 ray, vec3 axis, vec2 size) {
    float facing;
    vec2 q = projectCard(ray,axis,size,facing);
    return filteredCard(q)*facing;
  }

  // A strip with a broad penumbra and a much brighter, narrow centre.
  // The centre stays attached to the reflected light as the surface rolls.
  float stripCore(float reflection) {
    float r2 = reflection*reflection;
    return r2*r2;
  }
`;

export const cellsFragment = /* glsl */ `
  precision highp float;
  precision highp int;
  uniform bool uHD;
  uniform mat3 normalMatrix;
  uniform vec2 uMagnet;
  uniform vec3 uMusic, uResonance;
  uniform float uLevel, uMacro, uKick, uGrip, uTravel;
  in vec3 vCellDirection;
  in vec2 vCellXY;
  in vec4 vCellBody;
  in vec2 vPatch;
  flat in vec3 vBrush;
  flat in vec3 vCellAnchor;
  flat in highp uvec3 vNearby;
  out vec4 outColor;
` + cellModel + studioLight + /* glsl */ `
  float cross2(vec2 a, vec2 b) { return a.x*b.y-a.y*b.x; }

  // Integrate both widths of the reflected strip over the same pixel. The
  // footprint is usually long and diagonal when a curved wall turns edge-on.
  vec2 cellStrip(vec3 ray, vec3 axis, vec2 size) {
    float facing;
    vec2 q = projectCard(ray,axis,size,facing);
    vec2 dx = dFdx(q), dy = dFdy(q);
    vec2 widths = vec2(1.0,0.25); // squared Gaussian radii of the penumbra and core
    float area = cross2(dx,dy)/6.0;
    vec2 det = widths*(widths+(dot(dx,dx)+dot(dy,dy))/6.0)+area*area;
    vec2 offset = vec2(cross2(q,dx),cross2(q,dy));
    vec2 distance = widths*dot(q,q)+dot(offset,offset)/6.0;
    return facing*widths*inversesqrt(det)*exp(-distance/det);
  }

  float cellRadiance(vec3 n, vec3 ray, vec2 material, float face, float cluster) {
    float r = material.x;
    float seed = material.y;
    float macro = uMacro;
    float side = smoothstep(-0.85,0.62,ray.y-0.45*ray.x);
    float tint = 0.11+0.89*smoothstep(0.16,0.85,seed);

    // Broad studio diffusion catches the shoulders of a face. Its centre
    // reflects the black opening in the lighting rig, and the seam stays wet.
    float band = (r - (0.63 + 0.11*(seed-0.5))) / (0.40+0.06*seed-0.07*macro);
    float shoulder = exp(-band*band) * smoothstep(0.16, 0.60, r) * (1.0 - smoothstep(0.76, 1.02, r));
    float scrim = softbox(ray, normalize(vec3(-0.41, 0.55, 0.73)), vec2(0.71, 0.35));
    float grey = shoulder * tint * (0.20 + 0.80*face) * (0.40 + 0.60*side);
    float diffusion = grey*(0.38+0.12*scrim)*(0.065+0.935*cluster);
    float light = diffusion / (1.0 + 1.25*diffusion);
    light += 0.095*shoulder*tint*face*cluster*stripCore(scrim);
    // A smaller white card catches a few of the curved faces as the mass rolls.
    float card = softbox(ray, normalize(vec3(-0.34,0.32,0.88)), vec2(0.49,0.33));
    float litWall = shoulder*face*smoothstep(0.49,0.90,seed)*(0.16+0.84*cluster);
    light += litWall*(0.12*card + 0.19*stripCore(card));
    // On the coarse shell a black flag occupies the centre of the reflected
    // studio. The broad rectangular source grazes the rounded outside walls.
    float wall = smoothstep(0.46,0.91,r)*(1.0-smoothstep(0.91,1.04,r));
    float bounce = softbox(ray,normalize(vec3(-0.58,0.39,0.72)),vec2(1.14,0.53));
    float plate = wall*(0.003+0.10*bounce*bounce+0.043*scrim)*(0.36+0.64*seed);
    plate *= 0.32+0.68*smoothstep(0.012,0.080,plate);
    light = mix(light,0.38*light+1.46*plate,macro);
    if (uHD) {
      float lip = smoothstep(0.26,0.43,r)*(1.0-smoothstep(0.74,0.91,r));
      float panel = softbox(ray,normalize(vec3(0.48,0.58,0.66)),vec2(0.54,0.14));
      light += lip*(0.42+0.58*seed)*(0.12*panel+0.48*stripCore(panel));
    }
    float seam = smoothstep(0.74, 0.95, r);
    vec3 rightPanel = normalize(vec3(0.81, 0.31, -0.46));
    vec3 leftPanel = normalize(vec3(-0.68, 0.64, -0.36));
    vec2 slitSize = vec2(0.23,0.064);
    vec2 slit = cellStrip(ray,rightPanel,slitSize) + cellStrip(ray,leftPanel,slitSize.yx);
    light += seam*dot(vec2(0.19,0.86),slit);
    // Convolve the reflected strip with the pixel footprint. The integrated
    // energy stays constant when a crease rolls almost edge-on.
    vec2 dr = vec2(dFdx(r),dFdy(r));
    float creaseWidth = 0.024;
    float variance = creaseWidth*creaseWidth + dot(dr,dr)/6.0;
    float crease = creaseWidth*inversesqrt(variance)*exp(-(r-0.92)*(r-0.92)/variance);
    vec2 seamCard = cellStrip(ray, normalize(vec3(-0.59, 0.46, 0.67)), vec2(0.34, 0.074))
                  + vec2(0.68,0.214)*cellStrip(ray, normalize(vec3(0.52, -0.19, 0.83)), vec2(0.062, 0.26));
    light += crease*dot(vec2(0.49,1.65),seamCard);
    float rim = pow(1.0 - clamp(n.z, 0.0, 1.0), 3.8);
    float sideCard = cellStrip(ray, normalize(vec3(-0.46,0.36,-0.81)), vec2(1.20,0.39)).x;
    light += rim*(0.20+0.28*macro)*sideCard;

    // Limit the crown glint to one small reflection per cup, including when
    // a face turns away or its projected size drops below a pixel.
    float footprint = max(0.0001, fwidth(r));
    float sourceSize = mix(0.011,0.025,macro);
    float width = sourceSize + footprint;
    float pin = exp(-r*r/(width*width))*sourceSize*sourceSize/(width*width);
    float crown = softbox(ray, normalize(vec3(-0.10, 0.15, 0.98)), vec2(0.72, 0.67));
    light += pin * face * (0.08 + 2.7*crown);
    return 0.0010 + light;
  }

  vec3 sampleCell(vec3 d, float size, float k, mat3 rotation, out vec3 normal, out vec2 material) {
    CellMoments sums = emptyMoments();
    uvec3 nearby = vNearby;
    // At grazing angles the neighbouring pixels used for light derivatives
    // can extrapolate beyond the triangle. Evaluate their full field there.
    vec3 offset = d-vCellAnchor;
    if (dot(offset,offset) > ${CELL_TRIANGLE_SPAN**2}) {
      nearby = uvec3(0xffffffffu,0xffffffffu,(1u << ${CELL_COUNT-64}u)-1u);
    }
    for (int group=0; group<3; group++) {
      uint bits = nearby[group];
      while (bits != 0u) {
        uint lowest = bits & (0u-bits);
        int i = group*32 + int(log2(float(lowest))+0.5);
        vec4 well = uCellSites[i];
        addWell(sums,i,well.xyz-d,k*(dot(d,well.xyz)-1.0)+well.w);
        bits ^= lowest;
      }
    }
    vec4 relief = cellRelief(sums,size,k,vPatch,material);
    return deformCell(d,vCellBody.x+relief.x,vCellBody.yzw+relief.yzw,rotation,vBrush,normal);
  }

  void main() {
    mat3 rotation = mat3(normalize(normalMatrix[0]),normalize(normalMatrix[1]),normalize(normalMatrix[2]));
    float size = mix(0.245,0.50,uMacro);
    float k = 6.8/(size*size);
    vec3 d = normalize(vCellDirection), normal;
    vec2 material;
    vec3 surfacePoint = sampleCell(d,size,k,rotation,normal,material);
    // A rasterized triangle spans a chord of the rolled liquid. At grazing
    // angles its interpolated material point can miss the viewing ray by
    // several pixels. Project back onto the curved surface before shading.
    vec2 pixel = max(vec2(0.0000001),vec2(dFdx(vCellXY.x),dFdy(vCellXY.y)));
    vec2 miss = (vCellXY-surfacePoint.xy)/pixel;
    vec2 dx = dFdx(surfacePoint.xy)/pixel, dy = dFdy(surfacePoint.xy)/pixel;
    vec3 du = dFdx(d), dv = dFdy(d);
    if (dot(miss,miss) > 0.0025) {
      float det = dx.x*dy.y-dx.y*dy.x;
      vec2 correction = vec2(miss.x*dy.y-miss.y*dy.x,dx.x*miss.y-dx.y*miss.x)
                      * det/(det*det+0.025);
      vec3 stepD = du*correction.x + dv*correction.y;
      // At a fold two points may project onto the same ray. Stay on the
      // local sheet when its projected tangent becomes singular.
      stepD *= min(1.0,${0.5*CELL_TRIANGLE_SPAN}/max(0.000001,length(stepD)));
      d = normalize(d+stepD);
      sampleCell(d,size,k,rotation,normal,material);
    }
    vec3 n = normalize(normal);
    float face = smoothstep(-0.08,0.76,(rotation*d).z);
    float light = cellRadiance(n,reflect(vec3(0.0,0.0,-1.0),n),material,face,vPatch.y);
    outColor = vec4(exposeFilm(light)+(grain()-0.5)/255.0,1.0);
  }
`;

export const liquidFragment = /* glsl */ `
  precision highp float;
  in vec3 vNormal;
  in vec3 vSurface;
  in vec3 vEyeRay;
  in vec2 vNeedleUV;
  flat in vec4 vNeedle;
  in vec3 vSlopeX;
  in vec3 vSlopeY;
  out vec4 outColor;
` + studioLight + needleSection + /* glsl */ `

  // Intersect the reflected ray with a finite diffuser. Its white core and
  // its softer surround leave a long blade at different points as it turns.
  vec2 reflectedCard(vec3 ray, vec3 centre, vec2 size) {
    vec3 axis = normalize(centre);
    vec3 right = normalize(cross(vec3(0.0,1.0,0.0),axis));
    float toward = dot(ray,axis);
    float travel = dot(centre-vSurface,axis)/max(toward,0.01);
    vec3 hit = vSurface + ray*max(travel,0.0) - centre;
    vec2 uv = vec2(dot(hit,right),dot(hit,cross(axis,right)))/size;
    vec2 inner = uv*vec2(2.7,1.2);
    return smoothstep(0.01,0.22,toward)*smoothstep(0.0,0.21,travel)
         * vec2(filteredCard(uv),filteredCard(inner));
  }

  void main() {
    vec3 normal = vNormal;
    float force = vNeedle.w;
    float r = length(vNeedleUV);
    if (force >= 0.00001 && r < 1.0) {
      vec2 slope = needleProfile(vNeedleUV,vNeedle.xy,vNeedle.z).yz;
      normal += slope.x*vSlopeX + slope.y*vSlopeY;
    }
    vec3 n = normalize(normal);
    vec3 ray = reflect(normalize(vEyeRay),n);
    float blade = smoothstep(0.03,0.36,force)*(1.0-smoothstep(0.64,0.99,r));
    float collar = smoothstep(0.025,0.18,force)*smoothstep(0.19,0.55,r)*(1.0-smoothstep(0.69,0.98,r));
    float fresnel = 0.085 + 0.82*pow(1.0-clamp(n.z, 0.0, 1.0), 4.1);
    vec3 top = normalize(vec3(-0.28, 0.81, -0.51));
    float ceiling = softbox(ray, top, vec2(1.25, 0.65));
    float edge = softbox(ray, top, vec2(0.82, 0.064));
    // One long white card on the camera side lights the flat side of a needle.
    // Black flags leave the opposite face and the belly of the drop in shadow.
    vec2 key = reflectedCard(ray,vec3(1.44,1.46,2.08),vec2(0.88,1.25));
    vec2 strip = reflectedCard(ray,vec3(-1.54,1.90,-0.68),vec2(1.12,0.26));
    vec2 overhead = reflectedCard(ray,vec3(-0.14,1.28,2.80),vec2(1.35,0.36));
    float shoulder = pow(max(0.0, dot(n, normalize(vec3(-0.44, 0.80, 0.39)))), 6.0);
    float topLight = fresnel*(0.23*ceiling + 0.12*edge + 1.18*stripCore(edge));
    float needleLight = (0.005+0.62*blade)*(0.13*key.x + 3.0*stripCore(key.y)
                       + 0.09*strip.x + 1.78*stripCore(strip.y));
    float collarCard = softbox(ray, normalize(vec3(-0.37,0.56,0.74)), vec2(0.73,0.27));
    float collarLight = collar*(0.42*collarCard + 3.20*stripCore(collarCard));
    float frontFill = smoothstep(0.26,1.28,vSurface.z);
    needleLight += frontFill*min(1.0,blade+0.85*collar)*(0.43*overhead.x+3.8*stripCore(overhead.x));
    float frontPanel = softbox(ray,normalize(vec3(-0.16,0.27,0.95)),vec2(0.84,0.29));
    needleLight += frontFill*(blade+0.44*collar)*frontPanel*frontPanel*(0.27+2.35*frontPanel*frontPanel);
    float floorBounce = 0.016*softbox(ray,normalize(vec3(-0.12,-0.70,-0.71)),vec2(1.18,0.30));
    float ink = 0.0011 + topLight + needleLight + collarLight + floorBounce + (0.027+0.014*blade)*shoulder;
    outColor = vec4(exposeFilm(ink), 1.0);
  }
`;

export const waterFragment = /* glsl */ `
  precision highp float;
  uniform bool uHD;
  uniform mat3 normalMatrix;
  uniform vec2 uCrest;
  uniform vec3 uMusic;
  uniform float uTravel;
  in vec3 vPool;
  in vec2 vRestPool;
  in vec2 vWaveSlope;
  in float vCoverage;
  out vec4 outColor;
` + peakProfile + studioLight + /* glsl */ `
  // Evaluate the curved surface at the shaded point. Interpolating vertex
  // normals makes narrow reflections trace the rows of the pool mesh.
  vec3 poolNormal() {
    vec2 slope = vWaveSlope;
    mat2 jacobian = mat2(1.0);
    for (int i=0; i<7; i++) {
      vec4 pole = uPoles[i];
      vec2 delta = vRestPool-pole.xy;
      float r = sqrt(dot(delta,delta)+0.000009);
      vec2 jet = meniscus(r/pole.w);
      vec2 gradient = delta*(jet.y/(r*pole.w));
      slope += pole.z*gradient;
      if (uHD) slope += flankRelief(vRestPool,flankPole(i,pole)).yz;
      jacobian += outerProduct(uPoleLean[i],2.0*jet.x*gradient);
    }
    return normalize(cross(vec3(jacobian[0],slope.x),vec3(jacobian[1],slope.y)));
  }

  // Slope of a band-limited capillary wave. Waves below a screen pixel
  // disappear gradually, especially on the far side of the pool.
  vec2 capillary(vec2 k, float phase, float amplitude) {
    float filterWidth = fwidth(phase);
    return k*(amplitude*cos(phase)*(1.0-smoothstep(0.60, 2.75, filterWidth)));
  }

  float reflectedStrip(vec3 origin, vec3 ray, float height, vec2 center, vec2 width) {
    float travel = (height-origin.z)/max(0.04,ray.z);
    vec2 uv = (origin.xy+travel*ray.xy-center)/width;
    uv.x *= 0.6164;
    // Integrate the card over the reflected pixel footprint at grazing angles.
    return filteredCard(uv)
         * smoothstep(0.04,0.16,ray.z)*smoothstep(0.0,0.16,travel);
  }

  float poleShadow(vec4 pole, vec2 lean, vec3 p, vec2 along, float elevation) {
    vec2 offset = pole.xy-p.xy;
    float distanceAlong = dot(offset,along);
    float altitude = clamp((p.z+distanceAlong*elevation-0.23)/max(0.15,pole.z),0.0,1.0);
    offset += lean*altitude*altitude;
    distanceAlong = dot(offset,along);
    float across = abs(offset.x*along.y-offset.y*along.x);
    float column = 0.23+pole.z*meniscus(across/pole.w).x;
    float rayHeight = p.z+distanceAlong*elevation;
    float penumbra = mix(0.34,0.12,uWaterMotion)+0.063*max(0.0,distanceAlong);
    return smoothstep(-penumbra,penumbra,column-rayHeight)*smoothstep(0.07,0.34,distanceAlong);
  }

  float reflectedPoles(vec3 p, vec3 ray) {
    float horizontal = max(0.001,length(ray.xy));
    vec2 along = ray.xy/horizontal;
    float elevation = ray.z/horizontal;
    float shadow = 0.0;
    for (int i=0; i<7; i++) {
      vec4 pole = uPoles[i];
      shadow = max(shadow,poleShadow(pole,uPoleLean[i],p,along,elevation));
      if (uHD) shadow = max(shadow,poleShadow(flankPole(i,pole),vec2(0.0),p,along,elevation));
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
    if (uHD) {
      vec2 fineWave = vec2(-7.6,28.3);
      slopes += fine*capillary(fineWave,dot(fineWave,p)-1.63*bend-3.84*uTravel,0.00025+0.00055*uMusic.z);
    }
    vec3 localN = poolNormal();
    localN = normalize(localN - vec3(uWaterMotion*slopes*localN.z*smoothstep(0.15,0.80,localN.z), 0.0));
    vec3 n = normalize(normalMatrix*localN);
    vec3 ray = reflect(vec3(0.0,0.0,-1.0), n);
    vec3 localRay = transpose(normalMatrix)*ray;
    float occlusion = reflectedPoles(vPool, localRay)*smoothstep(0.30, 0.90, localN.z);
    float fresnel = 0.057 + 0.91*pow(1.0-clamp(n.z,0.0,1.0), 4.65);

    vec3 sky = normalize(vec3(-0.23,0.77,-0.59));
    float canopy = softbox(ray, sky, vec2(1.10,0.42));
    float flatSurface = smoothstep(0.44,0.93,localN.z);
    float restingPool = (1.0-uWaterMotion)*flatSurface;
    float strip = softbox(ray, normalize(vec3(-0.12,0.71,-0.70)), vec2(1.32,0.072+0.055*flatSurface+0.10*restingPool));
    float window = softbox(ray, normalize(vec3(0.54,0.38,0.75)), vec2(0.30,0.64));
    float flag = softbox(ray, normalize(vec3(0.08,0.44,-0.89)), vec2(0.91,0.17));
    float studio = (0.014 + 0.55*canopy + 0.25*strip + 0.80*window
                   + (2.15-1.68*restingPool)*stripCore(strip) + (4.35-3.30*restingPool)*stripCore(window)) * (1.0 - 0.92*flag);
    // The near side sees the black studio floor and the reflections of two
    // finite strip lights. Their apparent widths shrink with viewing distance.
    vec3 origin = vec3(p,vPool.z);
    float longStrip = reflectedStrip(origin,localRay,2.65,vec2(-0.9,5.85),vec2(4.3,0.76+0.52*restingPool));
    float edgeStrip = reflectedStrip(origin,localRay,3.32,vec2(1.5,1.70),vec2(2.6,0.38+0.47*restingPool));
    float poolLight = 0.006 + 0.026*canopy*canopy + 0.30*longStrip + 0.23*edgeStrip
                    + mix(0.56,0.12,restingPool)*stripCore(longStrip) + mix(1.06,0.10,restingPool)*stripCore(edgeStrip);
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

const studioExposure = /* glsl */ `
  vec3 studioFilm(vec2 screen, float studio, bool sphereShot) {
    vec2 p = screen*vec2(0.83,0.73) - vec2(-0.06,0.14);
    float cloud = exp(-dot(p,p)*1.68);
    float grey = mix(0.017+0.033*cloud,0.619+0.090*cloud,studio);
    if (sphereShot) {
      // The diffuser behind the suspended drop is broad and nearly uniform
      // until the falloff at its four edges.
      vec2 falloff = pow(abs(screen),vec2(8.0));
      grey = 0.718 - dot(falloff,vec2(0.087,0.063));
    }
    grey += (grain()-0.5)*0.0037;
    float light = grey < 0.04045 ? grey/12.92 : pow((grey+0.055)/1.055,2.4);
    return exposeFilm(light);
  }
`;

export const studioFragment = /* glsl */ `
  precision highp float;
  uniform float uStudio;
  uniform bool uLayered;
  in vec2 vScreen;
  out vec4 outColor;
` + filmEncoding + studioExposure + /* glsl */ `
  void main() {
    outColor = uLayered ? vec4(0.0) : vec4(studioFilm(vScreen,uStudio,false),0.0);
  }
`;

export const narrowFocusRadius = 1.9;
const focusBands = /* glsl */ `
  uniform vec2 uPixel;
  uniform bool uHD;
  uniform bool uSoftenSilhouette;
  uniform vec2 uRadii;  // Film pixels at a 900-pixel image height.
  uniform highp sampler2D uPicture;
  uniform highp sampler2D uDepth;
  uniform float uFocus;
  uniform float uAperture;
  uniform vec3 uClip;  // Camera z, near plane, far plane.
  uniform vec2 uFilmExtent;  // Half-width and half-height at the drop centre.

  float filmDepth(ivec2 p, float coverage) {
    float depth = texelFetch(uDepth,p,0).x;
    // MSAA can resolve colour coverage on a thin edge while its depth sample
    // lands on the backdrop. Borrow surface depth before choosing a blur band.
    if (depth >= 1.0 && coverage > 0.0) {
      ivec2 limit = textureSize(uDepth,0)-1;
      ivec2 x = ivec2(1,0), y = x.yx;
      depth = min(texelFetch(uDepth,min(p+x,limit),0).x,texelFetch(uDepth,max(p-x,ivec2(0)),0).x);
      depth = min(depth,min(texelFetch(uDepth,min(p+y,limit),0).x,texelFetch(uDepth,max(p-y,ivec2(0)),0).x));
    }
    return depth;
  }

  float eyeDistance(float depth) {
    if (uSoftenSilhouette) return uClip.y*uClip.z/mix(uClip.z,uClip.y,depth);
    return mix(uClip.y,uClip.z,depth);
  }

  float signedDefocus(float depth, vec2 uv) {
    float distanceToLens = eyeDistance(depth);
    float z = uClip.x-distanceToLens;
    if (!uSoftenSilhouette) return 7.5*uAperture*(z-uFocus);
    vec2 point = (2.0*uv-1.0)*uFilmExtent*(distanceToLens/uClip.x);
    float focusPlane = uFocus + dot(point,vec2(0.27,0.075));
    return 14.5*uAperture*(z-focusPlane)*(uClip.x-focusPlane)/distanceToLens;
  }

  vec4 focusWeights(float coc) {
    float blur = uSoftenSilhouette || uHD ? abs(coc) : sqrt(coc*coc+4.0);
    // Retire the sharp sample within 1.5 film pixels. Beyond that point
    // interpolate between finite optical footprints, including on overlaps.
    float limit = min(${narrowFocusRadius},1.5*900.0*uPixel.y);
    float sharp = 1.0-smoothstep(0.23*limit,limit,blur);
    float middle = smoothstep(${narrowFocusRadius},uRadii.x,blur);
    float wide = smoothstep(uRadii.x,uRadii.y,blur);
    return vec4(sharp,1.0-sharp-middle,middle-wide,wide);
  }
`;

// Split linear radiance and coverage before filtering. A defocused foreground
// can then spread across a focused blade; a background reflection stays behind it.
export const defocusFragment = /* glsl */ `
  precision highp float;
  precision highp int;
  #ifdef NARROW_FOCUS
  layout(location=0) out vec4 narrowFilm;
  #else
  layout(location=0) out vec4 farMiddle;
  layout(location=1) out vec4 farWide;
  layout(location=2) out vec4 nearMiddle;
  layout(location=3) out vec4 nearWide;
  #endif
` + filmRanges + focusBands + /* glsl */ `
  void main() {
    ivec2 origin = 2*ivec2(gl_FragCoord.xy);
    ivec2 limit = textureSize(uPicture,0)-1;
    #ifdef NARROW_FOCUS
    narrowFilm = vec4(0.0);
    #else
    farMiddle = farWide = nearMiddle = nearWide = vec4(0.0);
    #endif
    for (int j=0; j<2; j++) for (int i=0; i<2; i++) {
      ivec2 p = min(origin+ivec2(i,j),limit);
      vec4 film = texelFetch(uPicture,p,0);
      if (film.a == 0.0) continue;
      float depth = filmDepth(p,film.a);
      float coc = signedDefocus(depth,(vec2(p)+0.5)*uPixel);
      vec4 weights = focusWeights(coc);
      #ifdef LINEAR_APERTURE
      film = vec4(dot(film.rgb,filmRanges),film.a,0.0,0.0);
      #endif
      #ifdef NARROW_FOCUS
      narrowFilm += 0.25*weights.y*film;
      #else
      float near = smoothstep(-2.0,2.0,coc);
      vec4 front = 0.25*near*film;
      vec4 back = 0.25*(1.0-near)*film;
      farMiddle += back*weights.z;
      farWide += back*weights.w;
      nearMiddle += front*weights.z;
      nearWide += front*weights.w;
      #ifdef LINEAR_APERTURE
      farMiddle.ba += 0.25*weights.y*film.rg;
      #endif
      #endif
    }
  }
`;

export const aperturePairs = 24;
const apertureFilter = /* glsl */ `
  precision highp float;
  const int taps = ${aperturePairs+1};
  struct Exposure { vec4 far; vec4 near; float mask; };
  float readMask(highp sampler2D mask, vec2 uv);

  vec4 filterNarrow(highp sampler2D film, vec2 kernel[taps], vec2 uv, vec2 stepUV) {
    vec4 sum = kernel[0].y*texture(film,uv);
    for (int i=1; i<taps; i++) {
      vec2 tap = kernel[i];
      if (tap.y == 0.0) break;
      vec2 offset = tap.x*stepUV;
      sum += tap.y*(texture(film,uv+offset)+texture(film,uv-offset));
    }
    return sum;
  }

  void gather(inout Exposure sum, highp sampler2D far, highp sampler2D near,
              highp sampler2D mask, vec2 uv, float weight) {
    sum.far += weight*texture(far,uv);
    sum.near += weight*texture(near,uv);
    sum.mask += weight*readMask(mask,uv);
  }

  Exposure filterBand(highp sampler2D far, highp sampler2D near, highp sampler2D mask,
                      vec2 kernel[taps], vec2 uv, vec2 stepUV) {
    Exposure sum = Exposure(vec4(0.0),vec4(0.0),0.0);
    gather(sum,far,near,mask,uv,kernel[0].y);
    for (int i=1; i<taps; i++) {
      vec2 tap = kernel[i];
      if (tap.y == 0.0) break;
      gather(sum,far,near,mask,uv+tap.x*stepUV,tap.y);
      gather(sum,far,near,mask,uv-tap.x*stepUV,tap.y);
    }
    return sum;
  }
`;

export const apertureRowsFragment = apertureFilter + /* glsl */ `
  #ifdef NARROW_FOCUS
  uniform highp sampler2D uNarrowFilm;
  uniform vec2 uNarrow[taps];
  layout(location=3) out vec4 narrowRow;
  #endif
  uniform highp sampler2D uFar, uNear, uPicture;
  uniform vec2 uKernel[taps];
  uniform vec2 uPixel;
  layout(location=0) out vec4 farFilm;
  layout(location=1) out vec4 nearFilm;
  layout(location=2) out vec4 coverage;

  float readMask(highp sampler2D mask, vec2 uv) {
    // Reconstruct the same 2x2 footprints used by the layer split, including
    // the last column of an odd-sized film. Each lookup averages four source pixels.
    vec2 p = uv*vec2(textureSize(uFar,0));
    float column = p.x-0.5;
    vec2 left = vec2(2.0*floor(column)+1.0,2.0*p.y)*uPixel;
    float a = textureLod(mask,left,0.0).a;
    float b = textureLod(mask,left+vec2(2.0*uPixel.x,0.0),0.0).a;
    return mix(a,b,fract(column));
  }
  void main() {
    vec2 size = vec2(textureSize(uFar,0));
    Exposure row = filterBand(uFar,uNear,uPicture,uKernel,gl_FragCoord.xy/size,vec2(1.0/size.x,0.0));
    farFilm = row.far;
    nearFilm = row.near;
    coverage = vec4(row.mask,0.0,0.0,1.0);
    #ifdef NARROW_FOCUS
    #ifdef LINEAR_APERTURE
    narrowRow = filterNarrow(uFar,uNarrow,gl_FragCoord.xy/size,vec2(1.0/size.x,0.0)).barg;
    #else
    narrowRow = filterNarrow(uNarrowFilm,uNarrow,gl_FragCoord.xy/size,vec2(1.0/size.x,0.0));
    #endif
    #endif
  }
`;

export const apertureFragment = apertureFilter + /* glsl */ `
  uniform highp sampler2D uFarMiddle, uNearMiddle, uMaskMiddle;
  uniform highp sampler2D uFarWide, uNearWide, uMaskWide;
  uniform highp sampler2D uNarrowRow;
  uniform vec2 uNarrow[taps], uMiddle[taps], uWide[taps];
  layout(location=0) out vec4 farFilm;
  layout(location=1) out vec4 nearFilm;
  layout(location=2) out vec4 coverage;
  float readMask(highp sampler2D mask, vec2 uv) { return texture(mask,uv).r; }
  void main() {
    vec2 size = vec2(textureSize(uFarWide,0));
    vec2 uv = gl_FragCoord.xy/size;
    vec2 vertical = vec2(0.0,1.0/size.y);
    Exposure mid = filterBand(uFarMiddle,uNearMiddle,uMaskMiddle,uMiddle,uv,vertical);
    Exposure wide = filterBand(uFarWide,uNearWide,uMaskWide,uWide,uv,vertical);
    vec4 front = mid.near+wide.near;
    vec4 back = mid.far+wide.far+filterNarrow(uNarrowRow,uNarrow,uv,vertical);
    #ifdef LINEAR_APERTURE
    nearFilm = front/max(1.0,front.g);
    farFilm = back/max(1.0,back.g);
    #else
    nearFilm = front/max(1.0,front.a);
    farFilm = back/max(1.0,back.a);
    #endif
    coverage = vec4(mid.mask,wide.mask,0.0,1.0);
  }
`;

export const lensFragment = /* glsl */ `
  precision highp float;
  uniform highp sampler2D uFarFilm;
  uniform highp sampler2D uNearFilm;
  uniform highp sampler2D uMasks;
  uniform float uStudio;
  uniform bool uLayered;
  in vec2 vScreen;
  out vec4 outColor;
` + filmEncoding + studioExposure + focusBands + /* glsl */ `
  vec2 exposure(vec4 layer) {
    #ifdef LINEAR_APERTURE
    return layer.rg;
    #else
    return vec2(dot(layer.rgb,filmRanges),layer.a);
    #endif
  }

  vec2 sharpExposure(ivec2 p) {
    vec4 source = texelFetch(uPicture,p,0);
    if (source.a == 0.0) return vec2(0.0);
    float coc = signedDefocus(filmDepth(p,source.a),(vec2(p)+0.5)*uPixel);
    return vec2(dot(source.rgb,filmRanges),source.a)*focusWeights(coc).x;
  }

  // An HD film pixel grid can be sqrt(2) times finer than the display.
  // Integrate each covered sharp texel after assigning its own focal weight.
  vec2 resolveCellPixel(vec2 centre, vec2 extent, ivec2 limit) {
    vec2 lo = centre-0.5*extent, hi = centre+0.5*extent;
    ivec2 first = ivec2(floor(lo));
    vec2 sum = vec2(0.0);
    for (int y=0; y<3; ++y) for (int x=0; x<3; ++x) {
      ivec2 p = first+ivec2(x,y);
      vec2 area = max(vec2(0.0),min(hi,vec2(p)+1.0)-max(lo,vec2(p)));
      float weight = area.x*area.y;
      if (weight > 0.0) sum += weight*sharpExposure(clamp(p,ivec2(0),limit));
    }
    return sum/(extent.x*extent.y);
  }

  float layeredFilm(vec2 uv, vec2 sharp) {
    vec2 coords = uv*vec2(textureSize(uPicture,0))/(2.0*vec2(textureSize(uFarFilm,0)));
    // Each pair carries premultiplied scene light and its optical coverage.
    vec2 front = exposure(texture(uNearFilm,coords));
    vec2 back = exposure(texture(uFarFilm,coords));
    float studio = dot(studioFilm(vScreen,uStudio,uSoftenSilhouette),filmRanges);
    if (sharp.y+front.y+back.y == 0.0) return studio;
    float farCoverage = min(1.0-sharp.y,back.y);
    float baseWeight = sharp.y+farCoverage;
    float base = sharp.x + back.x*(farCoverage/max(0.00001,back.y));
    // Only restore opacity inside a continuously covered patch. Sampling
    // the original silhouette here would re-stamp a hard edge in the blur.
    vec2 masks = texture(uMasks,coords).rg;
    float enclosure = min(masks.x,masks.y);
    float painted = min(1.0,front.y+baseWeight);
    float coverage = max(painted,enclosure*smoothstep(0.82,0.98,enclosure));
    float radiance = front.x + base*min(1.0,(1.0-front.y)/max(baseWeight,0.00001));
    float interior = (front.x+base)/max(front.y+baseWeight,0.00001);
    return radiance + (coverage-painted)*interior + (1.0-coverage)*studio;
  }

  const vec2 pupil[10] = vec2[10](
    vec2(-0.41,-0.12),vec2(0.44,0.15),vec2(0.17,-0.55),vec2(-0.16,0.57),
    vec2(-0.73,0.44),vec2(0.77,-0.35),vec2(-0.62,-0.72),vec2(0.59,0.70),
    vec2(0.98,0.09),vec2(-0.22,0.94)
  );

  void main() {
    vec2 uv = 0.5+0.5*vScreen;
    ivec2 size = textureSize(uPicture,0);
    vec2 centre = uv*vec2(size);
    ivec2 p = clamp(ivec2(centre),ivec2(0),size-1);
    if (uLayered) {
      vec2 extent = fwidth(centre);
      vec2 sharp = vec2(0.0);
      if (uHD && !uSoftenSilhouette && any(greaterThan(extent,vec2(1.001)))) {
        sharp = resolveCellPixel(centre,extent,size-1);
      } else if (uHD || uSoftenSilhouette) {
        sharp = sharpExposure(p);
      }
      float grey = displayLight(layeredFilm(uv,sharp)) + (grain()-0.5)*(0.80/255.0);
      outColor = vec4(vec3(grey),1.0);
      return;
    }
    // The water shot uses its original shallow aperture.
    vec4 source = texelFetch(uPicture,p,0);
    float depth = filmDepth(p,source.a);
    float defocus = depth < 0.999 ? min(1.45,abs(uClip.x-eyeDistance(depth)-uFocus)) : 0.16;
    float blur = (0.34+6.6*defocus)*uAperture + 1.6*uAperture*uAperture*uAperture;
    if (uHD && blur < 0.45) {
      outColor = vec4(vec3(displayFilm(source.rgb)),1.0);
      return;
    }
    vec2 filmPixel = vec2(uPixel.x/uPixel.y,1.0)/900.0;
    vec2 radius = filmPixel*blur;
    float lod = log2(max(1.0,0.49*radius.y/uPixel.y));
    vec3 light = textureLod(uPicture,uv,lod).rgb*2.0;
    float halo = 0.0;
    for (int i=0; i<10; i++) {
      light += textureLod(uPicture,uv+pupil[i]*radius,lod).rgb;
      halo += texture(uPicture,uv+filmPixel*3.8*pupil[i]).b;
    }
    vec3 film = light/12.0;
    film.b += 0.007*halo;
    outColor = vec4(vec3(displayFilm(film)),1.0);
  }
`;
