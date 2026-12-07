import type * as THREE from 'three';

import type { Animal } from './animals';
import type { Bug, BugKind } from './bugs';
import type { Emote } from './critter';
import type { Guest } from './guests';
import type { Landscape } from './landscape';
import type { Player } from './player';
import type { Plant } from './plants';
import type { Random } from './terrain';

/** Anything the player can click or Tab to. Bugs are clicked only: Tab would never get past them. */
export type Targetable = Animal | Guest | Plant | Bug;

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
    /** Seeds you have planted this visit. */
    planted: number;
    /** Bugs you have caught and not yet let go, the last caught last. */
    jar: BugKind[];
    /** Shared bugs you caught: catching is yours alone, so the shared world must not bring them back. */
    caught: Set<string>;
    /** Seconds since the world started; drives every idle animation. */
    elapsed: number;
    /** This browser's clock minus the shared world's, so animals wander in step on every screen. 0 while solo. */
    clockOffset: number;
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
    released(bug: Bug): void;
    /** Something you said in chat. */
    said(text: string): void;
    /** An emote you made, at whatever you had selected. */
    emoted(emote: Emote, target: Targetable | null): void;
    /** An animal you petted. */
    petted(animal: Animal): void;
}

/** An id for something made here that the shared world has not numbered yet. */
export const localId = (): string => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
/** Whether an id is one the shared world gave out, rather than a `localId` still waiting for one. */
export const isShared = (id: string | null): id is string => id !== null && /^\d+$/.test(id);

export const flatDistance = (a: THREE.Vector3, b: THREE.Vector3): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Turns a character a fraction `k` of the way toward a heading, the short way round. */
export function turnTo(g: THREE.Object3D, angle: number, k: number): void {
    let da = angle - g.rotation.y;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    g.rotation.y += da * k;
}
