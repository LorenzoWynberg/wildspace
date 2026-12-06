import * as THREE from 'three';

import { glowTexture } from './effects';
import { G, std } from './materials';
import { heightAt, smooth } from './terrain';
import type { Stage, World } from './world';

export type BugKind = 'butterfly' | 'bee' | 'glow';

interface BugBase {
    g: THREE.Group;
    /** The spot the bug circles: a flower patch, or wherever you let it go at night. */
    home: THREE.Vector3;
    ph: number;
    rad: number;
    /** Where a released bug flies out from, before it settles into circling its home. */
    from: THREE.Vector3 | null;
    age: number;
}

export type Bug =
    | (BugBase & { kind: 'glow'; glow: THREE.Sprite })
    | (BugBase & { kind: 'butterfly' | 'bee'; left: THREE.Mesh; right: THREE.Mesh });

/** Released bugs past this many retire, oldest first, so letting bugs go all session can't grind the frame rate down. */
const MAX_RELEASED = 60;

const wingGeometry = new THREE.PlaneGeometry(0.26, 0.2).translate(0.13, 0, 0);
const WING_COLOURS = [0x8a7fd6, 0xf4a259, 0x7ec4e0, 0xf28fb0];

export function makeBug(
    stage: Stage,
    bugs: Bug[],
    kind: BugKind,
    home: THREE.Vector3,
    from: THREE.Vector3 | null = null,
): Bug {
    const g = new THREE.Group();
    const base = { g, home, from: from ? from.clone() : null, age: 0 };
    let bug: Bug;
    if (kind === 'glow') {
        const glow = new THREE.Sprite(
            new THREE.SpriteMaterial({
                map: glowTexture,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                opacity: 0,
            }),
        );
        glow.scale.setScalar(0.6);
        g.add(glow);
        bug = { ...base, kind, glow, ph: stage.rand() * 6, rad: 1 + stage.rand() * 2.5 };
    } else {
        const bee = kind === 'bee';
        const wings = std(bee ? 0xffffff : WING_COLOURS[bugs.length % 4], {
            side: THREE.DoubleSide,
            flatShading: false,
            transparent: bee,
            opacity: bee ? 0.7 : 1,
        });
        const left = new THREE.Mesh(wingGeometry, wings);
        const right = new THREE.Mesh(wingGeometry, wings);
        right.scale.x = -1;
        const body = new THREE.Mesh(G.small, std(bee ? 0xf2c94c : 0x3a2f1a));
        body.scale.set(0.05, 0.05, bee ? 0.1 : 0.13);
        if (bee) {
            left.scale.setScalar(0.45);
            right.scale.set(-0.45, 0.45, 0.45);
        }
        g.add(left, right, body);
        const ph = stage.rand() * 6;
        bug = { ...base, kind, left, right, ph, rad: bee ? 0.6 + stage.rand() * 0.8 : 1.2 + stage.rand() * 2 };
    }
    stage.scene.add(g);
    bugs.push(bug);
    return bug;
}

/** Butterflies and bees around the wild flower patches. */
export function seedBugs(stage: Stage, flowerSpots: THREE.Vector3[]): Bug[] {
    const bugs: Bug[] = [];
    for (let n = 0; n < 14; n++) {
        const home = flowerSpots[Math.floor(stage.rand() * flowerSpots.length)] ?? new THREE.Vector3();
        makeBug(stage, bugs, n >= 9 ? 'bee' : 'butterfly', home);
    }
    return bugs;
}

/** By day, bugs head for the nearest flowers, favouring ones you planted; by night, fireflies drift out around you. */
export function releaseBugs(world: World): string {
    const mp = world.me.g.position;
    const from = mp.clone().setY(mp.y + 0.8);
    const dark = world.night > 0.5;
    for (let k = 0; k < 3; k++) {
        let home: THREE.Vector3;
        if (dark) {
            const dx = (world.rand() - 0.5) * 6;
            home = mp.clone().add(new THREE.Vector3(dx, 0, (world.rand() - 0.5) * 6));
            home.y = heightAt(home.x, home.z);
        } else home = nearestHome(world, mp);
        makeBug(world, world.bugs, dark ? 'glow' : k === 2 ? 'bee' : 'butterfly', home, from);
    }
    const released = world.bugs.filter((bug) => bug.from !== null);
    for (const bug of released.slice(0, Math.max(0, released.length - MAX_RELEASED))) {
        world.scene.remove(bug.g);
        world.bugs.splice(world.bugs.indexOf(bug), 1);
    }
    world.released += 3;
    world.me.squash = 0.25;
    return dark ? 'Fireflies drift out into the night' : 'Off they go, toward the nearest flowers';
}

function nearestHome(world: World, p: THREE.Vector3): THREE.Vector3 {
    const candidates = [
        ...world.plants
            .filter((plant) => plant.kind === 'flower')
            .map((plant) => ({ spot: plant.g.position, bias: 30 })),
        ...world.land.flowerSpots.map((spot) => ({ spot, bias: 0 })),
    ];
    let best: THREE.Vector3 | null = null;
    let bd = Infinity;
    for (const { spot, bias } of candidates) {
        const d = spot.distanceToSquared(p) - bias;
        if (d < bd) {
            bd = d;
            best = spot;
        }
    }
    return best ? best.clone() : p.clone();
}

const at = new THREE.Vector3();

export function updateBugs(world: World, dt: number): void {
    const T = world.elapsed;
    for (const f of world.bugs) {
        const glow = f.kind === 'glow';
        const bee = f.kind === 'bee';
        f.age += dt;
        // A shaken tree flings its bugs wide; they drift back in to a cosy circle.
        f.rad = Math.max(bee ? 0.6 : 1, f.rad - dt * 0.2 * (f.rad > 3.5 ? 1 : 0));
        const t = T * (bee ? 1.6 : glow ? 0.4 : 0.7) + f.ph;
        at.set(
            f.home.x + Math.cos(t) * f.rad + Math.sin(t * 2.3) * 0.3,
            f.home.y + (glow ? 1 : 0.7) + Math.sin(t * 1.7) * 0.35,
            f.home.z + Math.sin(t) * f.rad,
        );
        if (f.from && f.age < 2) {
            const k = smooth(0, 2, f.age);
            f.g.position.lerpVectors(f.from, at, k);
            f.g.position.y += Math.sin(k * Math.PI) * 1.2;
        } else f.g.position.copy(at);
        if (f.kind === 'glow') {
            f.glow.material.opacity = Math.max(0.15, world.night) * (0.75 + Math.sin(T * 3 + f.ph) * 0.25);
            continue;
        }
        f.g.visible = world.night < 0.7;
        f.g.rotation.y = -t + (bee ? 0 : Math.PI / 2);
        const flap = Math.sin(T * (bee ? 60 : 16) + f.ph) * (bee ? 0.5 : 1.1);
        f.left.rotation.y = flap;
        f.right.rotation.y = -flap;
    }
}

export interface Fireflies {
    material: THREE.PointsMaterial;
    update(t: number): void;
}

/** The meadow-wide drift of fireflies that fades in at dusk. */
export function buildFireflies(stage: Stage): Fireflies {
    const count = 70;
    const base: [number, number, number, number][] = [];
    for (let i = 0; i < count; i++) {
        let x: number;
        let z: number;
        let h: number;
        do {
            x = (stage.rand() - 0.5) * 34;
            z = (stage.rand() - 0.5) * 34;
            h = heightAt(x, z);
        } while (h < 0.5);
        const y = h + 0.6 + stage.rand() * 1.6;
        base.push([x, y, z, stage.rand() * 6]);
    }
    const positions = new Float32Array(count * 3);
    const geometry = new THREE.BufferGeometry();
    const attribute = new THREE.BufferAttribute(positions, 3);
    geometry.setAttribute('position', attribute);
    const material = new THREE.PointsMaterial({
        size: 0.55,
        map: glowTexture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
    });
    stage.scene.add(new THREE.Points(geometry, material));
    return {
        material,
        update(t) {
            base.forEach(([x, y, z, ph], i) => {
                positions[i * 3] = x + Math.sin(t * 0.4 + ph) * 0.8;
                positions[i * 3 + 1] = y + Math.sin(t * 0.9 + ph * 2) * 0.3;
                positions[i * 3 + 2] = z + Math.cos(t * 0.35 + ph) * 0.8;
            });
            attribute.needsUpdate = true;
            material.size = 0.45 + Math.sin(t * 3) * 0.08;
        },
    };
}
