import { GLSL3, LinearFilter, Mesh, PlaneGeometry, RawShaderMaterial, Scene, WebGLRenderTarget } from "./vendor/three.module.min.js";

// The two byte pairs store signed displacement and velocity. Both decode
// linearly, so even devices with only RGBA8 render targets can filter the field.
const unpack = /* glsl */ `
  vec2 unpackState(vec4 state) {
    return (state.rb * 65280.0 + state.ga * 255.0 - 32768.0) / 32768.0;
  }
`;

export const sampleField = unpack + /* glsl */ `
  uniform sampler2D uSurface;
  vec2 fieldAt(vec2 p) {
    return unpackState(texture(uSurface, clamp(p * 0.5 + 0.5, 0.0, 1.0)));
  }
`;

export const fieldFragment = /* glsl */ `
  precision highp float;
  precision highp int;
  uniform sampler2D uPrevious;
  uniform bool uReset;
  uniform vec2 uMagnet;
  uniform vec2 uReturnPole;
  uniform vec4 uForces;
  in vec2 vScreen;
  out vec4 outColor;
` + unpack + /* glsl */ `
  vec2 packSigned(float value) {
    float n = floor(clamp(value * 32768.0 + 32768.0, 0.0, 65535.0) + 0.5);
    return vec2(floor(n / 256.0), mod(n, 256.0)) / 255.0;
  }

  float heightAt(ivec2 p, ivec2 limit) {
    return unpackState(texelFetch(uPrevious, clamp(p, ivec2(0), limit), 0)).x;
  }

  // A pole draws fluid into its centre and out of a surrounding annulus.
  float pressure(vec2 offset, float falloff) {
    float r2 = dot(offset, offset) * falloff;
    return (1.0 - r2) * exp(-r2);
  }

  void main() {
    if (uReset) {
      outColor = vec4(packSigned(0.0), packSigned(0.0));
      return;
    }
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 limit = textureSize(uPrevious, 0) - 1;
    ivec2 x = ivec2(1, 0), y = x.yx;
    vec2 state = unpackState(texelFetch(uPrevious, p, 0));
    float h = state.x;
    float neighbours = heightAt(p+x, limit) + heightAt(p-x, limit)
                     + heightAt(p+y, limit) + heightAt(p-y, limit);
    float diagonals = heightAt(p+x+y, limit) + heightAt(p+x-y, limit)
                    + heightAt(p-x+y, limit) + heightAt(p-x-y, limit);
    float twoAway = heightAt(p+2*x, limit) + heightAt(p-2*x, limit)
                  + heightAt(p+2*y, limit) + heightAt(p-2*y, limit);
    float laplacian = neighbours - 4.0*h;
    float biharmonic = twoAway + 2.0*diagonals - 8.0*neighbours + 20.0*h;
    vec2 a = vScreen - uMagnet * 0.73;
    vec2 b = vScreen - uReturnPole * 0.77;
    float load = (0.38*uForces.x + 0.72*uForces.w) * pressure(a, 11.0)
               + (0.35*uForces.y + 0.23*uForces.z) * pressure(b, 27.0)
               - 0.24*uForces.z * pressure((a+b)*0.5, 74.0);
    float shore = smoothstep(0.0, 0.16, 1.0 - max(abs(vScreen.x), abs(vScreen.y)));
    // Gravity restores long waves. Surface tension disperses short waves.
    float velocity = mix(0.76, 0.962, shore) * state.y + 0.26 * laplacian
                   - 0.012 * biharmonic + 0.013 * (load - h);
    outColor = vec4(packSigned((h + velocity) * mix(0.88, 1.0, shore)), packSigned(velocity));
  }
`;

export function createSurfaceField(renderer, camera, vertexShader, magnet, returnPole, forces) {
  const targets = Array.from({ length: 2 }, () => new WebGLRenderTarget(112, 112, {
    depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter,
  }));
  const surface = { value: targets[0].texture };
  const uniforms = {
    uPrevious: { value: targets[1].texture }, uReset: { value: true },
    uMagnet: { value: magnet }, uReturnPole: { value: returnPole }, uForces: { value: forces },
  };
  const pass = new Scene();
  const plane = new Mesh(new PlaneGeometry(2, 2), new RawShaderMaterial({
    glslVersion: GLSL3, vertexShader, fragmentShader: fieldFragment,
    uniforms, depthWrite: false, depthTest: false,
  }));
  plane.frustumCulled = false;
  pass.add(plane);
  let current = 1;
  let remainder = 0;
  const step = 1 / 90;

  function draw() {
    uniforms.uPrevious.value = targets[current].texture;
    current = 1 - current;
    renderer.setRenderTarget(targets[current]);
    renderer.render(pass, camera);
    surface.value = targets[current].texture;
  }

  return {
    surface,
    reset() {
      uniforms.uReset.value = true;
      remainder = 0;
    },
    advance(dt) {
      if (uniforms.uReset.value) {
        draw();
        uniforms.uReset.value = false;
      }
      remainder += dt;
      while (remainder >= step) {
        draw();
        remainder -= step;
      }
    },
  };
}
