import * as THREE from 'three';

import { G, M, petal, shadowy, std } from './materials';
import { fbm, hash, heightAt, POND, pondDist, type Random, wildness } from './terrain';

/** How far from the centre anyone may walk: inside the beach, short of the glass edge. */
export const WALK_RADIUS = 21;

/** A round obstacle the player and the animals walk around. */
export interface Solid {
    x: number;
    z: number;
    r: number;
}

export interface Pen {
    x: number;
    z: number;
    r: number;
}

export interface Tree {
    g: THREE.Group;
    crown: THREE.Group;
    x: number;
    z: number;
    s: number;
    pine: boolean;
    /** Cloned per tree so each one can fade out on its own when it hides the player. */
    mats: THREE.MeshStandardMaterial[];
    opacity: number;
    shake: number;
    growing: boolean;
}

export interface Landscape {
    pen: Pen;
    trees: Tree[];
    solids: Solid[];
    /** Wild flower patches: where butterflies and bees make their home. */
    flowerSpots: THREE.Vector3[];
}

export const inPen = (pen: Pen, x: number, z: number, margin = 0): boolean =>
    Math.hypot(x - pen.x, z - pen.z) < pen.r + margin;

export const clearOfSolids = (solids: Solid[], x: number, z: number, margin: number): boolean =>
    solids.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > (s.r + margin) ** 2);

/** Dry ground inside the walkable disc, clear of every obstacle: where you can stand. */
export const walkable = (solids: Solid[], x: number, z: number): boolean =>
    heightAt(x, z) > 0.3 && Math.hypot(x, z) < WALK_RADIUS && clearOfSolids(solids, x, z, 0.3);

export type Zone = 'Farm' | 'Wild Grass' | 'Pond' | 'Meadow';

export function zoneAt(pen: Pen, x: number, z: number): Zone {
    if (inPen(pen, x, z, 0.2)) return 'Farm';
    if (wildness(x, z) > 0.4) return 'Wild Grass';
    if (pondDist(x, z) < 5) return 'Pond';
    return 'Meadow';
}

/** The first flat, dry, tame spot in a scan from (-15, 14) toward (4, -6): the farm pen goes there. */
function findPen(): Pen {
    for (let cz = 14; cz >= -6; cz--) {
        for (let cx = -15; cx <= 4; cx++) {
            if (pondDist(cx, cz) < 7.5 || Math.hypot(cx, cz - 2) < 6 || wildness(cx, cz) > 0.02) continue;
            const hc = heightAt(cx, cz);
            let ok = hc > 0.7 && hc < 3.4;
            for (let k = 0; k < 16 && ok; k++) {
                const a = (k / 16) * 6.28;
                const h = heightAt(cx + Math.cos(a) * 4.3, cz + Math.sin(a) * 4.3);
                ok = h > 0.55 && Math.abs(h - hc) < 1.1;
            }
            if (ok) return { x: cx, z: cz, r: 3.6 };
        }
    }
    return { x: -6, z: 9, r: 3.6 };
}

function buildFence(scene: THREE.Scene, pen: Pen, solids: Solid[]): void {
    const N = 18;
    const gate = 4;
    const posts: THREE.Vector3[] = [];
    const postGeometry = new THREE.CylinderGeometry(0.07, 0.09, 0.95, 6);
    const railGeometry = new THREE.BoxGeometry(0.06, 0.07, 1);
    for (let k = 0; k < N; k++) {
        const a = (k / N) * 6.28;
        const x = pen.x + Math.cos(a) * pen.r;
        const z = pen.z + Math.sin(a) * pen.r;
        const h = heightAt(x, z);
        const post = shadowy(new THREE.Mesh(postGeometry, M.trunk));
        post.position.set(x, h + 0.4, z);
        scene.add(post);
        posts.push(new THREE.Vector3(x, h, z));
        solids.push({ x, z, r: 0.1 });
    }
    posts.forEach((a, k) => {
        if (k === gate) return;
        const b = posts[(k + 1) % N];
        for (const yy of [0.35, 0.72]) {
            const rail = shadowy(new THREE.Mesh(railGeometry, M.trunk));
            rail.scale.z = a.distanceTo(b);
            rail.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + yy, (a.z + b.z) / 2);
            rail.lookAt(b.x, b.y + yy, b.z);
            scene.add(rail);
        }
        solids.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: 0.22 });
    });
}

export function makeTree(
    scene: THREE.Scene,
    land: Landscape,
    rand: Random,
    x: number,
    z: number,
    s: number,
    pine: boolean,
): Tree {
    const g = new THREE.Group();
    const crown = new THREE.Group();
    g.add(crown);
    const mats: THREE.MeshStandardMaterial[] = [];
    const fadeable = (m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
        const c = m.clone();
        c.transparent = true;
        mats.push(c);
        return c;
    };
    const trunk = shadowy(new THREE.Mesh(G.trunk, fadeable(M.trunk)));
    trunk.position.y = 0.7;
    crown.add(trunk);
    if (pine) {
        for (let i = 0; i < 3; i++) {
            const c = shadowy(new THREE.Mesh(G.cone, fadeable(M.pine)));
            c.position.y = 1.6 + i * 0.75;
            c.scale.setScalar(1.15 - i * 0.3);
            crown.add(c);
        }
    } else {
        [M.leafA, M.leafB, M.leafC].forEach((leaf, i) => {
            const b = shadowy(new THREE.Mesh(G.blob, fadeable(leaf)));
            const bx = (rand() - 0.5) * 0.9;
            const bz = (rand() - 0.5) * 0.9;
            b.position.set(bx, 1.9 + i * 0.45, bz);
            b.scale.setScalar(1.05 - i * 0.22);
            const rx = rand() * 3;
            b.rotation.set(rx, rand() * 3, 0);
            crown.add(b);
        });
    }
    g.position.set(x, heightAt(x, z) - 0.1, z);
    g.scale.setScalar(s);
    g.rotation.y = rand() * 6;
    scene.add(g);
    const tree: Tree = { g, crown, x, z, s, shake: 0, pine, mats, opacity: 1, growing: false };
    land.trees.push(tree);
    land.solids.push({ x, z, r: 0.35 * s });
    return tree;
}

/**
 * Lays out the valley's fixed scenery from the seeded generator. The order of the calls into
 * `rand` is the layout, so reordering the passes below moves every tree and flower.
 */
export function buildLandscape(scene: THREE.Scene, rand: Random): Landscape {
    const pen = findPen();
    const land: Landscape = { pen, trees: [], solids: [], flowerSpots: [] };
    const { solids } = land;
    const spots: { x: number; z: number }[] = [];
    const free = (x: number, z: number, d: number): boolean =>
        spots.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > d * d);

    buildFence(scene, pen, solids);

    for (let n = 0, tries = 0; n < 52 && tries < 6000; tries++) {
        const x = (rand() - 0.5) * 38;
        const z = (rand() - 0.5) * 38;
        const h = heightAt(x, z);
        const density = fbm(x * 0.11 + 20, z * 0.11 + 5);
        if (
            h < 0.7 ||
            pondDist(x, z) < 5.2 ||
            inPen(pen, x, z, 1.8) ||
            wildness(x, z) > 0.25 ||
            !(density > 0.6 || rand() < 0.03) ||
            !free(x, z, 1.7) ||
            Math.hypot(x, z - 2) < 3
        )
            continue;
        spots.push({ x, z });
        const s = 0.8 + rand() * 0.55;
        makeTree(scene, land, rand, x, z, s, rand() < 0.35);
        n++;
    }

    for (let n = 0, tries = 0; n < 26 && tries < 3000; tries++) {
        const x = (rand() - 0.5) * 36;
        const z = (rand() - 0.5) * 36;
        const h = heightAt(x, z);
        if (h < 0.5 || pondDist(x, z) < 4.5 || inPen(pen, x, z, 1.3) || !free(x, z, 1.2)) continue;
        spots.push({ x, z });
        n++;
        const g = new THREE.Group();
        const bush = shadowy(new THREE.Mesh(G.blob, M.bush));
        bush.scale.set(0.7, 0.55, 0.7);
        bush.position.y = 0.35;
        g.add(bush);
        for (let i = 0; i < 5; i++) {
            const berry = new THREE.Mesh(G.small, M.berry);
            berry.scale.setScalar(0.07);
            const a = rand() * 6;
            berry.position.set(Math.cos(a) * 0.55, 0.3 + rand() * 0.3, Math.sin(a) * 0.55);
            g.add(berry);
        }
        g.position.set(x, h, z);
        scene.add(g);
        solids.push({ x, z, r: 0.55 });
    }

    for (let n = 0; n < 24; n++) {
        const a = rand() * 6.28;
        const r = 6 + rand() * 13;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const h = heightAt(x, z);
        if (inPen(pen, x, z, 1)) continue;
        const stone = shadowy(new THREE.Mesh(G.stone, M.stone));
        const sx = 0.3 + rand() * 0.6;
        const sy = 0.25 + rand() * 0.4;
        stone.scale.set(sx, sy, 0.3 + rand() * 0.6);
        stone.position.set(x, h, z);
        const rx = rand();
        const ry = rand() * 6;
        stone.rotation.set(rx, ry, rand());
        scene.add(stone);
        if (h > 0.3) solids.push({ x, z, r: Math.max(stone.scale.x, stone.scale.z) * 0.8 });
    }

    const mushroomStem = new THREE.CylinderGeometry(0.06, 0.08, 0.25, 6);
    const mushroomCap = new THREE.SphereGeometry(0.2, 8, 4, 0, 6.3, 0, 1.6);
    for (let n = 0, tries = 0; n < 12 && tries < 2000; tries++) {
        const x = (rand() - 0.5) * 30;
        const z = (rand() - 0.5) * 30;
        const h = heightAt(x, z);
        if (h < 0.8 || fbm(x * 0.11 + 20, z * 0.11 + 5) < 0.5) continue;
        n++;
        const stem = new THREE.Mesh(mushroomStem, M.stem);
        stem.position.set(x, h + 0.12, z);
        const cap = new THREE.Mesh(mushroomCap, M.cap);
        cap.position.set(x, h + 0.24, z);
        cap.castShadow = true;
        scene.add(stem, cap);
    }

    scatterGrass(scene, rand);
    scatterFlowers(scene, rand, land);
    floatLilyPads(scene, rand);
    return land;
}

const dummy = new THREE.Object3D();
const tint = new THREE.Color();

function scatterGrass(scene: THREE.Scene, rand: Random): void {
    const N = 1400;
    const meadow = [0x6fae4f, 0x86c15e, 0x5e9d45];
    const wild = [0xc9b453, 0xd9c46a, 0xb8a24a];
    const grass = new THREE.InstancedMesh(new THREE.ConeGeometry(0.07, 0.5, 3), std(0x6fae4f), N);
    let i = 0;
    while (i < N) {
        const x = (rand() - 0.5) * 40;
        const z = (rand() - 0.5) * 40;
        const h = heightAt(x, z);
        if (h < 0.45 || h > 5) continue;
        dummy.position.set(x, h + 0.18, z);
        const rx = (rand() - 0.5) * 0.5;
        const ry = rand() * 6;
        dummy.rotation.set(rx, ry, (rand() - 0.5) * 0.5);
        dummy.scale.setScalar(0.6 + rand() * 0.9);
        dummy.updateMatrix();
        grass.setMatrixAt(i, dummy.matrix);
        grass.setColorAt(i, tint.set((wildness(x, z) > 0.5 ? wild : meadow)[i % 3]));
        i++;
    }
    grass.receiveShadow = true;
    scene.add(grass);
}

function scatterFlowers(scene: THREE.Scene, rand: Random, land: Landscape): void {
    const N = 600;
    const heads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.13, 0), std(0xffffff, { roughness: 0.6 }), N);
    const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.018, 0.018, 0.32, 4), std(0x5f9a48), N);
    let i = 0;
    while (i < N) {
        const x = (rand() - 0.5) * 38;
        const z = (rand() - 0.5) * 38;
        const h = heightAt(x, z);
        if (
            h < 0.5 ||
            h > 4.5 ||
            pondDist(x, z) < 3.6 ||
            inPen(land.pen, x, z, 0.4) ||
            wildness(x, z) > 0.3 ||
            fbm(x * 0.15 + 40, z * 0.15) < 0.5
        )
            continue;
        const s = 0.8 + rand() * 0.5;
        dummy.rotation.set(0, rand() * 6, 0);
        dummy.scale.setScalar(s);
        dummy.position.set(x, h + 0.34 * s, z);
        dummy.updateMatrix();
        heads.setMatrixAt(i, dummy.matrix);
        // Neighbouring flowers share a colour, so the meadow reads as patches rather than confetti.
        heads.setColorAt(i, tint.set(petal(Math.floor(hash(Math.round(x / 3), Math.round(z / 3)) * 5 + rand() * 1.6))));
        dummy.position.y = h + 0.16 * s;
        dummy.updateMatrix();
        stems.setMatrixAt(i, dummy.matrix);
        if (i % 12 === 0) land.flowerSpots.push(new THREE.Vector3(x, h, z));
        i++;
    }
    heads.castShadow = true;
    scene.add(heads, stems);
}

function floatLilyPads(scene: THREE.Scene, rand: Random): void {
    const padMaterial = std(0x5f9a48, { side: THREE.DoubleSide });
    const blossomMaterial = std(0xf3b3c4);
    for (let n = 0; n < 9; n++) {
        const a = n * 0.7 + rand();
        const r = 0.8 + rand() * 1.6;
        const x = POND.x + Math.cos(a) * r;
        const z = POND.z + Math.sin(a) * r;
        const pad = new THREE.Mesh(new THREE.CircleGeometry(0.36, 10, 0.3, 5.9).rotateX(-Math.PI / 2), padMaterial);
        pad.position.set(x, 0.03, z);
        pad.rotation.y = rand() * 6;
        scene.add(pad);
        if (n % 3 === 0) {
            const blossom = new THREE.Mesh(G.small, blossomMaterial);
            blossom.scale.set(0.12, 0.08, 0.12);
            blossom.position.set(x, 0.1, z);
            scene.add(blossom);
        }
    }
}
