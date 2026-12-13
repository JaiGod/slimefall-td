/**
 * render3d/fx.js — projectiles and effects. (Baseline implementation.)
 */
import * as THREE from 'three';

export class FxLayer {
  constructor(ctx) {
    this.ctx = ctx; this.max = 1500;
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial(), this.max);
    this.mesh.frustumCulled = false; ctx.scene.add(this.mesh); this.m = new THREE.Matrix4(); this.c = new THREE.Color();
  }
  update() {
    const g = this.ctx.game; let i = 0;
    for (const p of g.projectiles) { if (i >= this.max) break; this.m.makeScale(p.r, p.r, p.r).setPosition(p.x, 26, p.y); this.mesh.setMatrixAt(i, this.m); this.mesh.setColorAt(i, this.c.set(p.color || '#fff')); i++; }
    this.mesh.count = i; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (g.fx) g.fx.length = 0;
  }
  dispose() {}
}
