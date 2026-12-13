/**
 * render3d/enemies.js — slimes and minions. (Baseline implementation.)
 */
import * as THREE from 'three';

export class EnemyLayer {
  constructor(ctx) {
    this.ctx = ctx; this.max = 2000;
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshStandardMaterial({ roughness: 0.35 }), this.max);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false; ctx.scene.add(this.mesh);
    this.m = new THREE.Matrix4(); this.c = new THREE.Color();
  }
  update() {
    const g = this.ctx.game; let i = 0;
    for (const e of g.enemies) {
      if (i >= this.max) break;
      this.m.makeScale(e.r, e.r * 0.85, e.r).setPosition(e.x, e.r * 0.8, e.y); this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.c.set(e.def.color === 'rainbow' ? '#ff66cc' : e.def.color)); i++;
    }
    this.mesh.count = i; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  dispose() {}
}
