import * as THREE from 'three';

/** Radius of the island disc; everything walkable sits inside it. */
export const ISLAND_RADIUS = 24;
export const POND = { x: 5, z: 4 } as const;

export type Random = () => number;

/**
 * A seeded Park–Miller generator. The whole valley is laid out from one seed, so every
 * visitor sees the same trees, stones and flowers in the same places.
 */
export function createRandom(seed: number): Random {
    let state = seed;
    return () => {
        state = (state * 16807) % 2147483647;
        return state / 2147483647;
    };
}

export function hash(x: number, y: number): number {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x: number, y: number): number {
    let f = 0;
    let amp = 0.5;
    let fr = 1;
    for (let i = 0; i < 4; i++) {
        f += amp * valueNoise(x * fr, y * fr);
        fr *= 2;
        amp *= 0.5;
    }
    return f;
}

export function smooth(a: number, b: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

export function heightAt(x: number, z: number): number {
    const r = Math.hypot(x, z);
    const n = fbm(x * 0.09 + 3, z * 0.09 + 7);
    const island = smooth(21, 13, r + (n - 0.5) * 7);
    let h = -1.2 + island * (1.9 + n * 2.4);
    h += island * 2.6 * Math.exp(-((x + 8) ** 2 + (z + 7) ** 2) / 38);
    const pd = Math.hypot(x - POND.x, z - POND.z);
    return h - 3.3 * Math.exp(-(pd * pd) / 11);
}

export const pondDist = (x: number, z: number): number => Math.hypot(x - POND.x, z - POND.z);

/** 0 in the tended meadow, 1 deep in the golden Wild Grass on the island's east side. */
export const wildness = (x: number, z: number): number => smooth(7, 11, x + (fbm(x * 0.2 + 9, z * 0.2) - 0.5) * 5);

const MEADOW_GREENS = [0x8cc46a, 0x84bd62, 0x95ca72, 0x7db75c];
const WILD_GOLDS = [0xd8c46c, 0xcfb95f, 0xdecd7c, 0xc6b056];

function terrainColor(y: number, x: number, z: number, normalY: number): number {
    if (y < -0.7) return 0xc4b585;
    if (y < 0.4) return 0xead9a0;
    if (normalY < 0.72) return 0x9b8d78;
    if (y > 4.6) return 0x9fb07a;
    const palette = wildness(x, z) > 0.5 ? WILD_GOLDS : MEADOW_GREENS;
    return palette[Math.floor(hash(x * 1.7, z * 1.3) * 4)] ?? MEADOW_GREENS[0];
}

function buildGround(): THREE.BufferGeometry {
    const R = ISLAND_RADIUS;
    const plane = new THREE.PlaneGeometry(2 * R, 2 * R, 120, 120);
    plane.rotateX(-Math.PI / 2);
    const pos = plane.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let z = pos.getZ(i);
        const r = Math.hypot(x, z);
        let y: number;
        if (r > R) {
            x *= R / r;
            z *= R / r;
            y = -2.2;
        } else {
            y = heightAt(x, z);
        }
        pos.setXYZ(i, x, y, z);
    }

    // Faceted look: every triangle gets its own vertices and one flat colour.
    const ground = plane.toNonIndexed();
    plane.dispose();
    ground.computeVertexNormals();
    const p = ground.attributes.position;
    const normal = ground.attributes.normal;
    const colors: number[] = [];
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i += 3) {
        const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
        c.set(terrainColor(y, p.getX(i), p.getZ(i), normal.getY(i)));
        for (let k = 0; k < 3; k++) colors.push(c.r, c.g, c.b);
    }
    ground.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return ground;
}

/** Builds the island diorama: ground, the sea ring, its glass edge and the soil and rock pedestal. */
export function buildIsland(scene: THREE.Scene): { water: THREE.Mesh } {
    const R = ISLAND_RADIUS;
    const terrain = new THREE.Mesh(
        buildGround(),
        new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }),
    );
    terrain.receiveShadow = true;
    scene.add(terrain);

    const water = new THREE.Mesh(
        new THREE.CircleGeometry(R - 0.02, 96).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({
            color: 0x47b1c9,
            transparent: true,
            opacity: 0.8,
            roughness: 0.12,
            metalness: 0.15,
        }),
    );
    water.receiveShadow = true;
    scene.add(water);

    const glass = new THREE.Mesh(
        new THREE.CylinderGeometry(R, R, 2.2, 96, 1, true),
        new THREE.MeshStandardMaterial({ color: 0x3d9fb8, transparent: true, opacity: 0.6, roughness: 0.2 }),
    );
    glass.position.y = -1.1;
    scene.add(glass);

    const soil = new THREE.Mesh(
        new THREE.CylinderGeometry(R, R * 0.95, 3, 64),
        new THREE.MeshStandardMaterial({ color: 0x7a5236, flatShading: true, roughness: 1 }),
    );
    soil.position.y = -3.7;
    scene.add(soil);

    const rockGeometry = new THREE.CylinderGeometry(R * 0.95, R * 0.55, 4, 18, 2);
    const rp = rockGeometry.attributes.position;
    for (let i = 0; i < rp.count; i++) {
        if (rp.getY(i) < 1.9) rp.setY(i, rp.getY(i) + (hash(rp.getX(i), rp.getZ(i)) - 0.5) * 1.4);
    }
    rockGeometry.computeVertexNormals();
    const rock = new THREE.Mesh(
        rockGeometry,
        new THREE.MeshStandardMaterial({ color: 0x6d655d, flatShading: true, roughness: 1 }),
    );
    rock.position.y = -7.2;
    scene.add(rock);

    return { water };
}
