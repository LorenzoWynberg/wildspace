import * as THREE from 'three';

/** The faceted, matte material almost everything in the valley is made of. */
export function std(
    color: THREE.ColorRepresentation,
    options: THREE.MeshStandardMaterialParameters = {},
): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.9, ...options });
}

export const M = {
    trunk: std(0x8a6242),
    leafA: std(0x4f8a3f),
    leafB: std(0x5f9a48),
    leafC: std(0x3f7a3a),
    pine: std(0x3a6e45),
    bush: std(0x5c9447),
    berry: std(0xd0453a),
    stone: std(0xa39d92),
    cap: std(0xc8553d),
    stem: std(0xf1e8d4),
    hat: std(0xe9c46a),
    band: std(0xc8553d),
    eye: std(0x1f2b1c, { flatShading: false }),
    cheek: std(0xf3a3b3, { flatShading: false }),
};

export const G = {
    trunk: new THREE.CylinderGeometry(0.14, 0.22, 1.4, 6),
    blob: new THREE.IcosahedronGeometry(1, 0),
    cone: new THREE.ConeGeometry(1, 1.5, 7),
    stone: new THREE.DodecahedronGeometry(1, 0),
    small: new THREE.SphereGeometry(1, 8, 6),
    leaf: new THREE.IcosahedronGeometry(0.09, 0),
};

/** Petal colours for wild and planted flowers: pink, yellow, white, lilac, orange. */
export const PETALS = [0xf28fb0, 0xf6d55c, 0xffffff, 0xb9a3f0, 0xf4a259] as const;
export const PETAL_NAMES = ['pink', 'yellow', 'white', 'lilac', 'orange'] as const;

export function petal(index: number): number {
    return PETALS[((index % PETALS.length) + PETALS.length) % PETALS.length] ?? PETALS[0];
}

export function shadowy<T extends THREE.Object3D>(object: T): T {
    object.castShadow = true;
    object.receiveShadow = true;
    return object;
}
