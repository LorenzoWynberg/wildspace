import * as THREE from 'three';

import { clearOfSolids, inPen, WALK_RADIUS } from './landscape';
import { floatHeart } from './effects';
import { G, M, shadowy } from './materials';
import { facing } from './player';
import { heightAt, pondDist, wildness } from './terrain';
import { createTag } from './ui';
import { flatDistance, type Stage, turnTo, type World } from './world';

export type SpeciesKind = 'rabbit' | 'cat' | 'dog' | 'cow' | 'pig';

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
    speed?: number;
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
        speed: 0.8,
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
        speed: 0.9,
    },
};

const PET_REPLIES: Record<SpeciesKind, string> = {
    rabbit: 'The rabbit wiggles its nose',
    cat: 'Purrr',
    dog: 'Biscuit wags happily',
    cow: 'Mooo',
    pig: 'Oink!',
};

export interface Animal {
    type: 'animal';
    kind: SpeciesKind;
    sp: Species;
    name: string;
    g: THREE.Group;
    body: THREE.Group;
    legs: THREE.Group[];
    tail: THREE.Group;
    target: [number, number] | null;
    wait: number;
    /** Gait phase, advanced while walking. */
    phase: number;
    moving: number;
    /** Seconds of contentment left after being petted. */
    loved: number;
    sit: number;
    /** Cats take turns trailing after you. */
    follow: boolean;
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

export function spawnAnimal(stage: Stage, animals: Animal[], kind: SpeciesKind, x: number, z: number): Animal {
    const sp = SPECIES[kind];
    const rig = buildRig(stage, kind, sp);
    rig.g.position.set(x, heightAt(x, z), z);
    rig.g.rotation.y = stage.rand() * 6.28;
    stage.scene.add(rig.g);
    const animal: Animal = {
        ...rig,
        type: 'animal',
        kind,
        sp,
        name: kind[0].toUpperCase() + kind.slice(1),
        target: null,
        wait: stage.rand() * 3,
        phase: stage.rand() * 6,
        moving: 0,
        loved: 0,
        sit: 0,
        follow: false,
        tag: null,
    };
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

/** Rabbits and cats roam the tended meadow; the cows and pigs live in the farm pen; Biscuit follows you. */
export function populateAnimals(stage: Stage): { animals: Animal[]; dog: Animal } {
    const { pen, solids } = stage.land;
    const meadow = (x: number, z: number): boolean =>
        wildness(x, z) < 0.2 && !inPen(pen, x, z, 1) && pondDist(x, z) > 4 && clearOfSolids(solids, x, z, 0.4);
    const animals: Animal[] = [];
    for (let k = 0; k < 7; k++) spawnAnimal(stage, animals, 'rabbit', ...landPoint(stage, meadow));
    for (let k = 0; k < 2; k++) spawnAnimal(stage, animals, 'cat', ...landPoint(stage, meadow));
    const dog = spawnAnimal(stage, animals, 'dog', 1.4, 3.6);
    dog.name = 'Biscuit';
    dog.tag = createTag('Biscuit');
    for (const kind of ['cow', 'cow', 'cow', 'pig', 'pig', 'pig'] as const) {
        const a = stage.rand() * 6.28;
        const r = stage.rand() * (pen.r - 1.2);
        spawnAnimal(stage, animals, kind, pen.x + Math.cos(a) * r, pen.z + Math.sin(a) * r);
    }
    return { animals, dog };
}

/** Farm animals stay inside the pen; everyone else stays out of it, off the water and clear of obstacles. */
function okFor(world: World, a: Animal, x: number, z: number): boolean {
    const { pen, solids } = world.land;
    if (heightAt(x, z) < 0.3 || Math.hypot(x, z) > WALK_RADIUS) return false;
    if (a.kind === 'cow' || a.kind === 'pig') return inPen(pen, x, z, -0.5);
    if (inPen(pen, x, z, 0.35)) return false;
    return clearOfSolids(solids, x, z, 0.15);
}

function stepTo(world: World, a: Animal, tx: number, tz: number, speed: number, dt: number): number {
    const p = a.g.position;
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.08) return d;
    const s = Math.min(d, speed * dt);
    const nx = p.x + (dx / d) * s;
    const nz = p.z + (dz / d) * s;
    if (okFor(world, a, nx, nz)) {
        p.x = nx;
        p.z = nz;
    } else if (okFor(world, a, nx, p.z)) p.x = nx;
    else if (okFor(world, a, p.x, nz)) p.z = nz;
    else {
        a.target = null;
        a.wait = 0.3;
        return 0;
    }
    turnTo(a.g, Math.atan2(dx, dz), Math.min(1, dt * 9));
    a.moving = speed;
    return d;
}

function wander(world: World, a: Animal, dt: number, range: number, speed: number, pause: [number, number]): void {
    if (a.wait > 0) {
        a.wait -= dt;
        return;
    }
    if (!a.target) {
        for (let k = 0; k < 12; k++) {
            const x = a.g.position.x + (world.rand() - 0.5) * range * 2;
            const z = a.g.position.z + (world.rand() - 0.5) * range * 2;
            if (okFor(world, a, x, z)) {
                a.target = [x, z];
                break;
            }
        }
        if (!a.target) {
            a.wait = 0.5;
            return;
        }
    }
    if (stepTo(world, a, a.target[0], a.target[1], speed, dt) < 0.15) {
        a.target = null;
        a.wait = pause[0] + world.rand() * pause[1];
    }
}

function fleeFrom(world: World, a: Animal, from: THREE.Vector3, speed: number, dt: number): void {
    const p = a.g.position;
    const dx = p.x - from.x;
    const dz = p.z - from.z;
    const d = Math.hypot(dx, dz) || 1;
    stepTo(world, a, p.x + (dx / d) * 2, p.z + (dz / d) * 2, speed, dt);
}

function faceMe(a: Animal, mp: THREE.Vector3, k: number): void {
    turnTo(a.g, Math.atan2(mp.x - a.g.position.x, mp.z - a.g.position.z), k);
}

export function updateAnimals(world: World, dt: number): void {
    const mp = world.me.g.position;
    const dogPosition = world.dog.g.position;
    for (const a of world.animals) {
        a.moving = 0;
        a.loved = Math.max(0, a.loved - dt);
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
                if (a.loved > 0) a.target = null;
                else if (threat) {
                    fleeFrom(world, a, threat, a.sp.flee ?? 5, dt);
                    a.target = null;
                } else wander(world, a, dt, 3, 1.8, [1, 3]);
                break;
            }
            case 'cat':
                a.sit = a.loved > 0 ? 1 : Math.max(0, a.sit - dt);
                if (a.loved > 0) faceMe(a, mp, Math.min(1, dt * 4));
                else if (a.follow && dMe < 8 && dMe > 1.6) stepTo(world, a, mp.x, mp.z, 1.7, dt);
                else {
                    if (world.rand() < dt * 0.06) a.follow = !a.follow;
                    wander(world, a, dt, 3, 1.1, [2, 5]);
                }
                break;
            case 'dog':
                // Biscuit trots to a spot just behind your shoulder, then sits and watches you.
                if (dMe > 2.2) {
                    const f = facing(world.me);
                    stepTo(
                        world,
                        a,
                        mp.x - f.x * 1.3 + f.z * 0.8,
                        mp.z - f.z * 1.3 - f.x * 0.8,
                        dMe > 6 ? 6.5 : 4.6,
                        dt,
                    );
                } else faceMe(a, mp, Math.min(1, dt * 5));
                a.sit = a.moving ? 0 : Math.min(1, a.sit + dt * 3);
                break;
            case 'cow':
            case 'pig':
                if (a.loved <= 0) wander(world, a, dt, 2, a.sp.speed ?? 1, [2, 6]);
                break;
        }
    }
}

export function animateAnimal(world: World, a: Animal, dt: number): void {
    const p = a.g.position;
    p.y = heightAt(p.x, p.z);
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

/** Pets an animal: it stops, looks content for a moment and a heart floats up. Returns its reply. */
export function pet(world: World, a: Animal): string {
    floatHeart(world, a.g.position);
    a.loved = 2.5;
    a.target = null;
    a.wait = 2;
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
