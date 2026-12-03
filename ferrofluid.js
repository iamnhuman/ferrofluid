import {
  DepthTexture,
  GLSL3,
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
import { cellsVertex, lensFragment, liquidFragment, peakVertex, sphereVertex, studioFragment, studioVertex, waterFragment } from "./shaders.js";

// Cross-pool position, depth, resting height, foot radius, then the three band weights.
const poleLayout = [
  [-3.00,  0.48, 1.40, 0.44, 0.13, 0.45, 1.12],
  [-2.07, -0.58, 1.72, 0.57, 0.31, 1.34, 0.12],
  [-1.06,  0.77, 1.19, 0.46, 0.94, 0.16, 0.49],
  [-0.03, -0.06, 2.00, 0.80, 1.78, 0.19, 0.05],
  [ 0.88, -0.76, 1.62, 0.44, 0.18, 0.22, 1.34],
  [ 1.93,  0.52, 1.39, 0.57, 0.86, 0.83, 0.12],
  [ 2.95, -0.23, 1.49, 0.43, 0.12, 1.05, 0.50],
];

const bassEmitters = [3, 2, 5, 3];
const midEmitters = [1, 6, 5, 1];
const trebleEmitters = [4, 0, 4, 6];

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
  const shot = new Scene();
  const pixel = new Vector2(1, 1);
  const drawingSize = new Vector2();
  const focus = { value: 1.04 };
  const aperture = { value: 0.40 };
  const softenSilhouette = { value: false };
  const lens = new Mesh(new PlaneGeometry(2, 2), new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: studioVertex,
    fragmentShader: lensFragment,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uPicture: { value: film.texture },
      uDepth: { value: film.depthTexture },
      uPixel: { value: pixel },
      uFocus: focus,
      uAperture: aperture,
      uSoftenSilhouette: softenSilhouette,
    },
  }));
  lens.frustumCulled = false;
  shot.add(lens);

  const pointer = new Vector2();
  const magnet = new Vector2(0.48, -0.69);
  const sweep = new Vector2();
  const direction = new Vector2(0.48, -0.69);
  const returnPole = new Vector2(-0.6, 0.4);
  const forces = new Vector4();
  const field = createSurfaceField(renderer, camera, studioVertex, magnet, returnPole, forces);
  const axis = new Vector3();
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
  const studio = { value: 1 };
  const peakWidth = { value: 12 };
  const poles = new Float32Array(4 * poleLayout.length);
  const cellWidth = { value: 1.85 };

  const backdrop = new Mesh(new PlaneGeometry(2, 2), new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: studioVertex,
    fragmentShader: studioFragment,
    depthWrite: false,
    depthTest: false,
    uniforms: { uStudio: studio },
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

  const sphere = liquid(sphereMesh(), sphereVertex, { uFieldAxis: { value: axis } });
  const peak = liquid(new PlaneGeometry(2, 2, 256, 176), peakVertex, {
    uPeakWidth: peakWidth,
    uCrest: { value: crest },
    uPoles: { value: poles },
  }, waterFragment);
  peak.material.transparent = true;
  peak.rotation.x = -1.31;
  const cells = liquid(cellShellMesh(), cellsVertex, {
    uCellWidth: cellWidth,
    uCloseup: { value: 1 },
  });
  scene.add(backdrop, sphere, peak, cells);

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
  let facing = 0.86;
  let fieldTail = 0;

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

  function waveAtMagnet(time, strength) {
    const i = rippleIndex * 4;
    if (mode === "peak") {
      const emitters = music.x >= Math.max(music.y, music.z) ? bassEmitters
                     : music.y > music.z ? midEmitters : trebleEmitters;
      const pole = pressed ? 3 : emitters[rippleIndex];
      ripples[i] = crest.x + poles[4 * pole];
      ripples[i + 1] = crest.y + poles[4 * pole + 1];
    } else {
      ripples[i] = magnet.x * cellWidth.value * 0.73;
      ripples[i + 1] = magnet.y * cellWidth.value * 0.73;
    }
    ripples[i + 2] = time;
    ripples[i + 3] = strength;
    rippleIndex = (rippleIndex + 1) % (ripples.length / 4);
    lastRipple = time;
  }

  function updatePoles(drive, phase) {
    const spacing = Math.min(1.28, halfWidth * 0.255);
    const bass = Math.max(0, 0.62*music.x + 0.81*kick.value + 0.72*(resonance.x - 0.38*level.value));
    const mids = Math.max(0, 1.13*music.y + 0.29*resonance.y);
    const treble = Math.max(0, 0.85*music.z + 0.91*resonance.z);
    for (const [i, pole] of poleLayout.entries()) {
      const [x, depth, height, radius, low, mid, high] = pole;
      const sway = Math.sin(phase*0.71 + 2.26*i);
      const load = bass*low + mids*mid + treble*high;
      const pull = shared.uGrip.value * Math.max(0.09, 0.63 - 0.14*Math.abs(x));
      const at = 4*i;
      poles[at] = spacing * (x + 0.085*drive*sway);
      poles[at+1] = depth + 0.16*drive*Math.cos(phase*0.58 + 1.97*i);
      poles[at+2] = height + (i === 3 ? 1.65 : 1.44)*(1-Math.exp(-load*(1.0+0.24*sway) - pull));
      poles[at+3] = radius * Math.min(1.14, 0.40 + 0.69*spacing) / (1+0.12*load);
    }
  }

  function render(now) {
    frame = 0;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 1 / 60;
    lastFrame = now;
    const time = shared.uTime.value += dt;

    const audioActive = readSpectrum(spectrum);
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
    travel.value += dt * drive * (1.18 + 2.5 * music.x + 2.1 * music.y);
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
    const grip = Number(pressed);
    shared.uGrip.value += (grip - shared.uGrip.value) * response;
    const follow = 1 - Math.exp(-dt * 5.3);
    returnPole.x += ((-0.71 * magnet.y + 0.31 * drive * sway) - returnPole.x) * follow;
    returnPole.y += ((0.81 * magnet.x + 0.23 * drive * rock) - returnPole.y) * follow;
    if (drive > 0.002 || impulse) fieldTail = 2.4;
    else fieldTail = Math.max(0, fieldTail - dt);
    forces.set(0.65 * level.value + 0.58 * music.x, music.y * drive + midRise,
      resonance.z, kick.value + shared.uGrip.value * 0.67 + (usingPointer ? 0.20 : 0));
    field.advance(fieldTail > 0 ? dt : 0);

    if (mode === "sphere") {
      const lean = Math.min(1, magnet.length());
      const aim = usingPointer ? 0.90 - 0.82*lean
        : Math.max(-0.18, 1.32 - drive*(0.74 + 1.65*Math.sin(0.72*bearing + phase*0.21)));
      facing += (aim - facing) * (1 - Math.exp(-dt * 4.2));
      axis.set(1.48 * magnet.x + 0.21 * resonance.y, 1.49 * magnet.y + 0.17 * resonance.x, facing).normalize();
      const pan = Math.min(1, Math.max(0.24, (halfWidth-1.15)/1.20));
      sphere.position.set(pan*(-0.26*magnet.x + 0.45*drive*sway + 0.19*resonance.y),
        -0.10 - 0.20 * magnet.y + 0.26 * resonance.x + 0.28 * kick.value, 0);
    } else if (mode === "peak") {
      crest.set(magnet.x * Math.min(halfWidth * (usingPointer ? 0.17 : 0.13), 1.4), magnet.y * 0.56);
      updatePoles(drive, phase);
      peak.position.y = -1.48 - 0.11 * resonance.x;
    } else {
      cells.rotation.set(-0.27 - 0.54*magnet.y - 0.29*resonance.x + 0.32*drive*rock,
        0.42 + 0.31*phase + 0.61*magnet.x + 0.44*resonance.y, -0.22 + 0.52*resonance.y + 0.21*drive*rock);
      cells.position.set(0.47*magnet.x + 0.63*drive*sway,
        0.13 + 0.32*magnet.y + 0.27*resonance.x - 0.41*drive*rock, 0);
      const zoom = Math.max(0, Math.min(1, (magnification.value - 0.39) / 0.54));
      cells.scale.setScalar(1.13 + 0.10*level.value + 1.33*zoom*zoom*(3-2*zoom));
    }

    if (mode !== "sphere" && (hit || impulse)) {
      waveAtMagnet(time, impulse ? 0.19 : 0.09 + 0.63 * hit);
    }
    impulse = false;

    focus.value = mode === "cells" ? cellWidth.value * cells.scale.x * 0.94
      : mode === "sphere" ? 0.82 + 0.32 * axis.z : 0.62;
    renderer.setRenderTarget(film);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(shot, camera);
    const settling = magnet.distanceToSquared(target) > 0.000002
      || Math.abs(grip - shared.uGrip.value) > 0.002 || music.lengthSq() > 0.000002;
    if (audioActive || settling || fieldTail > 0 ||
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
    pixel.set(1 / drawingSize.x, 1 / drawingSize.y);
    requestFrame();
  }

  function setMode(nextMode) {
    if (nextMode === mode) return;
    mode = nextMode;
    sphere.visible = mode === "sphere";
    peak.visible = mode === "peak";
    cells.visible = mode === "cells";
    studio.value = cells.visible ? 0 : 1;
    aperture.value = cells.visible ? 0.96 : mode === "sphere" ? 0.86 : 0.24;
    softenSilhouette.value = sphere.visible;
    ripples.fill(0);
    lastRipple = -5;
    if (!usingPointer) {
      magnet.set(mode === "sphere" ? 0.48 : 0, mode === "sphere" ? -0.69 : 0);
    }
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
      usingPointer = true;
      pointer.set(x, y);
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
