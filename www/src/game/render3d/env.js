/**
 * render3d/env.js — world: ground, lights, sky, scenery. (Baseline implementation.)
 */
import * as THREE from 'three';
import { W, H } from '../../config.js';
import { THEMES } from '../../data/maps.js';
import { paintMap } from '../render.js';

export class EnvLayer {
  constructor(ctx) {
    this.ctx = ctx; const { scene, game, low } = ctx, th = THEMES[game.map.theme];
    scene.background = new THREE.Color(th.grass).multiplyScalar(0.55);
    const tex = new THREE.CanvasTexture(paintMap(game, { decor: false, gates: true })); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
    ground.position.set(W / 2, 0, H / 2); ground.receiveShadow = true; scene.add(ground);
    const skirt = new THREE.Mesh(new THREE.PlaneGeometry(W * 4, H * 5).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: new THREE.Color(th.grass).multiplyScalar(0.8), roughness: 1 }));
    skirt.position.set(W / 2, -0.5, H / 2); skirt.receiveShadow = true; scene.add(skirt);
    scene.add(new THREE.HemisphereLight(0xdfefff, 0x4a5a3a, 0.7));
    const sun = this.sun = new THREE.DirectionalLight(0xfff1d6, 2.2); sun.position.set(W / 2 - 420, 900, H / 2 - 260); sun.target.position.set(W / 2, 0, H / 2);
    if (!low) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); const c = sun.shadow.camera; c.left = -760; c.right = 760; c.top = 520; c.bottom = -520; c.near = 100; c.far = 2200; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 1.2; }
    scene.add(sun, sun.target);
  }
  update() {}
  dispose() {}
}
