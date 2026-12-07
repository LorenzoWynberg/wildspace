import * as THREE from 'three';

import cowUrl from '../../models/animals/cow.glb?url';
import llamaUrl from '../../models/animals/llama.glb?url';
import pigUrl from '../../models/animals/pig.glb?url';
import pugUrl from '../../models/animals/pug.glb?url';
import sheepUrl from '../../models/animals/sheep.glb?url';
import { floatHeart } from './effects';
import { clearOfSolids, inPen, WALK_RADIUS } from './landscape';
import { G, M, shadowy } from './materials';
import { crossfade, instantiate, loadModel, type Model, type Rig } from './models';
import { type Roam, roamAt, type Pose } from './roam';
import { heightAt, pondDist, wildness } from './terrain';
import { createTag } from './ui';
import { flatDistance, type Stage, turnTo, type World } from './world';

export type SpeciesKind = 'rabbit' | 'cat' | 'dog' | 'cow' | 'pig' | 'sheep' | 'llama';

/** Body proportions for the one four-legged rig every animal is built from. */
interface Species {
    col: number;
    col2: number;
    w: number;
    h: number;
    len: number;
    leg: number;
    legR: number;
    head: number;
    ear: 'long' | 'up' | 'flop' | 'side';
    tail: 'puff' | 'up' | 'down' | 'curl';
    tailL?: number;
    snout?: boolean;
    horns?: boolean;
    spots?: boolean;
    /** Run speed when startled. */
    flee?: number;
}

const SPECIES: Record<SpeciesKind, Species> = {
    rabbit: {
        col: 0xd9cbb5,
        col2: 0xf6f1e8,
        w: 0.2,
        h: 0.18,
        len: 0.26,
        leg: 0.06,
        legR: 0.04,
        head: 0.16,
        ear: 'long',
        tail: 'puff',
        flee: 5.4,
    },
    cat: {
        col: 0xf0a35e,
        col2: 0xfff2e0,
        w: 0.17,
        h: 0.16,
        len: 0.32,
        leg: 0.2,
        legR: 0.04,
        head: 0.17,
        ear: 'up',
        tail: 'up',
        tailL: 0.42,
    },
    dog: {
        col: 0xb8834f,
        col2: 0x6b4a2b,
        w: 0.24,
        h: 0.22,
        len: 0.4,
        leg: 0.26,
        legR: 0.055,
        head: 0.21,
        ear: 'flop',
        tail: 'up',
        tailL: 0.3,
        snout: true,
    },
    cow: {
        col: 0xf4f1ea,
        col2: 0x2e2a28,
        w: 0.45,
        h: 0.42,
        len: 0.75,
        leg: 0.42,
        legR: 0.09,
        head: 0.3,
        ear: 'side',
        horns: true,
        snout: true,
        spots: true,
        tail: 'down',
        tailL: 0.55,
    },
    pig: {
        col: 0xf3b3b8,
        col2: 0xe48f99,
        w: 0.38,
        h: 0.33,
        len: 0.55,
        leg: 0.18,
        legR: 0.08,
        head: 0.28,
        ear: 'side',
        snout: true,
        tail: 'curl',
    },
    sheep: {
        col: 0xf6f1e6,
        col2: 0x3b3533,
        w: 0.4,
        h: 0.38,
        len: 0.5,
        leg: 0.3,
        legR: 0.06,
        head: 0.22,
        ear: 'side',
        tail: 'puff',
    },
    llama: {
        col: 0xb98a5e,
        col2: 0xf3ebdd,
        w: 0.3,
        h: 0.32,
        len: 0.5,
        leg: 0.55,
        legR: 0.06,
        head: 0.2,
        ear: 'up',
        tail: 'down',
        tailL: 0.2,
    },
};

const PET_REPLIES: Record<SpeciesKind, string> = {
    rabbit: 'The rabbit wiggles its nose',
    cat: 'Purrr',
    dog: 'Biscuit wags happily and trots after you',
    cow: 'Mooo',
    pig: 'Oink!',
    sheep: 'Baa!',
    llama: 'The llama hums softly',
};

/**
 * The species with a rigged model, which replaces the procedural stand-in once it loads. `pace` is the walking
 * speed, in metres a second, at which the walk clip's feet keep up with the ground; Biscuit's run has its own.
 */
const MODELS: Partial<Record<SpeciesKind, { url: string; pace: number; runPace?: number }>> = {
    cow: { url: cowUrl, pace: 0.5 },
    pig: { url: pigUrl, pace: 0.42 },
    sheep: { url: sheepUrl, pace: 0.6 },
    llama: { url: llamaUrl, pace: 0.7 },
    dog: { url: pugUrl, pace: 0.35, runPace: 1.2 },
};

/** How each species roams when nothing else has its attention: patch size, walking pace and seconds per leg. */
const ROAMING: Record<SpeciesKind, { radius: number; speed: number; leg: number }> = {
    rabbit: { radius: 3, speed: 1.8, leg: 5 },
    cat: { radius: 3.5, speed: 1.1, leg: 8 },
    dog: { radius: 3.5, speed: 0.6, leg: 12 },
    cow: { radius: 2.4, speed: 0.7, leg: 11 },
    pig: { radius: 2.4, speed: 0.8, leg: 9 },
    sheep: { radius: 2.4, speed: 0.7, leg: 10 },
    llama: { radius: 2.4, speed: 0.8, leg: 10 },
};

/** The penned species, and how close, centre to centre, each lets another come: half a body length, give or take. */
const ROOM: Partial<Record<SpeciesKind, number>> = { cow: 0.6, pig: 0.45, sheep: 0.45, llama: 0.42 };
/** The widest a clip's playback rate strays from its own: past this, feet slide rather than legs blur. */
const RATE = { min: 0.5, max: 2.5 };
/** Seconds an animal stays put and content after a pat. */
const LOVED_SECONDS = 2.5;
/** Seconds Biscuit trots after whoever petted him last. */
const HEEL_SECONDS = 30;
/**
 * A clock correction bigger than this (the first snapshot's, typically) puts every animal straight where the shared
 * clock says, rather than sending the whole valley scurrying there.
 */
const CLOCK_JUMP_MS = 250;
let clockSeen = 0;
/** Further than this from where its roaming says it should be, an animal walks back rather than gliding. */
const ASTRAY = 0.3;

export interface Animal {
    type: 'animal';
    /** Its place in the valley's list, the same on every screen: how a whisper names it. */
    id: number;
    kind: SpeciesKind;
    sp: Species;
    name: string;
    g: THREE.Group;
    /** The procedural stand-in, until the rigged model takes its place. */
    body: THREE.Group;
    legs: THREE.Group[];
    tail: THREE.Group;
    roam: Roam;
    /** Gait phase, advanced while walking. */
    phase: number;
    moving: number;
    /** Seconds of contentment left after being petted. */
    loved: number;
    /** Seconds left of the happy hop a pat starts. */
    hop: number;
    sit: number;
    /** Cats take turns trailing after you. */
    follow: boolean;
    /** Biscuit's: whoever petted him last, and when (by this browser's clock) he stops trotting after them. */
    heel: { leader: THREE.Object3D; until: number } | null;
    rig: Rig | null;
    /** The clip the model is showing. */
    showing: string;
    tag: HTMLDivElement | null;
}

const animalMaterial = (color: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true });

function buildRig(stage: Stage, kind: SpeciesKind, o: Species) {
    const g = new THREE.Group();
    const body = new THREE.Group();
    g.add(body);
    const mat = animalMaterial(o.col);
    const mat2 = animalMaterial(o.col2);
    const legs: THREE.Group[] = [];
    const H = o.head;
    const legLen = o.leg + o.h * 0.35;

    const torso = shadowy(new THREE.Mesh(G.small, mat));
    torso.scale.set(o.w, o.h, o.len);
    torso.position.y = o.leg + o.h * 0.8;
    body.add(torso);
    for (const [sx, sz] of [
        [-1, 1],
        [1, 1],
        [-1, -1],
        [1, -1],
    ]) {
        const leg = new THREE.Group();
        leg.position.set(sx * o.w * 0.55, legLen, sz * o.len * 0.58);
        const m = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(o.legR, o.legR * 0.85, legLen, 6), mat2));
        m.position.y = -legLen / 2;
        leg.add(m);
        body.add(leg);
        legs.push(leg);
    }

    const head = new THREE.Group();
    head.position.set(0, o.leg + o.h * 1.45, o.len * 0.92);
    body.add(head);
    const skull = shadowy(new THREE.Mesh(G.small, mat));
    skull.scale.setScalar(H);
    head.add(skull);
    for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(G.small, M.eye);
        eye.scale.setScalar(H * 0.16);
        eye.position.set(sx * H * 0.42, H * 0.22, H * 0.86);
        head.add(eye);
        let ear: THREE.Mesh;
        if (o.ear === 'long') {
            ear = new THREE.Mesh(G.small, mat);
            ear.scale.set(H * 0.2, H * 0.8, H * 0.12);
            ear.position.set(sx * H * 0.35, H * 1.35, -H * 0.1);
            ear.rotation.z = -sx * 0.15;
        } else if (o.ear === 'up') {
            ear = new THREE.Mesh(new THREE.ConeGeometry(H * 0.32, H * 0.65, 4), mat);
            ear.position.set(sx * H * 0.55, H * 0.85, 0);
            ear.rotation.z = -sx * 0.25;
        } else if (o.ear === 'flop') {
            ear = new THREE.Mesh(G.small, mat2);
            ear.scale.set(H * 0.2, H * 0.5, H * 0.32);
            ear.position.set(sx * H * 0.88, 0, -H * 0.05);
        } else {
            ear = new THREE.Mesh(G.small, mat2);
            ear.scale.set(H * 0.38, H * 0.12, H * 0.22);
            ear.position.set(sx * H, H * 0.35, -H * 0.1);
        }
        head.add(ear);
        if (o.horns) {
            const horn = new THREE.Mesh(new THREE.ConeGeometry(H * 0.1, H * 0.4, 5), M.stem);
            horn.position.set(sx * H * 0.55, H * 0.95, -H * 0.15);
            horn.rotation.z = -sx * 0.5;
            head.add(horn);
        }
    }
    if (o.snout) {
        const pig = kind === 'pig';
        const snout = shadowy(new THREE.Mesh(G.small, pig ? mat2 : mat));
        snout.scale.set(H * 0.5, H * 0.38, H * 0.5);
        snout.position.set(0, -H * 0.25, H * 0.85);
        head.add(snout);
        const nose = new THREE.Mesh(G.small, pig ? mat2 : M.eye);
        nose.scale.setScalar(H * 0.13);
        nose.position.set(0, -H * 0.14, H * 1.3);
        head.add(nose);
    }

    const tail = new THREE.Group();
    tail.position.set(0, o.leg + o.h * 1.1, -o.len * 0.95);
    body.add(tail);
    if (o.tail === 'puff') {
        const puff = new THREE.Mesh(G.small, mat2);
        puff.scale.setScalar(0.07);
        tail.add(puff);
    } else if (o.tail === 'curl') {
        tail.add(new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.02, 5, 10, 5), mat));
    } else {
        const length = o.tailL ?? 0.3;
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, length, 5), mat);
        stick.position.y = length / 2;
        tail.add(stick);
        tail.rotation.x = o.tail === 'up' ? -0.5 : -2.5;
    }
    if (o.spots) {
        for (let k = 0; k < 5; k++) {
            const spot = new THREE.Mesh(G.small, mat2);
            const a = stage.rand() * 6.28;
            spot.scale.set(o.w * 0.42, o.h * 0.42, o.len * 0.28);
            const sy = o.leg + o.h * 0.8 + Math.sin(a) * o.h * 0.6;
            spot.position.set(Math.cos(a) * o.w * 0.6, sy, (stage.rand() - 0.5) * o.len * 0.7);
            body.add(spot);
        }
    }
    return { g, body, legs, tail };
}

/** Frees what the stand-in owns; the valley's shared geometries and materials stay. */
function disposeStandIn(body: THREE.Group): void {
    const shared = new Set<unknown>([...Object.values(G), ...Object.values(M)]);
    body.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        if (!shared.has(object.geometry)) object.geometry.dispose();
        if (!shared.has(object.material)) (object.material as THREE.Material).dispose();
    });
}

function upgrade(a: Animal, model: Model): void {
    a.rig = instantiate(model, (clip) => clip !== 'jump');
    a.g.remove(a.body);
    disposeStandIn(a.body);
    a.g.add(a.rig.root);
    a.showing = '';
}

/** Swaps every animal of a species with a model to that model as it arrives; until then the stand-in stays. */
function loadModels(animals: Animal[]): void {
    for (const [kind, spec] of Object.entries(MODELS)) {
        const herd = animals.filter((a) => a.kind === kind);
        if (!spec || herd.length === 0) continue;
        loadModel(spec.url).then(
            (model) => herd.forEach((a) => upgrade(a, model)),
            (error: unknown) => console.warn(`The ${kind} model did not load`, error),
        );
    }
}

function spawnAnimal(
    stage: Stage,
    animals: Animal[],
    kind: SpeciesKind,
    home: [number, number],
    ok: (x: number, z: number) => boolean,
): Animal {
    const sp = SPECIES[kind];
    const rig = buildRig(stage, kind, sp);
    const id = animals.length;
    const roam: Roam = { seed: 7919 * (id + 1), homeX: home[0], homeZ: home[1], ok, ...ROAMING[kind] };
    stage.scene.add(rig.g);
    const animal: Animal = {
        ...rig,
        type: 'animal',
        id,
        kind,
        sp,
        name: kind[0].toUpperCase() + kind.slice(1),
        roam,
        phase: stage.rand() * 6,
        moving: 0,
        loved: 0,
        hop: 0,
        sit: 0,
        follow: false,
        heel: null,
        rig: null,
        showing: '',
        tag: null,
    };
    const pose = roamAt(roam, Date.now() / 1000);
    rig.g.position.set(pose.x, heightAt(pose.x, pose.z), pose.z);
    rig.g.rotation.y = pose.heading;
    stage.entities.set(animal.g, animal);
    animals.push(animal);
    return animal;
}

function landPoint(stage: Stage, ok: (x: number, z: number) => boolean): [number, number] {
    for (let k = 0; k < 600; k++) {
        const x = (stage.rand() - 0.5) * 38;
        const z = (stage.rand() - 0.5) * 38;
        if (heightAt(x, z) > 0.5 && Math.hypot(x, z) < 19 && ok(x, z)) return [x, z];
    }
    return [0, -4];
}

/**
 * Rabbits and cats roam the tended meadow; cows, pigs, sheep and llamas share the farm pen; Biscuit keeps near
 * the spawn point until somebody pets him. Every screen builds the same list in the same order, and a whisper
 * names an animal by its place in it.
 */
export function populateAnimals(stage: Stage): { animals: Animal[]; dog: Animal } {
    const { pen } = stage.land;
    // Roaming may only depend on what every screen shares, so planted trees, which join the solids later, are left out.
    const solids = [...stage.land.solids];
    const meadow = (x: number, z: number): boolean =>
        wildness(x, z) < 0.2 && !inPen(pen, x, z, 1) && pondDist(x, z) > 4 && clearOfSolids(solids, x, z, 0.4);
    const yard = (x: number, z: number): boolean =>
        heightAt(x, z) > 0.5 &&
        Math.hypot(x, z) < WALK_RADIUS - 1 &&
        !inPen(pen, x, z, 0.8) &&
        clearOfSolids(solids, x, z, 0.4);
    // Kept a body's length off the fence, so no nose or tail pokes through it.
    const penned = (x: number, z: number): boolean => inPen(pen, x, z, -1);
    const animals: Animal[] = [];
    for (let k = 0; k < 7; k++) spawnAnimal(stage, animals, 'rabbit', landPoint(stage, meadow), meadow);
    for (let k = 0; k < 2; k++) spawnAnimal(stage, animals, 'cat', landPoint(stage, meadow), meadow);
    const dog = spawnAnimal(stage, animals, 'dog', [1.4, 3.6], yard);
    dog.name = 'Biscuit';
    dog.tag = createTag('Biscuit');
    for (const kind of ['cow', 'cow', 'pig', 'pig', 'sheep', 'sheep', 'llama', 'llama'] as const) {
        spawnAnimal(stage, animals, kind, [pen.x, pen.z], penned);
    }
    loadModels(animals);
    return { animals, dog };
}

/** Farm animals stay inside the pen; everyone else stays out of it, off the water and clear of obstacles. */
function okFor(world: World, a: Animal, x: number, z: number): boolean {
    const { pen, solids } = world.land;
    if (heightAt(x, z) < 0.3 || Math.hypot(x, z) > WALK_RADIUS) return false;
    if (a.kind in ROOM) return inPen(pen, x, z, -0.5);
    if (inPen(pen, x, z, 0.35)) return false;
    return clearOfSolids(solids, x, z, 0.15);
}

/** Headings tried, off the straight one, when something is in the way: always the same side first, so no dithering. */
const DETOURS = [0, 0.7, -0.7, 1.4, -1.4];

/** Takes a step toward a point, veering round whatever is in the way. Returns whether it got anywhere. */
function stepTo(world: World, a: Animal, tx: number, tz: number, speed: number, dt: number): boolean {
    const p = a.g.position;
    const d = Math.hypot(tx - p.x, tz - p.z);
    if (d < 0.08) return true;
    const s = Math.min(d, speed * dt);
    const straight = Math.atan2(tx - p.x, tz - p.z);
    for (const detour of DETOURS) {
        const heading = straight + detour;
        const nx = p.x + Math.sin(heading) * s;
        const nz = p.z + Math.cos(heading) * s;
        if (!okFor(world, a, nx, nz)) continue;
        p.x = nx;
        p.z = nz;
        turnTo(a.g, heading, Math.min(1, dt * 9));
        a.moving = speed;
        return true;
    }
    return false;
}

/**
 * Back on the path every screen agrees on: close by, it glides onto it; further out (after fleeing, following
 * or a pat) it walks back, straight through anything that would otherwise keep it stuck away.
 */
function rejoin(world: World, a: Animal, pose: Pose, dt: number): void {
    const p = a.g.position;
    const off = Math.hypot(pose.x - p.x, pose.z - p.z);
    if (off > ASTRAY) {
        const speed = Math.max(a.roam.speed * 2, 1.4);
        if (stepTo(world, a, pose.x, pose.z, speed, dt)) return;
        const s = Math.min(off, speed * dt);
        p.x += ((pose.x - p.x) / off) * s;
        p.z += ((pose.z - p.z) / off) * s;
        a.moving = speed;
        return;
    }
    const k = Math.min(1, dt * 10);
    p.x += (pose.x - p.x) * k;
    p.z += (pose.z - p.z) * k;
    turnTo(a.g, pose.heading, Math.min(1, dt * 6));
    a.moving = pose.speed;
}

function fleeFrom(world: World, a: Animal, from: THREE.Vector3, speed: number, dt: number): void {
    const p = a.g.position;
    const dx = p.x - from.x;
    const dz = p.z - from.z;
    const d = Math.hypot(dx, dz) || 1;
    stepTo(world, a, p.x + (dx / d) * 2, p.z + (dz / d) * 2, speed, dt);
}

function face(a: Animal, at: THREE.Vector3, k: number): void {
    turnTo(a.g, Math.atan2(at.x - a.g.position.x, at.z - a.g.position.z), k);
}

/** Biscuit trots to a spot just behind his leader's shoulder, then sits and watches them. */
function trotAfter(world: World, a: Animal, leader: THREE.Object3D, dt: number): void {
    const lp = leader.position;
    const d = flatDistance(a.g.position, lp);
    if (d > 2.2) {
        const fx = Math.sin(leader.rotation.y);
        const fz = Math.cos(leader.rotation.y);
        stepTo(world, a, lp.x - fx * 1.3 + fz * 0.8, lp.z - fz * 1.3 - fx * 0.8, d > 6 ? 6.5 : 4.6, dt);
    } else face(a, lp, Math.min(1, dt * 5));
}

/**
 * Nudges penned animals apart where their paths cross, so none walks through another. It works on where every
 * screen agrees they are, never on where they stand here, so every screen nudges them alike.
 */
function spaceOut(animals: Animal[], poses: Pose[]): void {
    for (let i = 0; i < animals.length; i++) {
        const ri = ROOM[animals[i].kind];
        if (ri === undefined) continue;
        for (let j = i + 1; j < animals.length; j++) {
            const rj = ROOM[animals[j].kind];
            if (rj === undefined) continue;
            const a = poses[i];
            const b = poses[j];
            const d = Math.hypot(b.x - a.x, b.z - a.z);
            const overlap = ri + rj - d;
            if (overlap <= 0) continue;
            // Two on the very same spot part along a fixed line rather than not at all.
            const ux = d > 1e-6 ? (b.x - a.x) / d : 1;
            const uz = d > 1e-6 ? (b.z - a.z) / d : 0;
            const ax = a.x - (ux * overlap) / 2;
            const az = a.z - (uz * overlap) / 2;
            const bx = b.x + (ux * overlap) / 2;
            const bz = b.z + (uz * overlap) / 2;
            if (animals[i].roam.ok(ax, az)) Object.assign(a, { x: ax, z: az });
            if (animals[j].roam.ok(bx, bz)) Object.assign(b, { x: bx, z: bz });
        }
    }
}

/** Moves every animal for this frame. `now` is this browser's clock; the world's offset turns it into the shared one. */
export function updateAnimals(world: World, dt: number, now: number): void {
    const seconds = (now - world.clockOffset) / 1000;
    const mp = world.me.g.position;
    const dogPosition = world.dog.g.position;
    const poses = world.animals.map((a) => roamAt(a.roam, seconds));
    spaceOut(world.animals, poses);
    const jumped = Math.abs(world.clockOffset - clockSeen) > CLOCK_JUMP_MS;
    clockSeen = world.clockOffset;
    world.animals.forEach((a, i) => {
        const pose = poses[i];
        if (jumped && !a.heel) a.g.position.set(pose.x, a.g.position.y, pose.z);
        a.moving = 0;
        a.loved = Math.max(0, a.loved - dt);
        a.hop = Math.max(0, a.hop - dt);
        const dMe = flatDistance(a.g.position, mp);
        switch (a.kind) {
            case 'rabbit': {
                // Rabbits are shy: they dart away from you and from Biscuit unless you've just petted them.
                let threat: THREE.Vector3 | null = null;
                let closest = Infinity;
                for (const t of [
                    { p: mp, r: 3.2 },
                    { p: dogPosition, r: 2.4 },
                ]) {
                    const d = flatDistance(a.g.position, t.p);
                    if (d < t.r && d < closest) {
                        closest = d;
                        threat = t.p;
                    }
                }
                if (a.loved > 0) break;
                if (threat) fleeFrom(world, a, threat, a.sp.flee ?? 5, dt);
                else rejoin(world, a, pose, dt);
                break;
            }
            case 'cat':
                a.sit = a.loved > 0 ? 1 : Math.max(0, a.sit - dt);
                if (a.loved > 0) face(a, mp, Math.min(1, dt * 4));
                else if (a.follow && dMe < 8 && dMe > 1.6) stepTo(world, a, mp.x, mp.z, 1.7, dt);
                else {
                    if (world.rand() < dt * 0.06) a.follow = !a.follow;
                    rejoin(world, a, pose, dt);
                }
                break;
            case 'dog':
                // A leader who has left the valley, or whose turn is up, lets him go back to his own wandering.
                if (a.heel && (a.heel.leader.parent === null || now > a.heel.until)) a.heel = null;
                if (a.heel) trotAfter(world, a, a.heel.leader, dt);
                else rejoin(world, a, pose, dt);
                a.sit = a.moving || !a.heel ? 0 : Math.min(1, a.sit + dt * 3);
                break;
            default:
                if (a.loved <= 0) rejoin(world, a, pose, dt);
                break;
        }
    });
}

/** Plays the clip that fits what the animal is doing, its feet kept roughly in step with the ground. */
function animateModel(a: Animal, rig: Rig, dt: number): void {
    const spec = MODELS[a.kind];
    if (!spec) return;
    const { pace, runPace } = spec;
    let clip = 'idle';
    let rate = 1;
    if (a.hop > 0) clip = 'jump';
    else if (runPace && a.moving > (pace + runPace) / 2) {
        clip = 'run';
        rate = a.moving / runPace;
    } else if (a.moving) {
        clip = 'walk';
        rate = a.moving / pace;
    }
    rate = Math.min(RATE.max, Math.max(RATE.min, rate));
    if (clip !== a.showing) {
        a.showing = clip;
        crossfade(rig, clip, rate);
    } else if (rig.current) rig.current.timeScale = rate;
    rig.mixer.update(dt);
}

export function animateAnimal(world: World, a: Animal, dt: number): void {
    const p = a.g.position;
    p.y = heightAt(p.x, p.z);
    if (a.rig) {
        animateModel(a, a.rig, dt);
        return;
    }
    if (a.moving) a.phase += dt * (3 + a.moving * 2.2);
    const swing = a.moving ? Math.sin(a.phase) * 0.7 : 0;
    if (a.kind === 'rabbit') a.body.position.y = a.moving ? Math.abs(Math.sin(a.phase * 0.8)) * 0.22 : 0;
    else {
        a.legs[0].rotation.x = a.legs[3].rotation.x = swing;
        a.legs[1].rotation.x = a.legs[2].rotation.x = -swing;
        a.body.position.y = a.moving ? Math.abs(Math.sin(a.phase)) * 0.04 : 0;
    }
    a.body.rotation.x = -0.3 * a.sit;
    const t = world.elapsed;
    a.tail.rotation.z =
        (a.kind === 'dog' && a.sit > 0.5) || a.loved > 0 ? Math.sin(t * 16) * 0.6 : Math.sin(t * 2 + a.phase) * 0.1;
}

/**
 * An animal petted by you or, as a whisper tells it, by someone else: it stops, hops for joy and a heart floats
 * up. Biscuit then trots after the petter, the newest one winning.
 */
export function petFrom(world: World, a: Animal, by: THREE.Object3D): void {
    floatHeart(world, a.g.position);
    a.loved = LOVED_SECONDS;
    a.hop = a.rig?.clips.get('jump')?.getClip().duration ?? 0;
    // A pat while the last hop still shows starts it over.
    a.showing = '';
    if (a === world.dog) a.heel = { leader: by, until: Date.now() + HEEL_SECONDS * 1000 };
}

/** You pet an animal, and the shared world hears of it. Returns its reply. */
export function pet(world: World, a: Animal): string {
    petFrom(world, a, world.me.g);
    world.share?.petted(a);
    return PET_REPLIES[a.kind];
}

export function nearestAnimal(world: World, radius: number): Animal | null {
    let best: Animal | null = null;
    let bd = radius;
    for (const a of world.animals) {
        const d = flatDistance(a.g.position, world.me.g.position);
        if (d < bd) {
            bd = d;
            best = a;
        }
    }
    return best;
}
