import {
  DepthTexture,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RawShaderMaterial,
  RedFormat,
  RGFormat,
  RGBAFormat,
  Scene,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  WebGLRenderer,
} from "./vendor/three.module.min.js";
import { createCellSurface, sphereMesh } from "./geometry.js";
import { createSurfaceField } from "./surface-field.js";
import { apertureFragment, aperturePairs, apertureRowsFragment, cellsFragment, cellsVertex, defocusFragment, lensFragment, liquidFragment, narrowFocusRadius, peakVertex, sphereVertex, studioFragment, studioVertex, waterFragment } from "./shaders.js";

// Low and high registers are interleaved across the pool. Each meniscus has
// its own mechanical response and sensitivity to the attack of a note.
const poleLayout = [
  { x: -3.00, depth:  0.48, height: 1.40, radius: 0.44, band: 6, speed: 30, attack: 1.02 },
  { x: -2.07, depth: -0.58, height: 1.72, radius: 0.57, band: 3, speed: 14, attack: 0.48 },
  { x: -1.06, depth:  0.77, height: 1.19, radius: 0.46, band: 1, speed: 12, attack: 0.35 },
  { x: -0.03, depth: -0.06, height: 2.00, radius: 0.80, band: 0, speed: 21, attack: 0.86 },
  { x:  0.88, depth: -0.76, height: 1.62, radius: 0.44, band: 5, speed: 26, attack: 0.94 },
  { x:  1.93, depth:  0.52, height: 1.39, radius: 0.57, band: 2, speed: 10, attack: 0.27 },
  { x:  2.95, depth: -0.23, height: 1.49, radius: 0.43, band: 4, speed: 18, attack: 0.62 },
];

// Combine adjacent Gaussian weights into one bilinear lookup. Offsets are in
// half-resolution texels; the same normalized kernel filters colour and alpha.
function setApertureKernel(kernel, radius) {
  const sigma = Math.max(0.3,0.5*radius);
  const step = Math.max(1,3*sigma/(2*aperturePairs));
  const limit = Math.min(2*aperturePairs,Math.ceil(3*sigma/step));
  const weight = i => Math.exp(-0.5*(i*step/sigma)**2);
  kernel.fill(0);
  kernel[1] = 1;
  let sum = 1;
  for (let i=1; i<=limit; i+=2) {
    const a = weight(i), b = i < limit ? weight(i+1) : 0;
    kernel[i+1] = (i+b/(a+b))*step;
    kernel[i+2] = a+b;
    sum += 2*(a+b);
  }
  for (let i=1; i<kernel.length; i+=2) kernel[i] /= sum;
}

export function createFerrofluid(canvas, { readSpectrum, onStatus }) {
  const renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance", antialias: false });
  const scene = new Scene();
  const camera = new OrthographicCamera(-3, 3, 2.66, -2.66, 0.1, 55);
  camera.position.z = 17;
  const dropCamera = new PerspectiveCamera(32, 1, 0.5, 40);
  dropCamera.position.z = 9.6;
  const clip = new Vector3();
  const film = new WebGLRenderTarget(1, 1, {
    depthTexture: new DepthTexture(1, 1),
    samples: Math.min(renderer.capabilities.maxSamples, 4),
  });
  // Two half floats store monochrome radiance and coverage in four bytes.
  // Keep the faint end of a defocused reflection through both filter passes.
  const linearAperture = renderer.extensions.has("EXT_color_buffer_float");
  const apertureTarget = linearAperture ? { format: RGFormat, type: HalfFloatType, depthBuffer: false } : { depthBuffer: false };
  const layers = new WebGLRenderTarget(1, 1, { ...apertureTarget, count: 4 });
  if (linearAperture) layers.textures[0].format = RGBAFormat; // The second pair holds the narrow exposure.
  const narrowFilm = linearAperture ? null : new WebGLRenderTarget(1, 1, apertureTarget);
  const blurred = new WebGLRenderTarget(1, 1, { ...apertureTarget, count: 3 });
  blurred.textures[2].format = RGFormat;
  blurred.textures[2].type = UnsignedByteType;
  const pixel = new Vector2(1, 1);
  const radii = new Vector2();
  const filmExtent = new Vector2();
  const hd = { value: false };
  const focus = { value: 1.04 };
  const aperture = { value: 0.40 };
  const softenSilhouette = { value: false };
  const studio = { value: 1 };
  const layered = { value: true };
  const optics = {
    uPicture: { value: film.texture }, uDepth: { value: film.depthTexture }, uPixel: { value: pixel },
    uFocus: focus, uAperture: aperture, uSoftenSilhouette: softenSilhouette, uClip: { value: clip },
    uFilmExtent: { value: filmExtent }, uRadii: { value: radii }, uHD: hd,
  };
  const screen = new PlaneGeometry(2, 2);
  function screenPass(fragmentShader, uniforms) {
    const pass = new Scene();
    const quad = new Mesh(screen, new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader: studioVertex, fragmentShader, uniforms, depthWrite: false, depthTest: false,
    }));
    quad.frustumCulled = false;
    pass.add(quad);
    return pass;
  }
  const apertureDefine = linearAperture ? "#define LINEAR_APERTURE\n" : "";
  const separateFocus = screenPass(apertureDefine + defocusFragment, optics);
  const narrowDefine = "#define NARROW_FOCUS\n";
  const separateNarrow = narrowFilm && screenPass(narrowDefine + defocusFragment, optics);
  const narrowKernel = { value: new Float32Array(2*(aperturePairs+1)) };
  function apertureRows(band) {
    const withNarrow = band === 0;
    const target = new WebGLRenderTarget(1, 1, { ...apertureTarget, count: withNarrow ? 4 : 3 });
    target.textures[2].format = RedFormat;
    target.textures[2].type = UnsignedByteType;
    const kernel = { value: new Float32Array(2*(aperturePairs+1)) };
    const pass = screenPass(apertureDefine + (withNarrow ? narrowDefine : "") + apertureRowsFragment, {
      uKernel: kernel, uNarrow: narrowKernel, uNarrowFilm: { value: narrowFilm?.texture },
      uPixel: optics.uPixel, uPicture: optics.uPicture,
      uFar: { value: layers.textures[band] }, uNear: { value: layers.textures[band+2] } });
    return { target, pass, kernel };
  }
  const middleRows = apertureRows(0), wideRows = apertureRows(1);
  const blurAperture = screenPass(apertureDefine + apertureFragment, { uMiddle: middleRows.kernel, uWide: wideRows.kernel,
    uNarrow: narrowKernel, uNarrowRow: { value: middleRows.target.textures[3] },
    uFarMiddle: { value: middleRows.target.textures[0] }, uNearMiddle: { value: middleRows.target.textures[1] },
    uMaskMiddle: { value: middleRows.target.textures[2] }, uFarWide: { value: wideRows.target.textures[0] },
    uNearWide: { value: wideRows.target.textures[1] }, uMaskWide: { value: wideRows.target.textures[2] } });
  const shot = screenPass(apertureDefine + lensFragment, { ...optics, uStudio: studio, uLayered: layered,
    uFarFilm: { value: blurred.textures[0] }, uNearFilm: { value: blurred.textures[1] }, uMasks: { value: blurred.textures[2] } });

  const pointer = new Vector2();
  const hand = new Vector2();
  const cellFollow = new Vector2();
  const followVelocity = new Vector2();
  const followStep = new Vector2();
  const cellDrag = new Vector3();
  const magnet = new Vector2(0.26, 0.84);
  const sweep = new Vector2();
  const direction = new Vector2(0.48, -0.69);
  const returnPole = new Vector2(-0.6, 0.4);
  const forces = new Vector4();
  const field = createSurfaceField(renderer, camera, studioVertex, magnet, returnPole, forces);
  const crownField = new Vector3(0,1,0);
  const fieldHand = new Vector2();
  const fieldVelocity = new Vector2();
  const sphereHand = new Vector2();
  const sphereHandVelocity = new Vector2();
  const handDirection = new Vector3();
  const crownDirection = new Vector3();
  const turn = new Quaternion();
  const needleBursts = new Float32Array(8);
  const pointerPole = new Vector4(0,1,1,0);
  const radialField = { value: 0 };
  const crest = new Vector2();
  const spectrum = new Vector4();
  const music = new Vector3();
  const resonance = new Vector3();
  const velocity = new Vector3();
  const travel = { value: 0 };
  const magnification = { value: 0 };
  const ripples = new Float32Array(16);
  const level = { value: 0 };
  const kick = { value: 0 };
  const shared = {
    uTime: { value: 0 },
    uMusic: { value: music },
    uMagnet: { value: magnet },
    uGrip: { value: 0 },
    uRipples: { value: ripples },
    uLevel: level,
    uKick: kick,
    uSurface: field.surface,
    uResonance: { value: resonance },
    uTravel: travel,
    uMacro: magnification,
    uHD: hd,
  };
  const peakWidth = { value: 12 };
  const waterMotion = { value: 0 };
  const peakBands = new Float32Array(poleLayout.length);
  const restingPole = { average: 0, peak: 0.35, lift: 0, velocity: 0, energy: 0, strike: 0, bend: 0, swing: 0 };
  const poleMotion = poleLayout.map(() => ({ ...restingPole }));
  const poles = new Float32Array(4 * poleLayout.length);
  const poleLean = new Float32Array(2 * poleLayout.length);
  const cellWidth = { value: 1.85 };

  const backdrop = new Mesh(new PlaneGeometry(2, 2), new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: studioVertex,
    fragmentShader: studioFragment,
    depthWrite: false,
    depthTest: false,
    uniforms: { uStudio: studio, uLayered: layered },
  }));
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -1;

  function liquid(geometry, vertexShader, uniforms, fragmentShader = liquidFragment) {
    const mesh = new Mesh(geometry, new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: { ...shared, ...uniforms },
    }));
    mesh.frustumCulled = false;
    return mesh;
  }

  const sphere = liquid(undefined, sphereVertex, {
    uFieldAxis: { value: crownField }, uPointerPole: { value: pointerPole }, uRadialField: radialField,
    uBursts: { value: needleBursts },
  });
  const bodyAngles = sphere.rotation.clone();
  const peak = liquid(undefined, peakVertex, {
    uPeakWidth: peakWidth,
    uCrest: { value: crest },
    uPoles: { value: poles },
    uPoleLean: { value: poleLean },
    uWaterMotion: waterMotion,
  }, waterFragment);
  peak.material.transparent = true;
  peak.rotation.x = -1.31;
  const macroShot = { value: 0 };
  const cellKick = { value: 0 };
  const cellSurface = createCellSurface();
  const cells = liquid(undefined, cellsVertex, {
    uCellSites: { value: cellSurface.sites },
    uCellWidth: cellWidth,
    uMacro: macroShot,
    uKick: cellKick,
    uHand: { value: hand },
    uCellDrag: { value: cellDrag },
  }, cellsFragment);
  cells.scale.setScalar(1.12);
  cells.rotation.set(-0.27,0.42,-0.22);
  cells.position.y = 0.13;
  const cellAngles = cells.rotation.clone();
  const cellOrientation = cells.quaternion.clone();
  const cellPan = new Vector3();
  scene.add(backdrop, sphere, peak, cells);
  const surfaces = {
    sphere: { mesh: sphere, create: sphereMesh, versions: [] },
    peak: { mesh: peak, create: detailed => new PlaneGeometry(2,2,detailed ? 544 : 384,detailed ? 336 : 240), versions: [] },
    cells: { mesh: cells, create: cellSurface.createGeometry, versions: [] },
  };

  let mode;
  let frame = 0;
  let lastFrame = 0;
  let halfWidth = 3;
  let targetZoom = 1;
  let bassAverage = 0;
  let levelAverage = 0;
  let midAverage = 0;
  let highAverage = 0;
  let recentPeak = 0.20;
  let phraseLevel = 0;
  let lastRise = 0;
  let lastKick = -5;
  let lastRipple = -5;
  let rippleIndex = 0;
  let contextAvailable = true;
  let usingPointer = false;
  let pressed = false;
  let impulse = false;
  let lastTurn = -5;
  let bearing = -0.94;
  let burstStart = -Infinity;
  let burstSlot = 0;
  let burstBearing = 0.76;
  let fieldTail = 0;
  let cellSpin = 0;
  let cellPhase = 0;
  let cellPace = 0;
  let cellScrub = 0;

  function spring(component, target, frequency, damping, dt) {
    const stiffness = frequency * frequency;
    const speed = (velocity[component] + dt * stiffness * (target - resonance[component]))
      / (1 + dt * (2 * damping * frequency + dt * stiffness));
    velocity[component] = speed;
    resonance[component] += dt * speed;
  }

  function followPoint(point,target,speed,frequency,drag,dt) {
    followStep.subVectors(target,point).multiplyScalar(dt*frequency*frequency);
    speed.add(followStep).multiplyScalar(1/(1+dt*frequency*(drag+dt*frequency)));
    point.addScaledVector(speed,dt);
  }

  // Project the hand onto the near hemisphere in scene units. Beyond the
  // limb the hyperbolic continuation keeps the direction and slope continuous.
  function sphereBearing(point, size, direction) {
    const hx = (filmExtent.x*point.x-sphere.position.x)/(1.12*size);
    const hy = (filmExtent.y*point.y-sphere.position.y)/(1.12*size);
    const r = Math.hypot(hx,hy);
    const z = r < Math.SQRT1_2 ? Math.sqrt(1-r*r) : 0.5/r;
    direction.set(hx,hy,z).normalize();
    return r;
  }

  function resetSphereHand() {
    fieldHand.copy(pointer);
    sphereHand.copy(pointer);
    fieldVelocity.set(0,0);
    sphereHandVelocity.set(0,0);
  }

  function moveSphereHand(dt) {
    followPoint(fieldHand,pointer,fieldVelocity,28,1.68,dt);
    followPoint(sphereHand,fieldHand,sphereHandVelocity,9,1.90,dt);
  }

  function requestFrame() {
    if (!frame && contextAvailable) frame = requestAnimationFrame(render);
  }

  function updateNeedleBursts(time, audible, attack) {
    const elapsed = time - burstStart;
    // Let a cluster open before the next onset hands the pressure to another side.
    if (audible && elapsed > 0.39 && (attack || elapsed > 1.28-0.32*music.y)) {
      burstSlot = 4 - burstSlot;
      burstBearing = (burstBearing + 2.40 + 0.46*(music.y-music.x)) % (Math.PI*2);
      const z = 0.18 + 0.34*Math.sin(2*burstBearing + 0.90*music.z);
      const rim = Math.sqrt(1-z*z);
      needleBursts.set([rim*Math.cos(burstBearing), rim*Math.sin(burstBearing), z, 0], burstSlot);
      burstStart = time;
    }
    if (Number.isFinite(burstStart)) {
      const t = Math.min(1, (time-burstStart)/0.34);
      const rise = t*t*(3-2*t);
      const previous = 4-burstSlot;
      needleBursts[burstSlot+3] = rise;
      needleBursts[previous+3] = Math.hypot(needleBursts[previous],needleBursts[previous+1]) > 0 ? 1-rise : 0;
      if (!audible && radialField.value === 0) {
        needleBursts.fill(0);
        burstStart = -Infinity;
      }
    }
  }

  function waveAtMagnet(time, strength, pole = 3) {
    const i = rippleIndex * 4;
    if (mode === "peak") {
      ripples[i] = crest.x + poles[4 * pole];
      ripples[i + 1] = crest.y + poles[4 * pole + 1];
    } else if (usingPointer) {
      ripples[i] = (hand.x*filmExtent.x-cells.position.x)/cells.scale.x;
      ripples[i+1] = (hand.y*filmExtent.y-cells.position.y)/cells.scale.x;
    } else {
      ripples[i] = magnet.x * cellWidth.value * 0.73;
      ripples[i + 1] = magnet.y * cellWidth.value * 0.73;
    }
    ripples[i + 2] = time;
    ripples[i + 3] = strength;
    rippleIndex = (rippleIndex + 1) % (ripples.length / 4);
    lastRipple = time;
  }

  function updatePoles(dt, phase, time) {
    const spacing = Math.min(1.28, halfWidth * 0.255);
    const motion = waterMotion.value;
    const loudest = Math.max(...peakBands) ** 3.6;
    let strongestAttack = 0, emitter = 3;
    for (const [i, pole] of poleLayout.entries()) {
      const { x, depth, height, radius, band, speed, attack } = pole;
      const state = poleMotion[i];
      const energy = peakBands[band] ** 3.6;
      state.peak = Math.max(0.12,energy,state.peak*Math.exp(-0.27*dt));
      state.average += (energy-state.average)*(1-Math.exp(-(1.45+0.19*band)*dt));
      const contrast = (energy-state.average)/(0.10+0.66*state.peak);
      const onset = Math.max(0,energy-state.energy)/((0.055+0.58*state.peak)*Math.max(1,dt*55));
      state.strike = Math.max(Math.min(1,onset),state.strike*Math.exp(-(4.0+0.63*band)*dt));
      state.energy = energy;
      const share = energy/(0.075+0.925*loudest);
      const sustain = energy/(0.18+0.82*state.peak)*(0.49+0.51*share);
      const target = Math.max(0,Math.min(1.24,0.98*sustain-0.09+(0.75+0.69*attack)*contrast+0.65*attack*state.strike));
      state.velocity = (state.velocity + dt*speed*speed*(target-state.lift))
        / (1 + dt*speed*(1.18+dt*speed));
      state.lift += dt*state.velocity;
      const lift = Math.max(0,state.lift);
      const recoil = Math.tanh(state.velocity*0.10);
      const sway = Math.sin(phase*(0.34+0.06*band) + 2.26*i);
      const pull = shared.uGrip.value * Math.max(0.09, 0.70 - 0.14*Math.abs(x));
      const sign = i%2 ? -1 : 1;
      // The foot carries the weight. An attack throws the upper column to
      // one side; when the band falls its momentum carries it past upright.
      const bendTarget = motion*Math.tanh(2.8*contrast + 1.25*state.strike + 0.80*recoil + 0.46*lift*sway);
      const frequency = 6.5+0.34*speed;
      state.swing = (state.swing+dt*frequency*frequency*(bendTarget-state.bend))
        /(1+dt*frequency*(0.79+dt*frequency));
      state.bend += dt*state.swing;
      poleLean[2*i] = motion*spacing*sign*(0.68+0.16*attack)*state.bend;
      poleLean[2*i+1] = motion*0.32*(sway*state.bend-sign*recoil);
      const at = 4*i;
      poles[at] = spacing*(x + sign*(0.11*lift - 0.08*motion*state.bend) + 0.13*motion*sway);
      poles[at+1] = depth + 0.36*lift*sway + 0.22*recoil*sign;
      poles[at+2] = height*(1-0.83*motion) + (2.67+0.32*attack)*lift + pull;
      poles[at+3] = radius*Math.min(1.14,0.40+0.69*spacing)*(1+0.31*motion)/(1+0.57*lift+0.095*recoil);
      if (contrast > strongestAttack) { strongestAttack = contrast; emitter = i; }
    }
    if (impulse || (strongestAttack > 0.24 && time-lastRipple > 0.16)) {
      waveAtMagnet(time, impulse ? 0.26 : Math.min(0.75,0.20+0.53*strongestAttack), impulse ? 3 : emitter);
    }
  }

  function moveCellHand(dt) {
    const target = usingPointer ? pointer : magnet;
    hand.lerp(target, 1-Math.exp(-dt*29));
    // The patch under the mouse arrives first. The bulk follows with the
    // damped response of a mass pulled through a viscous liquid.
    followPoint(cellFollow,hand,followVelocity,15,1.52,dt);
    const amount = Number(usingPointer);
    cellDrag.z += (amount-cellDrag.z)*(1-Math.exp(-dt*(usingPointer ? 13 : 5)));
    const speed = followVelocity.length();
    cellDrag.x = followVelocity.x/(1.6+speed);
    cellDrag.y = followVelocity.y/(1.6+speed);
  }

  function render(now) {
    frame = 0;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 1 / 60;
    lastFrame = now;
    if (camera.zoom !== targetZoom) {
      const remaining = (camera.zoom-targetZoom)*Math.exp(-18*dt);
      updateProjection(Math.abs(remaining) < 0.0001 ? targetZoom : targetZoom+remaining);
    }
    const time = shared.uTime.value += dt;
    let cellViewMoving = false;

    const audioActive = readSpectrum(spectrum, mode === "peak" ? peakBands : undefined);
    // The RMS envelope controls sustained motion. A separate, faster onset
    // envelope drives impacts so a loud held note and a drum hit feel different.
    const rms = Math.max(0, spectrum.w - 0.003);
    recentPeak = audioActive ? Math.max(rms, recentPeak * Math.exp(-dt * 0.16)) : 0.20;
    const visualGain = 1 + 1.65 * Math.max(0, 1 - recentPeak / 0.37);
    const volume = 1 - Math.exp(-3.1 * rms * visualGain);
    phraseLevel += (volume - phraseLevel) * (1 - Math.exp(-dt * 0.85));
    const accent = audioActive ? Math.max(-1, Math.min(1, 3.5 * (volume - phraseLevel))) : 0;
    const bassRise = Math.max(0, spectrum.x - bassAverage);
    const volumeRise = Math.max(0, volume - levelAverage);
    const midRise = Math.max(0, spectrum.y - midAverage);
    const highRise = Math.max(0, spectrum.z - highAverage);
    const rise = 0.69 * bassRise + 0.73 * volumeRise;
    const baselineResponse = 1 - Math.exp(-dt * 3.7);
    bassAverage += (spectrum.x - bassAverage) * baselineResponse;
    levelAverage += (volume - levelAverage) * baselineResponse;
    midAverage += (spectrum.y - midAverage) * (1 - Math.exp(-dt * 4.1));
    highAverage += (spectrum.z - highAverage) * (1 - Math.exp(-dt * 6.2));

    let hit = 0;
    if (audioActive && volume > 0.08 && rise > 0.077 && rise > lastRise + 0.008 && time - lastKick > 0.112) {
      hit = Math.min(1, (rise - 0.040) * 4.65);
      lastKick = time;
      velocity.x += 6.8 * hit;
      if (time - lastTurn > 0.42 && hit > 0.27) {
        bearing += 1.81 + 1.52 * (spectrum.y - spectrum.z) + 0.69 * hit;
        direction.set(Math.cos(bearing), Math.sin(bearing));
        velocity.y += direction.x * (2.0 + 3.4 * hit);
        lastTurn = time;
      }
    }
    lastRise = rise;
    kick.value = Math.max(hit, kick.value * Math.exp(-dt * 6.4));
    const levelResponse = 1 - Math.exp(-dt * (volume > level.value ? 21 : 7.8));
    level.value += (volume - level.value) * levelResponse;

    const targetBass = Math.min(1, 0.78 * spectrum.x ** 1.55 + 2.1 * bassRise);
    const bassResponse = 1 - Math.exp(-dt * (targetBass > music.x ? 33 : 10));
    const response = 1 - Math.exp(-dt * 10);
    music.x += (targetBass - music.x) * bassResponse;
    music.y += (spectrum.y ** 1.6 - music.y) * response;
    music.z += (spectrum.z ** 1.6 - music.z) * response;

    const drive = Math.min(1, 1.30 * level.value + 0.72 * kick.value);
    const advance = dt * drive * (1.18 + 2.5 * music.x + 2.1 * music.y);
    travel.value += advance;
    if (mode === "cells") cellSpin += 0.12*advance*(1-0.94*cellDrag.z);
    const phase = travel.value;
    const rock = Math.sin(phase);
    const sway = Math.sin(phase * 0.61 + 0.85);
    spring("x", 0.66 * level.value + 2.0 * bassRise + 0.46 * kick.value + 0.52 * accent, 13.0, 0.38, dt);
    spring("y", drive * (0.62 * direction.x + 0.58 * sway) + 1.5 * midRise * direction.y, 7.8, 0.43, dt);
    spring("z", Math.min(1.45, (1.8 * highRise + 0.68 * music.z) * Math.min(1, volume * 5)), 24, 0.37, dt);
    const zoomTarget = drive * (0.45 + 0.39 * Math.sin(phase * 0.19 + bearing * 0.23)
                                + 0.16 * Math.sin(phase * 0.48 + 2.0 * music.y));
    magnification.value += (zoomTarget - magnification.value) * (1 - Math.exp(-dt * 1.65));
    sweep.set(
      drive * (0.80 * direction.x + 0.46 * rock + 0.29 * resonance.y),
      drive * (0.86 * direction.y + 0.49 * sway - 0.18 * resonance.x),
    ).clampScalar(-1, 1);
    const target = usingPointer ? pointer : audioActive && drive > 0.002 ? sweep : magnet;
    magnet.lerp(target, response);
    if (mode === "cells") moveCellHand(dt);
    const grip = Number(pressed);
    shared.uGrip.value += (grip - shared.uGrip.value) * response;
    const poleFollow = 1 - Math.exp(-dt * 5.3);
    returnPole.x += ((-0.71 * magnet.y + 0.31 * drive * sway) - returnPole.x) * poleFollow;
    returnPole.y += ((0.81 * magnet.x + 0.23 * drive * rock) - returnPole.y) * poleFollow;
    if (drive > 0.002 || impulse) fieldTail = 2.4;
    else fieldTail = Math.max(0, fieldTail - dt);
    const brush = mode === "cells" ? cellDrag.z*(0.22+0.43*Math.hypot(cellDrag.x,cellDrag.y)) : Number(usingPointer)*0.20;
    forces.set(0.65 * level.value + 0.58 * music.x, music.y * drive + midRise,
      resonance.z, kick.value + shared.uGrip.value * 0.67 + brush);
    field.advance(fieldTail > 0 ? dt : 0);

    if (mode === "sphere") {
      const energy = level.value + 0.12*Math.max(music.x,music.y,music.z);
      const audible = audioActive ? Math.min(1,Math.max(0,(energy-0.012)/0.24)) : 0;
      const load = audible*audible*(3-2*audible);
      const responseRate = load > radialField.value ? 30 : audioActive ? 0.95 : 6.5;
      radialField.value += (load-radialField.value)*(1-Math.exp(-dt*responseRate));
      if (load === 0 && radialField.value < 0.0005) radialField.value = 0;
      const sound = radialField.value;
      updateNeedleBursts(time, audioActive && energy > 0.026, hit > 0.14 || midRise > 0.12 || highRise > 0.14);
      const framedScale = Math.min(1,Math.max(0.74,0.94*Math.min(camera.top,halfWidth)/2.35));
      const size = sphere.scale.x + (1.055+sound*(framedScale-1.055)-sphere.scale.x)*(1-Math.exp(-dt*6));
      sphere.scale.setScalar(size);
      crownField.set(0.09*resonance.y+0.055*drive*Math.sin(phase*0.56),1,
        0.08*resonance.x-0.10*kick.value).normalize();
      const pan = Math.min(1, Math.max(0.24, (halfWidth-1.15)/1.20));
      const targetX = usingPointer ? 0.065*magnet.x + 0.045*resonance.y
        : pan*(-0.22*sweep.x+0.35*drive*sway+0.16*resonance.y);
      const targetY = usingPointer ? -0.25+0.055*magnet.y+0.055*resonance.x
        : -0.25-0.11*sweep.y+0.18*resonance.x+0.13*kick.value;
      const follow = 1-Math.exp(-dt*9.0);
      sphere.position.x += (targetX*(1-0.66*sound)-sphere.position.x)*follow;
      sphere.position.y += (targetY*(1-0.72*sound)-sphere.position.y)*follow;
      const weight = pointerPole.w + (Number(usingPointer)-pointerPole.w)*(1-Math.exp(-dt*(usingPointer ? 14 : 6)));
      if (usingPointer) moveSphereHand(dt);
      // The mass has a small, delayed tilt. The field itself can travel
      // across the entire visible hemisphere in camera coordinates.
      sphereBearing(sphereHand,size,handDirection);
      bodyAngles.set(0.40 - 0.075*weight*handDirection.y + 0.065*drive*rock,
        0.095*weight*handDirection.x + 0.08*resonance.y,
        -0.30 + 0.035*weight*handDirection.x + 0.09*drive*sway,"ZXY");
      sphere.quaternion.slerp(turn.setFromEuler(bodyAngles),1-Math.exp(-dt*8));
      if (usingPointer) {
        const radius = sphereBearing(fieldHand,size,handDirection);
        const reach = 0.97 + 0.69*radius*radius/(0.67+radius*radius);
        handDirection.applyQuaternion(turn.copy(sphere.quaternion).invert()).multiplyScalar(reach);
        pointerPole.set(handDirection.x,handDirection.y,handDirection.z,weight);
      }
      pointerPole.w = weight;
      handDirection.copy(pointerPole).normalize().applyQuaternion(sphere.quaternion);
      crownDirection.copy(crownField).applyQuaternion(sphere.quaternion).lerp(handDirection,weight);
      const rack = drive*(0.30*Math.sin(0.72*phase) + 0.17*resonance.y + 0.16*kick.value);
      const focalDepth = size*(0.52 + 0.41*(1-sound)*crownDirection.z + 0.24*rack);
      focus.value += (focalDepth-focus.value)*(1-Math.exp(-dt*5.0));
      aperture.value = 0.93-0.13*sound;
    } else if (mode === "peak") {
      const reachX = usingPointer ? 0.17*filmExtent.x : 0.13*halfWidth;
      crest.set(magnet.x*Math.min(reachX,1.4), magnet.y*0.56/(usingPointer ? camera.zoom : 1));
      const excitation = Math.max(audioActive ? drive : 0, pressed ? shared.uGrip.value*0.78 : 0);
      waterMotion.value += (excitation-waterMotion.value)*(1-Math.exp(-dt*(excitation > waterMotion.value ? 12 : 4.3)));
      if (excitation === 0 && waterMotion.value < 0.001) waterMotion.value = 0;
      updatePoles(dt, phase, time);
      peak.position.y = -1.48 - 0.11 * resonance.x;
    } else {
      cellKick.value += (kick.value-cellKick.value)*(1-Math.exp(-dt*(kick.value>cellKick.value ? 11 : 6)));
      const pace = audioActive ? 0.45+0.34*drive+0.13*music.y : 0;
      cellPace += (pace-cellPace)*(1-Math.exp(-dt*4));
      if (!audioActive && cellPace < 0.001) cellPace = 0;
      const scrub = Math.max(-1.25*dt,Math.min(1.25*dt,cellScrub*(1-Math.exp(-dt*7))));
      cellScrub -= scrub;
      cellPhase += dt*cellPace+scrub;
      const close = macroShot.value = 0.5-0.5*Math.cos(cellPhase);
      cellSurface.update(close);
      const follow = cellDrag.z, free = 1-follow;
      const ease = 1-Math.exp(-dt*5.5);
      const size = 1.12 + 0.07*level.value + 0.30*close;
      cells.scale.setScalar(cells.scale.x+(size-cells.scale.x)*ease);
      const pitch = -0.27 - free*(0.24*magnet.y-0.13*drive*rock) - follow*0.65*cellFollow.y - 0.12*resonance.x;
      const yaw = 0.42+cellSpin + free*0.26*magnet.x + follow*0.78*cellFollow.x + 0.14*resonance.y;
      const roll = -0.22 + free*(0.16*resonance.y+0.09*drive*rock) - 0.13*follow*cellDrag.x;
      cellOrientation.setFromEuler(cellAngles.set(pitch,yaw,roll));
      cells.quaternion.slerp(cellOrientation,ease);
      const panX = free*(0.22*magnet.x+0.27*drive*sway) + follow*(0.67-0.16*close)*filmExtent.x*cellFollow.x;
      const panY = 0.13 + free*(0.18*magnet.y-0.20*drive*rock) + follow*(0.67-0.18*close)*filmExtent.y*cellFollow.y;
      cellPan.set(panX,panY+0.12*resonance.x,0);
      cells.position.lerp(cellPan,ease);
      cellViewMoving = Math.abs(size-cells.scale.x) > 0.0005 || cells.position.distanceToSquared(cellPan) > 0.00000025
        || 1-Math.abs(cells.quaternion.dot(cellOrientation)) > 0.0000001;
    }

    if (mode === "cells" && (hit || impulse)) {
      waveAtMagnet(time, impulse ? 0.19 : 0.09 + 0.63 * hit);
    }
    impulse = false;

    if (mode !== "sphere") {
      focus.value = mode === "cells" ? cellWidth.value*cells.scale.x*0.94 : 0.62;
    }
    renderer.setRenderTarget(film);
    renderer.render(scene, sphere.visible ? dropCamera : camera);
    if (layered.value) {
      renderer.setRenderTarget(layers);
      renderer.render(separateFocus,camera);
      if (separateNarrow) {
        renderer.setRenderTarget(narrowFilm);
        renderer.render(separateNarrow,camera);
      }
      renderer.setRenderTarget(middleRows.target);
      renderer.render(middleRows.pass,camera);
      renderer.setRenderTarget(wideRows.target);
      renderer.render(wideRows.pass,camera);
      renderer.setRenderTarget(blurred);
      renderer.render(blurAperture,camera);
    }
    renderer.setRenderTarget(null);
    renderer.render(shot, camera);
    const settling = magnet.distanceToSquared(target) > 0.000002
      || Math.abs(grip - shared.uGrip.value) > 0.002 || music.lengthSq() > 0.000002;
    const cellSettling = mode === "cells" && (cellViewMoving || cellPace > 0 || Math.abs(cellScrub) > 0.0001 || followVelocity.lengthSq() > 0.00001 || Math.abs(cellDrag.z-Number(usingPointer)) > 0.002);
    const waterSettling = mode === "peak" && !pressed && waterMotion.value > 0;
    if (camera.zoom !== targetZoom || audioActive || settling || cellSettling || waterSettling || fieldTail > 0 ||
        level.value + kick.value > 0.001 || time - lastRipple < 3.2) requestFrame();
  }

  function updateAperture() {
    setApertureKernel(narrowKernel.value,narrowFocusRadius*film.height/1800);
    setApertureKernel(middleRows.kernel.value,radii.x*film.height/1800);
    setApertureKernel(wideRows.kernel.value,radii.y*film.height/1800);
  }

  function configureSurface() {
    const { mesh, create, versions } = surfaces[mode];
    const quality = Number(hd.value);
    mesh.geometry = versions[quality] ??= create(hd.value);
    const samples = hd.value ? 0 : Math.min(renderer.capabilities.maxSamples,4);
    if (film.samples !== samples || film.texture.generateMipmaps !== peak.visible) {
      film.samples = samples;
      film.texture.generateMipmaps = peak.visible;
      film.texture.minFilter = peak.visible ? LinearMipmapLinearFilter : LinearFilter;
      film.dispose();
    }
  }

  function updateProjection(zoom) {
    camera.zoom = dropCamera.zoom = zoom;
    camera.updateProjectionMatrix();
    dropCamera.updateProjectionMatrix();
    filmExtent.set(halfWidth/zoom,camera.top/zoom);
    peakWidth.value = Math.max(12,filmExtent.x+5);
  }

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height || !contextAvailable) return;

    const aspect = width / height;
    const halfHeight = Math.max(2.66, 1.43 / aspect);
    halfWidth = halfHeight * aspect;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    dropCamera.aspect = aspect;
    dropCamera.fov = Math.atan(halfHeight/dropCamera.position.z)*360/Math.PI;
    updateProjection(camera.zoom);
    cellWidth.value = Math.max(1.65, Math.min(2.48, halfWidth * 0.78));

    const nativeRatio = window.devicePixelRatio || 1;
    const normalRatio = Math.min(nativeRatio,2,Math.sqrt(4_800_000/(width*height)));
    const filmRatio = Math.min(normalRatio*(hd.value ? Math.SQRT2 : 1),
      renderer.capabilities.maxTextureSize/Math.max(width,height));
    // Keep the display at its native scale while the lens resolves the HD film.
    renderer.setPixelRatio(Math.min(nativeRatio,filmRatio));
    renderer.setSize(width, height, false);
    film.setSize(Math.max(1,Math.floor(width*filmRatio)),Math.max(1,Math.floor(height*filmRatio)));
    layers.setSize(Math.ceil(film.width/2),Math.ceil(film.height/2));
    narrowFilm?.setSize(layers.width,layers.height);
    middleRows.target.setSize(layers.width,layers.height);
    wideRows.target.setSize(layers.width,layers.height);
    blurred.setSize(layers.width,layers.height);
    pixel.set(1/film.width,1/film.height);
    updateAperture();
    requestFrame();
  }

  function setMode(nextMode) {
    if (nextMode === mode) return;
    mode = nextMode;
    sphere.visible = mode === "sphere";
    peak.visible = mode === "peak";
    cells.visible = mode === "cells";
    configureSurface();
    studio.value = cells.visible ? 0 : 1;
    layered.value = !peak.visible;
    aperture.value = cells.visible ? 0.96 : mode === "sphere" ? 0.93 : 0.24;
    softenSilhouette.value = sphere.visible;
    radii.set(sphere.visible ? 4.6 : 4.8,sphere.visible ? 13.6 : 16.5);
    updateAperture();
    const activeCamera = sphere.visible ? dropCamera : camera;
    clip.set(activeCamera.position.z,activeCamera.near,activeCamera.far);
    cellDrag.set(0,0,0);
    followVelocity.set(0,0);
    ripples.fill(0);
    lastRipple = -5;
    if (!usingPointer) {
      magnet.set(mode === "sphere" ? 0.26 : 0, mode === "sphere" ? 0.84 : 0);
    }
    if (sphere.visible) {
      focus.value = 0.65;
      pointerPole.w = 0;
      radialField.value = 0;
      burstStart = -Infinity;
      needleBursts.fill(0);
      sphere.rotation.set(0.40,0,-0.30,"ZXY");
      resetSphereHand();
      sphere.scale.setScalar(1.055);
      sphere.position.set(0,-0.32,0);
    }
    if (peak.visible) {
      waterMotion.value = 0;
      for (const state of poleMotion) Object.assign(state,restingPole);
    }
    if (cells.visible) { cellPace = 0; cellScrub = 0; }
    hand.copy(magnet);
    cellFollow.copy(magnet);
    requestFrame();
  }

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    contextAvailable = false;
    cancelAnimationFrame(frame);
    frame = 0;
    onStatus("Восстанавливаем графику…");
  });

  canvas.addEventListener("webglcontextrestored", () => {
    contextAvailable = true;
    field.reset();
    onStatus("");
    resize();
  });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  setMode("sphere");
  resize();

  return {
    requestFrame,
    setMode,
    get zoom() { return targetZoom; },
    setZoom(value) {
      if (!Number.isFinite(value)) return;
      const next = Math.max(0.85,Math.min(1.20,value));
      if (next === targetZoom) return;
      targetZoom = next;
      requestFrame();
    },
    setHD(enabled) {
      if (enabled === hd.value) return;
      hd.value = enabled;
      configureSurface();
      resize();
    },
    move(x, y) {
      if (mode === "cells" && usingPointer) cellScrub += 1.95*(x-pointer.x)+0.30*(y-pointer.y);
      pointer.set(x, y);
      if (!usingPointer) resetSphereHand();
      usingPointer = true;
      fieldTail = 2.4;
      requestFrame();
    },
    release({ cancelImpulse = false } = {}) {
      usingPointer = false;
      if (cancelImpulse) impulse = false;
      fieldTail = 2.4;
      requestFrame();
    },
    setPressed(active) {
      if (active && !pressed) impulse = true;
      pressed = active;
      fieldTail = 2.4;
      requestFrame();
    },
  };
}
