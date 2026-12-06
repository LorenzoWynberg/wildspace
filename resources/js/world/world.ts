import type * as THREE from 'three';

import type { Animal } from './animals';
import type { Bug } from './bugs';
import type { Guest } from './guests';
import type { Landscape } from './landscape';
import type { Player } from './player';
import type { Plant } from './plants';
import type { Random } from './terrain';

/** Anything the player can click or Tab to. */
export type Targetable = Animal | Guest | Plant;

/** The fixed valley everything else is placed into. */
export interface Stage {
    scene: THREE.Scene;
    rand: Random;
    land: Landscape;
    /** Maps a clicked mesh's root group back to the entity it belongs to. */
    entities: WeakMap<THREE.Object3D, Targetable>;
}

/**
 * Everything alive in the valley, as plain state. Functions take the world they act on
 * rather than closing over it, so a network layer can drive the same entities from outside.
 */
export interface World extends Stage {
    me: Player;
    dog: Animal;
    guests: Map<string, Guest>;
    animals: Animal[];
    plants: Plant[];
    bugs: Bug[];
    leaves: { m: THREE.Mesh; vy: number; spin: number; life: number }[];
    floaters: { s: THREE.Sprite; life: number }[];
    drops: { m: THREE.Mesh; vy: number; delay: number }[];
    /** Seeds you have planted and bugs you have released this visit. */
    planted: number;
    released: number;
    /** Seconds since the world started; drives every idle animation. */
    elapsed: number;
    /** How dark it is, from 0 at day to 1 at night. */
    night: number;
    toast(message: string): void;
    /** Tells the shared world what you did. Null while you play solo. */
    share: Sharing | null;
}

/** What the valley reports outward. The world stays free of network code; whoever shares it fills this in. */
export interface Sharing {
    /** A plant planted here. `quiet` ones (seeds a shaken tree dropped) fail without telling you. */
    planted(plant: Plant, quiet: boolean): void;
    watered(plant: Plant): void;
}

export const flatDistance = (a: THREE.Vector3, b: THREE.Vector3): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Turns a character a fraction `k` of the way toward a heading, the short way round. */
export function turnTo(g: THREE.Object3D, angle: number, k: number): void {
    let da = angle - g.rotation.y;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    g.rotation.y += da * k;
}
