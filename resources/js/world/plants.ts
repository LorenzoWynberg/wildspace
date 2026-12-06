import * as THREE from 'three';

import { dropLeaves } from './effects';
import { makeTree, type Tree, walkable } from './landscape';
import { G, petal, PETALS, PETAL_NAMES, shadowy, std } from './materials';
import { facing } from './player';
import { heightAt, smooth } from './terrain';
import type { World } from './world';

export type PlantKind = 'flower' | 'tree';

/** A planted flower or sapling, as plain data a server could hand back. */
export interface PlantState {
    id: string;
    kind: PlantKind;
    x: number;
    z: number;
    color: number;
    pine: boolean;
    /** Epoch milliseconds. Growth is computed from this, never ticked, so it catches up after a pause. */
    plantedAt: number;
}

export interface Plant extends PlantState {
    type: 'plant';
    g: THREE.Group;
    tree: Tree | null;
    grown: boolean;
}

/** Seconds from seed to full size. */
const GROW_SECONDS: Record<PlantKind, number> = { flower: 1.2, tree: 14 };
/** Oldest plants are cleared past this, so a long session can't grind the frame rate down. */
const MAX_PLANTS = 220;
/** A planted tree grows to a little under the size of the wild ones. */
const SAPLING_SCALE = 0.9;

const stemGeometry = new THREE.CylinderGeometry(0.025, 0.03, 0.6, 5);
const stemMaterial = std(0x5f9a48);
const centreMaterial = std(0xf2b33d);

function buildFlower(color: number): THREE.Group {
    const g = new THREE.Group();
    const stem = new THREE.Mesh(stemGeometry, stemMaterial);
    stem.position.y = 0.3;
    g.add(stem);
    const petalMaterial = std(color, { flatShading: false, roughness: 0.6 });
    for (let k = 0; k < 6; k++) {
        const p = shadowy(new THREE.Mesh(G.small, petalMaterial));
        const a = (k / 6) * 6.28;
        p.scale.set(0.13, 0.05, 0.09);
        p.position.set(Math.cos(a) * 0.14, 0.62, Math.sin(a) * 0.14);
        p.rotation.y = -a;
        g.add(p);
    }
    const centre = new THREE.Mesh(G.small, centreMaterial);
    centre.scale.setScalar(0.08);
    centre.position.y = 0.63;
    g.add(centre);
    return g;
}

function unplant(world: World, plant: Plant): void {
    world.scene.remove(plant.g);
    const { tree } = plant;
    if (tree) {
        const index = world.land.trees.indexOf(tree);
        if (index >= 0) world.land.trees.splice(index, 1);
        const solid = world.land.solids.findIndex((s) => s.x === tree.x && s.z === tree.z);
        if (solid >= 0) world.land.solids.splice(solid, 1);
    }
}

/** Removes a plant by id, as when the shared world says it is gone. */
export function removePlant(world: World, id: string): void {
    const index = world.plants.findIndex((p) => p.id === id);
    if (index < 0) return;
    const [plant] = world.plants.splice(index, 1);
    unplant(world, plant);
}

/**
 * Adds a plant to the valley. It starts as a seed and grows from its `plantedAt` time.
 * Adding an id that is already planted returns the existing plant, so a re-sent snapshot is harmless.
 */
export function addPlant(world: World, state: PlantState): Plant {
    const existing = world.plants.find((p) => p.id === state.id);
    if (existing) return existing;
    let g: THREE.Group;
    let tree: Tree | null = null;
    if (state.kind === 'tree') {
        tree = makeTree(world.scene, world.land, world.rand, state.x, state.z, SAPLING_SCALE, state.pine);
        tree.growing = true;
        g = tree.g;
    } else {
        g = buildFlower(state.color);
        g.position.set(state.x, heightAt(state.x, state.z), state.z);
        world.scene.add(g);
    }
    g.scale.setScalar(0.001);
    const plant: Plant = { ...state, type: 'plant', g, tree, grown: false };
    world.entities.set(g, plant);
    world.plants.push(plant);
    if (world.plants.length > MAX_PLANTS) {
        const oldest = world.plants.shift();
        if (oldest) unplant(world, oldest);
    }
    return plant;
}

/** How far along a plant is, from 0 (just planted) to 1 (fully grown). */
export function growth(plant: PlantState, now: number): number {
    return Math.min(1, Math.max(0, (now - plant.plantedAt) / 1000 / GROW_SECONDS[plant.kind]));
}

export function growPlants(world: World, now: number): void {
    for (const p of world.plants) {
        if (p.grown) continue;
        const k = growth(p, now);
        if (p.kind === 'tree') {
            p.g.scale.setScalar((0.2 + 0.8 * smooth(0, 1, k)) * SAPLING_SCALE);
        } else {
            // Flowers pop up, overshoot a little and settle.
            p.g.scale.setScalar(Math.max(0.001, 1 + Math.sin(k * Math.PI) * 0.25 * (1 - k) - Math.pow(1 - k, 3)));
        }
        if (k >= 1) {
            p.grown = true;
            if (p.tree) p.tree.growing = false;
        }
    }
}

export function describePlant(plant: Plant, now: number): { name: string; note: string } {
    const grown = growth(plant, now) >= 1;
    if (plant.kind === 'tree') {
        if (grown) return { name: plant.pine ? 'Young pine' : 'Young tree', note: 'Grown from your seed' };
        return { name: plant.pine ? 'Pine sapling' : 'Sapling', note: 'Still growing' };
    }
    const colour = PETAL_NAMES[PETALS.findIndex((c) => c === plant.color)] ?? 'wild';
    return { name: `${colour[0].toUpperCase()}${colour.slice(1)} flower`, note: grown ? 'In full bloom' : 'Sprouting' };
}

const localId = (): string => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Plants a seed just in front of you. Every fifth seed is a sapling that grows into a tree. */
export function plantSeed(world: World): string | null {
    const p = world.me.g.position.clone().add(facing(world.me).multiplyScalar(0.9));
    if (heightAt(p.x, p.z) < 0.25) return 'Seeds need dry land';
    const planted = ++world.planted;
    const now = Date.now();
    let message: string | null = null;
    if (planted % 5 === 0 && walkable(world.land.solids, p.x, p.z)) {
        addPlant(world, {
            id: localId(),
            kind: 'tree',
            x: p.x,
            z: p.z,
            color: 0,
            pine: world.rand() < 0.4,
            plantedAt: now,
        });
        message = 'A sapling! It will grow into a tree';
    } else {
        addPlant(world, {
            id: localId(),
            kind: 'flower',
            x: p.x,
            z: p.z,
            color: petal(planted),
            pine: false,
            plantedAt: now,
        });
        if (planted === 1) message = 'You planted a flower';
    }
    world.me.walk = 0;
    world.me.squash = 0.25;
    return message;
}

/** Shakes a tree: leaves fall, a few seeds sprout around it and nearby bugs scatter wider. */
export function shakeTree(world: World, tree: Tree): string {
    tree.shake = 1;
    dropLeaves(world, tree);
    let seeded = 0;
    const now = Date.now();
    for (let k = 0; k < 8 && seeded < 3; k++) {
        const a = world.rand() * 6.28;
        const r = 1.4 + world.rand() * 1.6;
        const x = tree.x + Math.cos(a) * r;
        const z = tree.z + Math.sin(a) * r;
        if (heightAt(x, z) > 0.4) {
            const color = petal(Math.floor(world.rand() * 5));
            addPlant(world, { id: localId(), kind: 'flower', x, z, color, pine: false, plantedAt: now });
            seeded++;
        }
    }
    for (const bug of world.bugs) {
        if (Math.hypot(bug.home.x - tree.x, bug.home.z - tree.z) < 5) bug.rad += 1.5;
    }
    return seeded ? 'Seeds shook loose and sprouted' : 'Rustle rustle';
}

export function nearestTree(world: World, radius: number): Tree | null {
    const mp = world.me.g.position;
    let best: Tree | null = null;
    let bd = radius;
    for (const t of world.land.trees) {
        if (t.growing) continue;
        const d = Math.hypot(t.x - mp.x, t.z - mp.z) - 0.3 * t.s;
        if (d < bd) {
            bd = d;
            best = t;
        }
    }
    return best;
}

export function animateTrees(world: World, dt: number, camera: THREE.Camera): void {
    const t = world.elapsed;
    const a = camera.position;
    const mp = world.me.g.position;
    const abx = mp.x - a.x;
    const aby = mp.y + 0.5 - a.y;
    const abz = mp.z - a.z;
    const L2 = abx * abx + aby * aby + abz * abz;
    for (const tree of world.land.trees) {
        // Fade out any tree standing between the camera and you, so you never lose sight of yourself.
        const ty = heightAt(tree.x, tree.z) + 2 * tree.s;
        const k = Math.max(0, Math.min(1, ((tree.x - a.x) * abx + (ty - a.y) * aby + (tree.z - a.z) * abz) / L2));
        const d = Math.hypot(a.x + abx * k - tree.x, a.y + aby * k - ty, a.z + abz * k - tree.z);
        const want = k < 0.97 && d < 1.9 * tree.s ? 0.22 : 1;
        if (Math.abs(tree.opacity - want) > 0.01) {
            tree.opacity += (want - tree.opacity) * Math.min(1, dt * 8);
            for (const m of tree.mats) m.opacity = tree.opacity;
        }
        if (tree.shake > 0) {
            tree.shake = Math.max(0, tree.shake - dt * 1.4);
            tree.crown.rotation.z = Math.sin(t * 32) * 0.09 * tree.shake;
            tree.crown.rotation.x = Math.cos(t * 27) * 0.06 * tree.shake;
        }
    }
}
