// Post: a cheap bloom (quarter + eighth res, fits integrated GPUs) + a final pass
// (chromatic split, vignette, scanlines and grain in the visualizer), with MSAA or FXAA by quality tier.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;

class CheapBloomPass extends Pass {
  constructor() {
    super();
    this.strength = 0.8; this.threshold = 0.7; this.radius = 1.0;
    const opt = { type: THREE.HalfFloatType, depthBuffer: false };
    this.a = new THREE.WebGLRenderTarget(1, 1, opt); this.b = new THREE.WebGLRenderTarget(1, 1, opt);
    this.c = new THREE.WebGLRenderTarget(1, 1, opt); this.d = new THREE.WebGLRenderTarget(1, 1, opt);
    this.bright = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uThr: { value: 0.7 }, uTexel: { value: new THREE.Vector2() }, uMax: { value: 1e4 } }, vertexShader: VS,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uThr, uMax; uniform vec2 uTexel;
        void main(){
          vec3 c = texture2D(tDiffuse, vUv + uTexel*vec2(-1.0,-1.0)).rgb + texture2D(tDiffuse, vUv + uTexel*vec2(1.0,-1.0)).rgb
                 + texture2D(tDiffuse, vUv + uTexel*vec2(-1.0,1.0)).rgb + texture2D(tDiffuse, vUv + uTexel*vec2(1.0,1.0)).rgb;
          c *= 0.25;
          if (!(c.r == c.r && c.g == c.g && c.b == c.b)) c = vec3(0.0);   // never spread a NaN pixel into blocks
          c = min(c, vec3(uMax));                                           // cap pinpoint highlights (default: no cap)
          float l = max(c.r, max(c.g, c.b));
          float k = smoothstep(uThr, uThr + 0.35, l);
          gl_FragColor = vec4(c * k, 1.0);
        }`,
    });
    this.blur = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2() } }, vertexShader: VS,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform vec2 uDir;
        void main(){
          vec3 c = texture2D(tDiffuse, vUv).rgb * 0.227;
          c += (texture2D(tDiffuse, vUv + uDir*1.385).rgb + texture2D(tDiffuse, vUv - uDir*1.385).rgb) * 0.316;
          c += (texture2D(tDiffuse, vUv + uDir*3.231).rgb + texture2D(tDiffuse, vUv - uDir*3.231).rgb) * 0.070;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.copy = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null } }, vertexShader: VS,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; void main(){ gl_FragColor = texture2D(tDiffuse, vUv); }` });
    this.comp = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tA: { value: null }, tC: { value: null }, uStr: { value: 1 } }, vertexShader: VS,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse, tA, tC; uniform float uStr;
        void main(){ vec4 s = texture2D(tDiffuse, vUv); vec3 b = texture2D(tA, vUv).rgb + texture2D(tC, vUv).rgb * 1.4; gl_FragColor = vec4(s.rgb + b * uStr, s.a); }`,
    });
    this.fsq = new FullScreenQuad(null);
  }
  setSize(w, h) {
    this.a.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2)); this.b.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
    this.c.setSize(Math.max(1, w >> 3), Math.max(1, h >> 3)); this.d.setSize(Math.max(1, w >> 3), Math.max(1, h >> 3));
    this.w = w; this.h = h;
  }
  pass(renderer, mat, target) { this.fsq.material = mat; renderer.setRenderTarget(target); this.fsq.render(renderer); }
  render(renderer, writeBuffer, readBuffer) {
    const aw = this.a.width, ah = this.a.height, cw = this.c.width, ch = this.c.height;
    this.bright.uniforms.tDiffuse.value = readBuffer.texture;
    this.bright.uniforms.uThr.value = this.threshold;
    this.bright.uniforms.uTexel.value.set(1 / readBuffer.width, 1 / readBuffer.height);
    this.pass(renderer, this.bright, this.a);
    const r = this.radius;
    this.blur.uniforms.tDiffuse.value = this.a.texture; this.blur.uniforms.uDir.value.set(r / aw, 0); this.pass(renderer, this.blur, this.b);
    this.blur.uniforms.tDiffuse.value = this.b.texture; this.blur.uniforms.uDir.value.set(0, r / ah); this.pass(renderer, this.blur, this.a);
    this.copy.uniforms.tDiffuse.value = this.a.texture; this.pass(renderer, this.copy, this.c);
    this.blur.uniforms.tDiffuse.value = this.c.texture; this.blur.uniforms.uDir.value.set(r * 1.5 / cw, 0); this.pass(renderer, this.blur, this.d);
    this.blur.uniforms.tDiffuse.value = this.d.texture; this.blur.uniforms.uDir.value.set(0, r * 1.5 / ch); this.pass(renderer, this.blur, this.c);
    this.comp.uniforms.tDiffuse.value = readBuffer.texture; this.comp.uniforms.tA.value = this.a.texture; this.comp.uniforms.tC.value = this.c.texture;
    this.comp.uniforms.uStr.value = this.strength;
    this.pass(renderer, this.comp, this.renderToScreen ? null : writeBuffer);
  }
}

const FinalShader = {
  uniforms: { tDiffuse: { value: null }, uViz: { value: 0 }, uSplit: { value: 0 }, uTime: { value: 0 }, uFlash: { value: 0 }, uVig: { value: 0.35 } },
  vertexShader: VS,
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uViz, uSplit, uTime, uFlash, uVig;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 c = vUv - 0.5;
      float s = uSplit * length(c) * 1.8;     // clean in the middle where the car sits
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + c*s*0.04).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - c*s*0.04).b;
      float vig = smoothstep(0.95, 0.25, length(c*vec2(1.0,1.15)));
      col *= mix(1.0, vig, uVig);
      float scan = 0.92 + 0.08*sin(vUv.y*900.0);
      col *= mix(1.0, scan, uViz*0.6);
      col += (hash(vUv*1000.0 + uTime) - 0.5) * 0.035 * (0.4 + uViz);
      col = mix(col, vec3(1.0, 0.95, 1.0), uFlash);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// FXAA on the final LDR image (before grain), resolution follows the composer size
class FxaaPass extends ShaderPass {
  constructor() { super(FXAAShader); }
  setSize(w, h) { this.uniforms.resolution.value.set(1 / Math.max(1, w), 1 / Math.max(1, h)); }
}

// aa: 'msaa' = 4x multisampled scene render (desktop graphics cards), 'fxaa' = cheap edge smoothing, null = none,
// 'auto' = phones: the FXAA pass is there and the caller switches fxaa.enabled (on below ~1.75x, off when the screen's
// own density already hides the steps, so logos stay sharp)
export function makePost(renderer, scene, camera, { aa = null } = {}) {
  const rt = aa === 'msaa' ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }) : undefined;
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new CheapBloomPass();
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  let fxaa = null;
  if (aa === 'fxaa' || aa === 'auto') { fxaa = new FxaaPass(); composer.addPass(fxaa); }
  const fin = new ShaderPass(FinalShader);
  composer.addPass(fin);
  composer.setSize(renderer.domElement.clientWidth || innerWidth, renderer.domElement.clientHeight || innerHeight);
  return { composer, bloom, fin, fxaa };
}
