import * as THREE from 'three';

import { G, M } from './materials';
import type { Tree } from './landscape';
import { heightAt } from './terrain';
import type { World } from './world';

function canvasTexture(
    draw: (context: CanvasRenderingContext2D) => void,
    colorSpace: THREE.ColorSpace = THREE.NoColorSpace,
): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    if (context) draw(context);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = colorSpace;
    return texture;
}

// Read as sRGB, unlike the glow below: the prototype read it as linear, which washed the pink out.
const heartTexture = canvasTexture((x) => {
    x.fillStyle = '#f06b8a';
    x.beginPath();
    x.moveTo(32, 56);
    x.bezierCurveTo(4, 36, 4, 10, 20, 10);
    x.bezierCurveTo(27, 10, 31, 15, 32, 19);
    x.bezierCurveTo(33, 15, 37, 10, 44, 10);
    x.bezierCurveTo(60, 10, 60, 36, 32, 56);
    x.fill();
}, THREE.SRGBColorSpace);

/**
 * A soft warm dot for fireflies. Its colours are read as linear on purpose: the prototype the
 * look was tuned in did, and the additive glow reads brighter and warmer that way.
 */
export const glowTexture = canvasTexture((x) => {
    const gradient = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,250,200,1)');
    gradient.addColorStop(0.3, 'rgba(255,236,140,.7)');
    gradient.addColorStop(1, 'rgba(255,230,120,0)');
    x.fillStyle = gradient;
    x.fillRect(0, 0, 64, 64);
});

/** A little heart that drifts up from someone you just petted. */
export function floatHeart(world: World, position: THREE.Vector3): void {
    const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: heartTexture, transparent: true, depthWrite: false }),
    );
    sprite.scale.setScalar(0.45);
    sprite.position.copy(position).setY(position.y + 1);
    world.scene.add(sprite);
    world.floaters.push({ s: sprite, life: 1.4 });
}

export function dropLeaves(world: World, tree: Tree): void {
    for (let k = 0; k < 10; k++) {
        const leaf = new THREE.Mesh(G.leaf, tree.pine ? M.pine : M.leafB);
        const x = tree.x + (world.rand() - 0.5) * 2;
        const y = heightAt(tree.x, tree.z) + 2 + world.rand() * 1.5 * tree.s;
        leaf.position.set(x, y, tree.z + (world.rand() - 0.5) * 2);
        world.scene.add(leaf);
        world.leaves.push({ m: leaf, vy: 0, spin: world.rand() * 4, life: 2.5 });
    }
}

const dropMaterial = new THREE.MeshStandardMaterial({
    color: 0x7cc7f0,
    roughness: 0.15,
    transparent: true,
    opacity: 0.85,
});

/** A short shower over a plant you water, falling from just above your head height. */
export function sprinkle(world: World, position: THREE.Vector3): void {
    for (let k = 0; k < 14; k++) {
        const drop = new THREE.Mesh(G.small, dropMaterial);
        drop.scale.set(0.035, 0.06, 0.035);
        const a = world.rand() * Math.PI * 2;
        const r = world.rand() * 0.35;
        drop.position.set(
            position.x + Math.cos(a) * r,
            position.y + 1.1 + world.rand() * 0.5,
            position.z + Math.sin(a) * r,
        );
        world.scene.add(drop);
        // Staggered starts, so it rains for a moment rather than landing all at once.
        world.drops.push({ m: drop, vy: 0, delay: world.rand() * 0.45 });
    }
}

export function updateEffects(world: World, dt: number): void {
    const t = world.elapsed;
    for (let i = world.drops.length - 1; i >= 0; i--) {
        const drop = world.drops[i];
        if (drop.delay > 0) {
            drop.delay -= dt;
            drop.m.visible = false;
            continue;
        }
        drop.m.visible = true;
        drop.vy -= 9 * dt;
        const p = drop.m.position;
        p.y += drop.vy * dt;
        if (p.y <= heightAt(p.x, p.z)) {
            world.scene.remove(drop.m);
            world.drops.splice(i, 1);
        }
    }
    for (let i = world.floaters.length - 1; i >= 0; i--) {
        const f = world.floaters[i];
        f.life -= dt;
        f.s.position.y += dt * 0.9;
        f.s.material.opacity = Math.min(1, f.life);
        if (f.life <= 0) {
            world.scene.remove(f.s);
            f.s.material.dispose();
            world.floaters.splice(i, 1);
        }
    }
    for (let i = world.leaves.length - 1; i >= 0; i--) {
        const leaf = world.leaves[i];
        const p = leaf.m.position;
        leaf.life -= dt;
        leaf.vy = Math.max(-1.2, leaf.vy - dt * 3);
        p.y += leaf.vy * dt;
        p.x += Math.sin(t * 3 + leaf.spin) * dt * 0.8;
        leaf.m.rotation.x += dt * leaf.spin;
        p.y = Math.max(p.y, heightAt(p.x, p.z) + 0.05);
        if (leaf.life < 0) {
            world.scene.remove(leaf.m);
            world.leaves.splice(i, 1);
        }
    }
}
