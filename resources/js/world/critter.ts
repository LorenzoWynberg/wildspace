import * as THREE from 'three';

import { G, M, shadowy } from './materials';
import { createTag } from './ui';

/** What a character can be doing, as other players see it; the list is what a whisper may carry. */
export const ACTIONS = ['idle', 'walk', 'pet', 'plant', 'wave'] as const;
export type Action = (typeof ACTIONS)[number];
export type Gesture = Exclude<Action, 'idle' | 'walk'>;

/** A round little body: the look shared by you and every other guest. */
export interface Critter {
    g: THREE.Group;
    /** Child of `g` that hops and squashes, so animation never fights movement. */
    bob: THREE.Group;
    body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    tag: HTMLDivElement;
}

/** Recolours a critter's body, as when the shared world hands you your colour. */
export function paint(critter: Critter, color: THREE.ColorRepresentation): void {
    critter.body.material.color.set(color);
}

const bodyGeometry = new THREE.SphereGeometry(0.42, 24, 18);
const eyeGeometry = new THREE.SphereGeometry(0.055, 10, 8);
const cheekGeometry = new THREE.SphereGeometry(0.06, 10, 8);

export function makeCritter(
    scene: THREE.Scene,
    color: THREE.ColorRepresentation,
    name: string,
    isPlayer: boolean,
): Critter {
    const g = new THREE.Group();
    const bob = new THREE.Group();
    g.add(bob);
    const body = shadowy(new THREE.Mesh(bodyGeometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55 })));
    body.position.y = 0.4;
    body.scale.y = 0.92;
    bob.add(body);
    for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(eyeGeometry, M.eye);
        eye.position.set(sx * 0.14, 0.48, 0.37);
        bob.add(eye);
        const cheek = new THREE.Mesh(cheekGeometry, M.cheek);
        cheek.scale.set(1, 0.6, 0.5);
        cheek.position.set(sx * 0.25, 0.38, 0.32);
        bob.add(cheek);
    }
    if (isPlayer) {
        // The straw hat: how you find yourself in a crowd.
        const brim = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 20), M.hat));
        brim.position.y = 0.74;
        bob.add(brim);
        const crown = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.22, 16), M.hat));
        crown.position.y = 0.86;
        bob.add(crown);
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.06, 16), M.band);
        band.position.y = 0.79;
        bob.add(band);
    } else {
        const sprout = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.22, 5), M.leafB);
        sprout.position.y = 0.88;
        bob.add(sprout);
        const leaf = new THREE.Mesh(G.small, M.leafB);
        leaf.scale.set(0.15, 0.04, 0.08);
        leaf.position.set(0.1, 0.99, 0);
        leaf.rotation.z = 0.5;
        bob.add(leaf);
    }
    scene.add(g);
    return { g, bob, body, tag: createTag(name, isPlayer) };
}
