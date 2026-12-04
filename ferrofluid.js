import {
  DepthTexture,
  GLSL3,
  LatheGeometry,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  Scene,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  WebGLRenderer,
} from "./vendor/three.module.min.js";
import { cellShellMesh, sphereMesh } from "./geometry.js";
import { createSurfaceField } from "./surface-field.js";
import { cellsVertex, defocusFragment, edgeVertex, lensFragment, liquidFragment, peakVertex, sphereVertex, studioFragment, studioVertex, waterFragment } from "./shaders.js";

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

export function createFerrofluid(canvas, { readSpectrum, onStatus }) {
  const renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance" });
  const scene = new Scene();
  const camera = new OrthographicCamera(-3, 3, 2.66, -2.66, 0.1, 55);
  camera.position.z = 17;
  const film = new WebGLRenderTarget(1, 1, {
    depthTexture: new DepthTexture(1, 1),
    samples: Math.min(renderer.capabilities.maxSamples, 4),
    minFilter: LinearMipmapLinearFilter,
    generateMipmaps: true,
  });
  const layers = new WebGLRenderTarget(1, 1, {
    count: 2, depthBuffer: false, minFilter: LinearMipmapLinearFilter, generateMipmaps: true,
  });
  const pixel = new Vector2(1, 1);
  const drawingSize = new Vector2();
  const focus = { value: 1.04 };
  const aperture = { value: 0.40 };
  const softenSilhouette = { value: false };
  const studio = { value: 1 };
  const layered = { value: true };
  const optics = {
    uPicture: { value: film.texture }, uDepth: { value: film.depthTexture }, uPixel: { value: pixel },
    uFocus: focus, uAperture: aperture, uSoftenSilhouette: softenSilhouette,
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
  const separateFocus = screenPass(defocusFragment, optics);
  const shot = screenPass(lensFragment, { ...optics, uStudio: studio, uLayered: layered,
    uMiddle: { value: layers.textures[0] }, uWide: { value: layers.textures[1] } });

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
  const axis = new Vector3();
  const crownField = new Vector3(0,1,0);
  const sphereHand = new Vector2();
  const surfaceTarget = new Vector3();
  const pointerPole = new Vector4(0,1,1,0);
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
  };
  const peakWidth = { value: 12 };
  const waterMotion = { value: 0 };
  const peakBands = new Float32Array(poleLayout.length);
  const poleMotion = poleLayout.map(() => ({ average: 0, peak: 0.35, lift: 0, velocity: 0 }));
  const poles = new Float32Array(4 * poleLayout.length);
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
      uniforms: { ...shared, uCloseup: { value: 0 }, ...uniforms },
    }));
    mesh.frustumCulled = false;
    return mesh;
  }

  const sphere = liquid(sphereMesh(), sphereVertex, {
    uFieldAxis: { value: crownField }, uPointerPole: { value: pointerPole },
  });
  const tipProfile = [[0,0], [0.017,0.043], [0.051,0.14], [0.104,0.32], [0.151,0.56], [0.196,1]];
  const tipGeometry = new LatheGeometry(tipProfile.map(([r,y]) => new Vector2(r,y)), 14);
  const leftTip = liquid(tipGeometry, edgeVertex, {});
  const rightTip = new Mesh(tipGeometry, leftTip.material);
  const peak = liquid(new PlaneGeometry(2, 2, 256, 176), peakVertex, {
    uPeakWidth: peakWidth,
    uCrest: { value: crest },
    uPoles: { value: poles },
    uWaterMotion: waterMotion,
  }, waterFragment);
  peak.material.transparent = true;
  peak.rotation.x = -1.31;
  const macroShot = { value: 0 };
  const cells = liquid(cellShellMesh(74,17), cellsVertex, {
    uCellWidth: cellWidth,
    uCloseup: { value: 1 },
    uMacro: macroShot,
    uHand: { value: hand },
    uCellDrag: { value: cellDrag },
  });
  scene.add(backdrop, sphere, peak, cells, leftTip, rightTip);

  let mode;
  let frame = 0;
  let lastFrame = 0;
  let halfWidth = 3;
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
  let facing = 0.42;
  let azimuth = 1.27;
  let fieldTail = 0;
  let cellSpin = 0;
  let shotAge = 0;
  let firstCellPhrase = true;
  let macroSide = 1;
  let macroTarget = 0;
  let macroProgress = 0;

  function spring(component, target, frequency, damping, dt) {
    const stiffness = frequency * frequency;
    const speed = (velocity[component] + dt * stiffness * (target - resonance[component]))
      / (1 + dt * (2 * damping * frequency + dt * stiffness));
    velocity[component] = speed;
    resonance[component] += dt * speed;
  }

  function requestFrame() {
    if (!frame && contextAvailable) frame = requestAnimationFrame(render);
  }

  function waveAtMagnet(time, strength, pole = 3) {
    const i = rippleIndex * 4;
    if (mode === "peak") {
      ripples[i] = crest.x + poles[4 * pole];
      ripples[i + 1] = crest.y + poles[4 * pole + 1];
    } else if (usingPointer) {
      ripples[i] = (hand.x*halfWidth-cells.position.x)/cells.scale.x;
      ripples[i+1] = (hand.y*camera.top-cells.position.y)/cells.scale.x;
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
    let strongestAttack = 0, emitter = 3;
    for (const [i, pole] of poleLayout.entries()) {
      const { x, depth, height, radius, band, speed, attack } = pole;
      const state = poleMotion[i];
      const energy = peakBands[band] ** 3.2;
      state.peak = Math.max(0.16, energy, state.peak*Math.exp(-0.27*dt));
      state.average += (energy-state.average)*(1-Math.exp(-(1.9+0.20*band)*dt));
      const contrast = (energy-state.average)/(0.14+0.64*state.peak);
      const sustain = energy/(0.22+0.78*state.peak);
      const target = Math.max(0,Math.min(1.22,0.88*sustain + attack*contrast));
      state.velocity = (state.velocity + dt*speed*speed*(target-state.lift))
        / (1 + dt*speed*(1.18+dt*speed));
      state.lift += dt*state.velocity;
      const lift = Math.max(0,state.lift);
      const recoil = Math.tanh(state.velocity*0.10);
      const sway = Math.sin(phase*(0.34+0.06*band) + 2.26*i);
      const pull = shared.uGrip.value * Math.max(0.09, 0.70 - 0.14*Math.abs(x));
      const sign = i%2 ? -1 : 1;
      const at = 4*i;
      poles[at] = spacing*(x + sign*(0.19*lift + 0.12*recoil) + 0.10*motion*sway);
      poles[at+1] = depth + 0.31*lift*sway + 0.22*recoil*sign;
      poles[at+2] = height*(1-0.63*motion) + (2.18+0.17*attack)*lift + pull;
      poles[at+3] = radius*Math.min(1.14,0.40+0.69*spacing)*(1+0.17*motion)/(1+0.30*lift+0.12*recoil);
      if (contrast > strongestAttack) { strongestAttack = contrast; emitter = i; }
    }
    if (impulse || (strongestAttack > 0.24 && time-lastRipple > 0.16)) {
      waveAtMagnet(time, impulse ? 0.26 : Math.min(0.75,0.20+0.53*strongestAttack), impulse ? 3 : emitter);
    }
  }

  function updateEdgeTips(phase) {
    const shortSide = 2*Math.min(halfWidth, camera.top);
    const turn = phase*0.63 + 0.44*magnet.x - 0.28*magnet.y;
    const drift = Math.sin(0.79*turn);
    const leftPass = 0.62*Math.cos(turn-0.42) + 0.38*Math.cos(0.53*phase + 0.34*magnet.y);
    const rightPass = 0.71*Math.cos(turn+0.58) + 0.29*Math.cos(0.52*phase + 0.38*magnet.x);
    const leftDepth = shortSide*(0.18*leftPass - 0.083 + 0.025*resonance.x);
    const rightDepth = shortSide*(0.15*rightPass - 0.064 + 0.025*resonance.z);
    // Their roots stay outside the crop. Both tips are real surfaces, one
    // behind the focus plane and the other close to it.
    leftTip.position.set(-halfWidth+shortSide*(0.065+0.036*drift), camera.top-Math.min(camera.top*0.15,leftDepth), -0.10);
    rightTip.position.set(halfWidth-shortSide*(0.048+0.032*Math.sin(turn+0.68)), camera.top-Math.min(camera.top*0.11,rightDepth), 0.97);
    leftTip.rotation.set(-0.14,0.31,0.58+0.26*drift+0.09*resonance.y);
    rightTip.rotation.set(0.28,-0.42,-0.73+0.22*Math.sin(turn-1.1));
    leftTip.scale.set(shortSide*0.53,shortSide*0.64,shortSide*0.45);
    rightTip.scale.set(shortSide*0.66,shortSide*0.57,shortSide*0.51);
  }

  function moveCellHand(dt) {
    const target = usingPointer ? pointer : magnet;
    hand.lerp(target, 1-Math.exp(-dt*29));
    // The patch under the mouse arrives first. The bulk follows with the
    // damped response of a mass pulled through a viscous liquid.
    const omega = 15;
    followStep.subVectors(hand,cellFollow).multiplyScalar(dt*omega*omega);
    followVelocity.add(followStep).multiplyScalar(1/(1+dt*(1.52*omega+dt*omega*omega)));
    cellFollow.addScaledVector(followVelocity,dt);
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
    const time = shared.uTime.value += dt;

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
    cellSpin += 0.31*advance*(1-0.94*cellDrag.z);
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
      const fieldX = usingPointer ? (halfWidth*magnet.x-sphere.position.x)/1.45 : magnet.x;
      const fieldY = usingPointer ? (camera.top*magnet.y-sphere.position.y)/1.45 : magnet.y;
      const lean = Math.min(1,Math.hypot(fieldX,fieldY));
      // Near the centre the field retains its bearing. A frontal mouse or a
      // quiet beat can turn the crown towards us without collapsing its fan.
      if (lean > 0.14) {
        const turn = Math.atan2(fieldY,fieldX)-azimuth;
        azimuth += Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-dt*(4+6*lean)));
      }
      const aim = usingPointer ? 0.73-0.52*lean : 0.44 + drive*(0.30*Math.cos(0.7*bearing+0.28*phase)-0.17);
      facing += (aim-facing)*(1-Math.exp(-dt*4.8));
      const spread = 0.84 + 0.29*lean;
      axis.set(spread*Math.cos(azimuth)+0.11*resonance.y, spread*Math.sin(azimuth)+0.09*resonance.x, facing).normalize();
      const heading = Math.atan2(axis.y,axis.x)-Math.PI/2;
      sphere.rotation.set(Math.asin(axis.z),0.15*Math.sin(phase*0.39)+0.15*resonance.y,heading,"ZXY");
      crownField.set(0.09*resonance.y+0.055*drive*Math.sin(phase*0.56),1,
        0.08*resonance.x-0.10*kick.value).normalize();
      const pan = Math.min(1, Math.max(0.24, (halfWidth-1.15)/1.20));
      const targetX = usingPointer ? halfWidth*(0.033+0.065*magnet.x) + 0.045*resonance.y
        : pan*(-0.22*magnet.x+0.35*drive*sway+0.16*resonance.y);
      const targetY = usingPointer ? -0.09+0.13*magnet.y+0.055*resonance.x
        : -0.25-0.11*magnet.y+0.18*resonance.x+0.13*kick.value;
      const follow = 1-Math.exp(-dt*9.0);
      sphere.position.x += (targetX-sphere.position.x)*follow;
      sphere.position.y += (targetY-sphere.position.y)*follow;
      // Orthographic cursor ray hits the front of the drop, or its tangent
      // plane outside the silhouette. The shader attracts each tip from its root.
      sphereHand.lerp(pointer,1-Math.exp(-dt*25));
      const px = halfWidth*sphereHand.x, py = camera.top*sphereHand.y;
      const dx = px-sphere.position.x, dy = py-sphere.position.y;
      const z = 0.35 + Math.sqrt(Math.max(0,1.24*1.24-dx*dx-dy*dy));
      sphere.worldToLocal(surfaceTarget.set(px,py,z));
      const weight = pointerPole.w + (Number(usingPointer)-pointerPole.w)*(1-Math.exp(-dt*(usingPointer ? 18 : 6)));
      pointerPole.set(surfaceTarget.x,surfaceTarget.y,surfaceTarget.z,weight);
      updateEdgeTips(phase);
    } else if (mode === "peak") {
      crest.set(magnet.x * Math.min(halfWidth * (usingPointer ? 0.17 : 0.13), 1.4), magnet.y * 0.56);
      const excitation = Math.max(audioActive ? drive : 0, pressed ? shared.uGrip.value*0.78 : 0);
      waterMotion.value += (excitation-waterMotion.value)*(1-Math.exp(-dt*(excitation > waterMotion.value ? 12 : 4.3)));
      if (excitation === 0 && waterMotion.value < 0.001) waterMotion.value = 0;
      updatePoles(dt, phase, time);
      peak.position.y = -1.48 - 0.11 * resonance.x;
    } else {
      shotAge += dt;
      let nextShot = macroTarget;
      if (audioActive && firstCellPhrase) {
        nextShot = 1;
        firstCellPhrase = false;
      } else if (audioActive && shotAge > 2.25) {
        if (drive > 0.20 && shotAge > 6.4 && (hit > 0.18 || shotAge > 9.2)) nextShot = 1-macroTarget;
        else if (magnification.value > 0.66) nextShot = 1;
        else if (magnification.value < 0.39) nextShot = 0;
      }
      if (nextShot !== macroTarget) {
        macroTarget = nextShot;
        if (nextShot) macroSide = Math.cos(0.31*phase) < 0 ? -1 : 1;
        shotAge = 0;
      }
      const step = dt/1.85;
      macroProgress += Math.max(-step,Math.min(step,macroTarget-macroProgress));
      const close = macroShot.value = macroProgress*macroProgress*(3-2*macroProgress);
      const follow = cellDrag.z, free = 1-follow;
      const panX = 0.67-0.15*drive-0.16*close, panY = 0.67+0.08*drive-0.22*close;
      cells.scale.setScalar(1.10 + 0.11*level.value + 0.08*magnification.value + 0.66*close);
      cells.rotation.set(-0.27 - free*(0.54*magnet.y-0.32*drive*rock) - follow*0.65*cellFollow.y - (0.29-0.19*follow)*resonance.x,
        0.42 + cellSpin + free*0.61*magnet.x + follow*0.78*cellFollow.x + (0.44-0.32*follow)*resonance.y,
        -0.22 + free*(0.52*resonance.y+0.21*drive*rock) - 0.13*follow*cellDrag.x);
      const edgeFraming = Math.max(0,cells.scale.x*cellWidth.value-(0.65+0.13*Math.sin(0.24*phase))*halfWidth);
      const drift = drive*(1-close)*halfWidth*(0.12+0.18*Math.sin(0.21*phase+0.65))*(1-0.55*shared.uGrip.value);
      cells.position.set(free*(0.47*magnet.x + 0.63*drive*sway) + follow*panX*halfWidth*cellFollow.x
        + close*macroSide*edgeFraming + drift,
        0.13 + free*(0.32*magnet.y-0.41*drive*rock) + follow*panY*camera.top*cellFollow.y
        + (0.27-0.17*follow)*resonance.x + close*camera.top*0.25*Math.cos(0.24*phase), 0);
    }

    if (mode === "cells" && (hit || impulse)) {
      waveAtMagnet(time, impulse ? 0.19 : 0.09 + 0.63 * hit);
    }
    impulse = false;

    if (mode === "sphere") {
      const rack = drive*(0.30*Math.sin(0.72*phase) + 0.17*resonance.y + 0.16*kick.value);
      const focalDepth = 0.85 + 0.37*axis.z + rack;
      focus.value += (focalDepth-focus.value)*(1-Math.exp(-dt*4.3));
    } else {
      focus.value = mode === "cells" ? cellWidth.value*cells.scale.x*0.94 : 0.62;
    }
    renderer.setRenderTarget(film);
    renderer.render(scene, camera);
    if (layered.value) {
      renderer.setRenderTarget(layers);
      renderer.render(separateFocus,camera);
    }
    renderer.setRenderTarget(null);
    renderer.render(shot, camera);
    const settling = magnet.distanceToSquared(target) > 0.000002
      || Math.abs(grip - shared.uGrip.value) > 0.002 || music.lengthSq() > 0.000002;
    const cellSettling = mode === "cells" && (macroProgress !== macroTarget || followVelocity.lengthSq() > 0.00001 || Math.abs(cellDrag.z-Number(usingPointer)) > 0.002);
    const waterSettling = mode === "peak" && !pressed && waterMotion.value > 0;
    if (audioActive || settling || cellSettling || waterSettling || fieldTail > 0 ||
        level.value + kick.value > 0.001 || time - lastRipple < 3.2) requestFrame();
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
    camera.updateProjectionMatrix();
    peakWidth.value = Math.max(12, halfWidth + 5.0);
    cellWidth.value = Math.max(1.65, Math.min(2.48, halfWidth * 0.78));

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.8, Math.sqrt(2_450_000 / (width * height)));
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(drawingSize);
    film.setSize(drawingSize.x, drawingSize.y);
    layers.setSize(Math.ceil(drawingSize.x/2),Math.ceil(drawingSize.y/2));
    pixel.set(1 / drawingSize.x, 1 / drawingSize.y);
    requestFrame();
  }

  function setMode(nextMode) {
    if (nextMode === mode) return;
    mode = nextMode;
    sphere.visible = mode === "sphere";
    leftTip.visible = rightTip.visible = sphere.visible;
    peak.visible = mode === "peak";
    cells.visible = mode === "cells";
    studio.value = cells.visible ? 0 : 1;
    layered.value = !peak.visible;
    aperture.value = cells.visible ? 0.96 : mode === "sphere" ? 0.86 : 0.24;
    softenSilhouette.value = sphere.visible;
    cellDrag.set(0,0,0);
    followVelocity.set(0,0);
    ripples.fill(0);
    lastRipple = -5;
    if (!usingPointer) {
      magnet.set(mode === "sphere" ? 0.26 : 0, mode === "sphere" ? 0.84 : 0);
    }
    if (sphere.visible) {
      azimuth = 1.27; facing = 0.42; focus.value = 1.0;
      pointerPole.w = 0;
      sphereHand.copy(pointer);
      sphere.position.set(0,-0.32,0);
    }
    if (peak.visible) {
      waterMotion.value = 0;
      for (const state of poleMotion) Object.assign(state,{ average: 0, peak: 0.35, lift: 0, velocity: 0 });
    }
    if (cells.visible) { macroProgress = macroTarget = macroShot.value = 0; shotAge = 0; firstCellPhrase = true; }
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
    move(x, y) {
      pointer.set(x, y);
      if (!usingPointer) sphereHand.copy(pointer);
      usingPointer = true;
      fieldTail = 2.4;
      requestFrame();
    },
    release() {
      usingPointer = false;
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
