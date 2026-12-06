import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { dropLeaves, sprinkle } from './effects';
import { makeTree, type Tree, walkable } from './landscape';
import { G, M, petal, PETALS, PETAL_NAMES, shadowy, std } from './materials';
import { facing } from './player';
import { createRandom, heightAt, smooth } from './terrain';
import type { World } from './world';

export type PlantKind = 'flower' | 'tree';

/** A planted flower or sapling, as plain data a server can hand back. */
export interface PlantState {
    id: string;
    kind: PlantKind;
    x: number;
    z: number;
    /**
     * Epoch milliseconds at which the plant would have been a bare seed, growing at the normal rate.
     * Growth is computed from this, never ticked, so it catches up after a pause; a server snapshot
     * that says how far along a plant is moves it.
     */
    plantedAt: number;
    /** Who planted it, when the shared world says. */
    plantedBy?: string;
}

interface FlowerParts {
    stem: THREE.Mesh;
    /** The green bud a sprout carries before its petals open. */
    bud: THREE.Mesh;
    /** Petals and centre: one mesh per colour. */
    head: THREE.Group;
}

export interface Plant extends PlantState {
    type: 'plant';
    g: THREE.Group;
    tree: Tree | null;
    flower: FlowerParts | null;
    /** Seeded from where it stands, so every client draws the same plant. */
    color: number;
    pine: boolean;
    /** When this client first showed the plant: drives the pop as it appears. */
    shownAt: number;
    /** Fully grown and done popping in, so the frame loop can skip it. */
    grown: boolean;
}

interface Growth {
    stage: number;
    /** How far through `stage`, from 0 to 1. */
    progress: number;
}

/**
 * Seconds each stage lasts before the next; the last stage, one past these, lasts forever.
 * Mirrors `Species::stage_seconds` in src/models/plant.rs: the server owns growth, and this copy
 * only predicts it between snapshots.
 */
const STAGE_SECONDS: Record<PlantKind, readonly number[]> = {
    flower: [2 * 60, 5 * 60],
    tree: [5 * 60, 30 * 60, 2 * 60 * 60],
};

/**
 * Where the server lets you plant: within the valley, and not on top of another plant. Mirrors
 * `VALLEY_RADIUS` and `MIN_SPACING` in src/models/plant.rs, so a seed it would refuse is never shown.
 */
const VALLEY_RADIUS = 24;
const MIN_SPACING = 0.8;

/** Oldest plants are cleared past this, so a long session can't grind the frame rate down. */
export const MAX_PLANTS = 220;
/** Seconds a plant takes to pop into view when it first appears. */
const POP_SECONDS: Record<PlantKind, number> = { flower: 1.2, tree: 1.8 };
/** A planted tree grows to a little under the size of the wild ones. */
const SAPLING_SCALE = 0.9;
/** How tall the stem stands, and so where the flower head sits. */
const STEM_HEIGHT = 0.62;

/** The stem and a pair of leaves low on it: one green mesh. */
const stemGeometry = mergeGeometries([
    new THREE.CylinderGeometry(0.025, 0.03, 0.6, 5).translate(0, 0.3, 0).toNonIndexed(),
    ...[-1, 1].map((side) =>
        G.leaf
            .clone()
            .scale(1.3, 0.35, 0.7)
            .rotateZ(side * 0.45)
            .translate(side * 0.1, 0.16, 0),
    ),
]);
const centreMaterial = std(0xf2b33d);
/** Six petals in a ring, merged so a flower head is one draw call per colour rather than six. */
const petalRing = mergeGeometries(
    Array.from({ length: 6 }, (_, k) => {
        const a = (k / 6) * Math.PI * 2;
        return G.small
            .clone()
            .scale(0.13, 0.05, 0.09)
            .rotateY(-a)
            .translate(Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14);
    }),
);
const centreGeometry = G.small.clone().scale(0.08, 0.08, 0.08).translate(0, 0.01, 0);
const petalMaterials = new Map<number, THREE.MeshStandardMaterial>();

function petalMaterial(color: number): THREE.MeshStandardMaterial {
    let material = petalMaterials.get(color);
    if (!material) {
        material = std(color, { flatShading: false, roughness: 0.6 });
        petalMaterials.set(color, material);
    }
    return material;
}

function buildFlower(color: number, turn: number): { g: THREE.Group; parts: FlowerParts } {
    const g = new THREE.Group();
    const stem = new THREE.Mesh(stemGeometry, M.leafB);
    const bud = new THREE.Mesh(G.small, M.leafB);
    bud.scale.set(0.07, 0.11, 0.07);
    const head = new THREE.Group();
    head.add(shadowy(new THREE.Mesh(petalRing, petalMaterial(color))), new THREE.Mesh(centreGeometry, centreMaterial));
    head.position.y = STEM_HEIGHT;
    // Petals face every way, so a turn per flower keeps a bed of them from looking stamped out.
    head.rotation.y = turn;
    g.add(stem, bud, head);
    return { g, parts: { stem, bud, head } };
}

/**
 * The generator seed for a plant's look, from its kind and spot. The server echoes the coordinates
 * it was sent, and no two plants share a spot, so the seed a planter uses before the server answers
 * is the one every client derives from the shared plant: the look never changes when the id arrives.
 */
function seedOf({ kind, x, z }: PlantState): number {
    const key = `${kind}:${x}:${z}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    return ((h >>> 0) % 2147483646) + 1;
}

function unplant(world: World, plant: Plant): void {
    world.scene.remove(plant.g);
    const { tree } = plant;
    if (tree) {
        for (const m of tree.mats) m.dispose();
        const index = world.land.trees.indexOf(tree);
        if (index >= 0) world.land.trees.splice(index, 1);
        const solid = world.land.solids.findIndex((s) => s.x === tree.x && s.z === tree.z);
        if (solid >= 0) world.land.solids.splice(solid, 1);
    }
}

/** Removes a plant by id, as when the shared world says it is gone. */
export function removePlant(world: World, id: string): Plant | null {
    const index = world.plants.findIndex((p) => p.id === id);
    if (index < 0) return null;
    const [plant] = world.plants.splice(index, 1);
    unplant(world, plant);
    return plant;
}

/**
 * Adds a plant to the valley, or brings an existing one up to date with `state`, so a re-sent
 * snapshot is harmless. Its look (colour, pine or broadleaf, crown) is seeded from its kind and spot.
 */
export function addPlant(world: World, state: PlantState, shownAt = Date.now()): Plant {
    const existing = world.plants.find((p) => p.id === state.id);
    if (existing) {
        existing.plantedAt = state.plantedAt;
        existing.plantedBy = state.plantedBy ?? existing.plantedBy;
        existing.grown = false;
        return existing;
    }
    const rand = createRandom(seedOf(state));
    rand();
    const pine = rand() < 0.4;
    const color = petal(Math.floor(rand() * PETALS.length));
    let g: THREE.Group;
    let tree: Tree | null = null;
    let flower: FlowerParts | null = null;
    if (state.kind === 'tree') {
        tree = makeTree(world.scene, world.land, rand, state.x, state.z, SAPLING_SCALE, pine);
        tree.growing = true;
        g = tree.g;
    } else {
        ({ g, parts: flower } = buildFlower(color, rand() * Math.PI * 2));
        g.position.set(state.x, heightAt(state.x, state.z), state.z);
        world.scene.add(g);
    }
    g.scale.setScalar(0.001);
    const plant: Plant = { ...state, type: 'plant', g, tree, flower, color, pine, shownAt, grown: false };
    world.entities.set(g, plant);
    world.plants.push(plant);
    if (world.plants.length > MAX_PLANTS) {
        const oldest = world.plants.shift();
        if (oldest) unplant(world, oldest);
    }
    return plant;
}

/** Swaps a plant for its shared version, as when the server confirms one planted here and gives it an id. */
export function replacePlant(world: World, id: string, state: PlantState): Plant {
    const old = removePlant(world, id);
    return addPlant(world, state, old?.shownAt);
}

/** Seconds of normal growth it takes to reach a stage and progress, as the server reports them. */
export function secondsGrown(kind: PlantKind, { stage, progress }: Growth): number {
    const stages = STAGE_SECONDS[kind];
    let seconds = 0;
    for (let k = 0; k < Math.min(stage, stages.length); k++) seconds += stages[k];
    return stage < stages.length ? seconds + progress * stages[stage] : seconds;
}

export function growthAt(plant: PlantState, now: number): Growth {
    const stages = STAGE_SECONDS[plant.kind];
    let remaining = Math.max(0, (now - plant.plantedAt) / 1000);
    for (let stage = 0; stage < stages.length; stage++) {
        if (remaining < stages[stage]) return { stage, progress: remaining / stages[stage] };
        remaining -= stages[stage];
    }
    return { stage: stages.length, progress: 1 };
}

/** How far along a plant is, from 0 (just planted) to 1 (fully grown). */
export function growth(plant: PlantState, now: number): number {
    const { stage, progress } = growthAt(plant, now);
    return Math.min(1, (stage + progress) / STAGE_SECONDS[plant.kind].length);
}

/** A sprout's stem lengthens under a green bud; then the bud opens into the flower head. */
function shapeFlower({ stem, bud, head }: FlowerParts, { stage, progress }: Growth): void {
    const sprouting = stage === 0;
    stem.scale.y = sprouting ? 0.4 + 0.6 * progress : 1;
    bud.visible = sprouting;
    head.visible = !sprouting;
    if (sprouting) bud.position.y = STEM_HEIGHT * stem.scale.y + 0.02;
    else head.scale.setScalar(stage === 1 ? 0.3 + 0.7 * smooth(0, 1, progress) : 1);
}

export function growPlants(world: World, now: number): void {
    for (const p of world.plants) {
        if (p.grown) continue;
        const pop = Math.min(1, Math.max(0, (now - p.shownAt) / 1000 / POP_SECONDS[p.kind]));
        const k = growth(p, now);
        if (p.tree) {
            p.g.scale.setScalar(Math.max(0.001, smooth(0, 1, pop) * (0.3 + 0.7 * smooth(0, 1, k)) * SAPLING_SCALE));
            p.tree.growing = k < 1;
        } else if (p.flower) {
            shapeFlower(p.flower, growthAt(p, now));
            // Flowers pop up, overshoot a little and settle.
            const q = 1 - pop;
            p.g.scale.setScalar(Math.max(0.001, 1 + Math.sin(pop * Math.PI) * 0.25 * q - q * q * q));
        }
        p.grown = pop >= 1 && k >= 1;
    }
}

const FLOWER_STAGES = [
    { name: 'Sprout', note: 'Sprouting' },
    { name: 'bud', note: 'Budding' },
    { name: 'flower', note: 'In full bloom' },
] as const;
const TREE_STAGES = [
    { name: 'sapling', note: 'Just sprouted' },
    { name: 'Young', note: 'Growing' },
    { name: 'Growing', note: 'Almost grown' },
    { name: '', note: 'Fully grown' },
] as const;

export function describePlant(plant: Plant, now: number): { name: string; note: string } {
    const { stage } = growthAt(plant, now);
    let name: string;
    let note: string;
    if (plant.kind === 'tree') {
        const step = TREE_STAGES[Math.min(stage, TREE_STAGES.length - 1)];
        const noun = plant.pine ? 'pine' : 'tree';
        if (stage === 0) name = plant.pine ? 'Pine sapling' : 'Sapling';
        else name = step.name ? `${step.name} ${noun}` : `${noun[0].toUpperCase()}${noun.slice(1)}`;
        note = step.note;
    } else {
        const step = FLOWER_STAGES[Math.min(stage, FLOWER_STAGES.length - 1)];
        const colour = PETAL_NAMES[PETALS.findIndex((c) => c === plant.color)] ?? 'wild';
        name = stage === 0 ? step.name : `${colour[0].toUpperCase()}${colour.slice(1)} ${step.name}`;
        note = step.note;
    }
    return { name, note: plant.plantedBy ? `${note}, planted by ${plant.plantedBy}` : note };
}

/** Why a seed can't go here, or null if it can. */
function plotProblem(world: World, x: number, z: number): string | null {
    if (heightAt(x, z) < 0.25) return 'Seeds need dry land';
    if (Math.hypot(x, z) > VALLEY_RADIUS) return 'Plants must stay inside the valley';
    if (world.plants.some((p) => Math.hypot(p.x - x, p.z - z) < MIN_SPACING)) return 'Too close to another plant';
    return null;
}

const localId = (): string => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Plants a seed just in front of you. Every fifth seed is a sapling that grows into a tree. */
export function plantSeed(world: World): string | null {
    const p = world.me.g.position.clone().add(facing(world.me).multiplyScalar(0.9));
    const problem = plotProblem(world, p.x, p.z);
    if (problem) return problem;
    const planted = ++world.planted;
    const tree = planted % 5 === 0 && walkable(world.land.solids, p.x, p.z);
    const plant = addPlant(world, {
        id: localId(),
        kind: tree ? 'tree' : 'flower',
        x: p.x,
        z: p.z,
        plantedAt: Date.now(),
    });
    world.share?.planted(plant, false);
    world.me.walk = 0;
    world.me.squash = 0.25;
    world.me.gesture = { action: 'plant', at: world.elapsed };
    if (tree) return 'A sapling! It will grow into a tree';
    return planted === 1 ? 'You planted a seed: watch it sprout' : null;
}

/** Waters a plant: a little shower, and the shared world grows it faster for a while. */
export function waterPlant(world: World, plant: Plant): string {
    sprinkle(world, plant.g.position);
    world.share?.watered(plant);
    world.me.squash = 0.2;
    world.me.gesture = { action: 'plant', at: world.elapsed };
    return `You watered the ${describePlant(plant, Date.now()).name.toLowerCase()}`;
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
        if (heightAt(x, z) > 0.4 && !plotProblem(world, x, z)) {
            const seed = addPlant(world, { id: localId(), kind: 'flower', x, z, plantedAt: now });
            // Seeds land where they fall: one the valley turns away just doesn't come up.
            world.share?.planted(seed, true);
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
