/**
 * render3d/post.js — optional post-processing chain.
 * createPost(ctx) returns { render(dt), setSize(cssW, cssH, dpr), dispose() } or null to draw straight to the canvas.
 *
 *   RenderPass  → linear HDR (half-float, 4× MSAA so edges stay as clean as the no-post path)
 *   UnrealBloom → only what is brighter than white blooms: emissive cores, beams, lava, portals. Lit surfaces stay
 *                 below the threshold, so snow and sand do not glow.
 *   OutputPass  → the renderer's own tone mapping (ACES) + sRGB, applied once, here. Lit colours therefore match
 *                 the no-post path exactly. A soft vignette and the heat-haze wobble ride in the same shader, so
 *                 they cost no extra pass.
 * Skipped entirely in low quality (ctx.low).
 *
 * NOTE for other layers: scene.fog and scene.background are "unlit" colours — three applies them after tone mapping
 * when drawing to the canvas but before it in this chain, so they would look different with post on/off. The
 * environment does not use them (haze is mixed in its own materials before tone mapping); please do not add fog.
 */
import * as THREE from 'three';
import { EffectComposer } from '../../../vendor/three/postprocessing/EffectComposer.js';
import { RenderPass } from '../../../vendor/three/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../../../vendor/three/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../../../vendor/three/postprocessing/OutputPass.js';

export function createPost(ctx) {
  if (ctx.low) return null;
  const { gl, scene, camera } = ctx, size = gl.getSize(new THREE.Vector2());
  const samples = Math.min(4, gl.capabilities.maxSamples || 0);
  const target = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), { type: THREE.HalfFloatType, samples });
  const composer = new EffectComposer(gl, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x || 1, size.y || 1), 0.42, 0.55, 1.25);
  composer.addPass(bloom);
  const out = new OutputPass();
  Object.assign(out.uniforms, { uVig: { value: 0.2 }, uHeat: { value: 0 }, uTime: { value: 0 } });
  out.material.fragmentShader = out.material.fragmentShader
    .replace('varying vec2 vUv;', 'varying vec2 vUv; uniform float uVig, uHeat, uTime;')
    .replace('gl_FragColor = texture2D( tDiffuse, vUv );', `
      vec2 uv = vUv; uv.x += sin(uv.y * 64.0 + uTime * 4.6) * 0.0008 * uHeat;                 // rising-air shimmer in a heatwave
      gl_FragColor = texture2D( tDiffuse, uv );
      vec2 q = vUv - 0.5; gl_FragColor.rgb *= 1.0 - uVig * smoothstep(0.42, 1.0, length(q) * 1.3);`);
  composer.addPass(out);
  return {
    composer, bloom,
    render(dt) {
      const g = ctx.env?.grade; out.uniforms.uHeat.value = g ? g.heat : 0; out.uniforms.uTime.value = ctx.realTime;
      composer.render(dt);
    },
    setSize(w, h, dpr) { composer.setPixelRatio(dpr); composer.setSize(w, h); },
    dispose() { composer.dispose(); target.dispose(); bloom.dispose(); out.dispose(); },
  };
}
