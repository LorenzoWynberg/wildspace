import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

import modelUrl from '../../models/critter.glb?url';
import { G, M, shadowy } from './materials';
import { createTag } from './ui';

/** Getting about: what a character shows while it isn't doing anything in particular. */
export const LOCOMOTION = ['idle', 'walk', 'run', 'jump'] as const;
/** Things you do to the valley: planting, watering, petting, catching and letting bugs go. */
export const DEEDS = ['plant', 'water', 'pet', 'catch', 'release'] as const;
/** Things you do just to say something. */
export const EMOTES = ['wave', 'salute', 'kiss', 'dance', 'cheer', 'sit', 'bow', 'laugh', 'hug', 'yes', 'no'] as const;

/** What a character can be doing, as other players see it; the list is what a whisper may carry. */
export const ACTIONS = [...LOCOMOTION, ...DEEDS, ...EMOTES] as const;
export type Action = (typeof ACTIONS)[number];
export type Locomotion = (typeof LOCOMOTION)[number];
export type Emote = (typeof EMOTES)[number];
export type Gesture = Exclude<Action, Locomotion>;

/** Clips that keep going until something else happens, rather than playing once. */
const LOOPS: ReadonlySet<Action> = new Set(['idle', 'walk', 'run', 'jump', 'dance', 'sit']);
/** How long a gesture shows for while the model, and so its clip lengths, are still loading. */
const FALLBACK_SECONDS = 0.6;
const FADE_SECONDS = 0.2;
/** Playback speed per clip, where the critter's short legs want a quicker step than the clip's. */
const TIME_SCALE: Partial<Record<Action, number>> = { walk: 1.5, run: 1.25 };

export const isGesture = (action: Action): action is Gesture => !(LOCOMOTION as readonly Action[]).includes(action);

/** A round little body: the look shared by you and every other guest. */
export interface Critter {
    g: THREE.Group;
    /** Child of `g` that hops and squashes, so animation never fights movement. */
    bob: THREE.Group;
    tag: HTMLDivElement;
    color: THREE.Color;
    /** The gesture under way, and how long it has been going; getting about cuts it short. */
    cue: { action: Gesture; age: number } | null;
    /** What the critter is showing right now. */
    showing: Action;
    /** The procedural stand-in, until the rigged model has loaded and taken its place. */
    fallback: THREE.Group | null;
    rig: Rig | null;
    hatted: boolean;
}

interface Rig {
    mixer: THREE.AnimationMixer;
    clips: Map<string, THREE.AnimationAction>;
    current: THREE.AnimationAction | null;
    /** Per-critter copies of the tinted materials; everything else is shared with every other critter. */
    tinted: THREE.MeshStandardMaterial[];
}

/** Recolours a critter's body, as when the shared world hands you your colour. */
export function paint(critter: Critter, color: THREE.ColorRepresentation): void {
    critter.color.set(color);
    tint(critter);
}

const PAW_LIGHTEN = 0.4;
const white = new THREE.Color(0xffffff);

function tint(critter: Critter): void {
    for (const material of critter.rig?.tinted ?? []) {
        material.color.copy(critter.color);
        if (material.name === 'paw') material.color.lerp(white, PAW_LIGHTEN);
    }
    const body = critter.fallback?.getObjectByName('body');
    if (body instanceof THREE.Mesh) (body.material as THREE.MeshStandardMaterial).color.copy(critter.color);
}

/** Starts a gesture: a deed you did or an emote. It plays once, or until you move for the ones that loop. */
export function act(critter: Critter, action: Gesture): void {
    critter.cue = { action, age: 0 };
}

/** Plays an emote on a critter, as a chat command will. */
export function playEmote(critter: Critter, name: Emote): void {
    act(critter, name);
}

/** Seconds a clip lasts once the model is in, or a short stand-in until then. */
function clipSeconds(critter: Critter, action: Action): number {
    return critter.rig?.clips.get(action)?.getClip().duration ?? FALLBACK_SECONDS;
}

/**
 * Advances a critter's animation by dt: the gesture it is making if one is under way, otherwise how it
 * is getting about. Returns what it is showing.
 */
export function animate(critter: Critter, locomotion: Locomotion, dt: number): Action {
    const cue = critter.cue;
    // A gesture made again while the last one still shows starts over rather than carrying on.
    const fresh = cue?.age === 0;
    if (cue) {
        cue.age += dt;
        if (!LOOPS.has(cue.action) && cue.age >= clipSeconds(critter, cue.action)) critter.cue = null;
    }
    const next = critter.cue?.action ?? locomotion;
    if (next !== critter.showing || fresh) {
        critter.showing = next;
        crossfade(critter, next);
    }
    critter.rig?.mixer.update(dt);
    return next;
}

function crossfade(critter: Critter, action: Action): void {
    const rig = critter.rig;
    const next = rig?.clips.get(action);
    if (!rig || !next) return;
    next.reset();
    next.timeScale = TIME_SCALE[action] ?? 1;
    next.fadeIn(FADE_SECONDS).play();
    if (rig.current && rig.current !== next) rig.current.fadeOut(FADE_SECONDS);
    rig.current = next;
}

// ---------- the procedural stand-in

const bodyGeometry = new THREE.SphereGeometry(0.42, 24, 18);
const eyeGeometry = new THREE.SphereGeometry(0.055, 10, 8);
const cheekGeometry = new THREE.SphereGeometry(0.06, 10, 8);

function makeFallback(color: THREE.Color, hatted: boolean): THREE.Group {
    const group = new THREE.Group();
    const body = shadowy(new THREE.Mesh(bodyGeometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55 })));
    body.name = 'body';
    body.position.y = 0.4;
    body.scale.y = 0.92;
    group.add(body);
    for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(eyeGeometry, M.eye);
        eye.position.set(sx * 0.14, 0.48, 0.37);
        group.add(eye);
        const cheek = new THREE.Mesh(cheekGeometry, M.cheek);
        cheek.scale.set(1, 0.6, 0.5);
        cheek.position.set(sx * 0.25, 0.38, 0.32);
        group.add(cheek);
    }
    if (hatted) {
        // The straw hat: how you find yourself in a crowd.
        const brim = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 20), M.hat));
        brim.position.y = 0.74;
        group.add(brim);
        const crown = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.22, 16), M.hat));
        crown.position.y = 0.86;
        group.add(crown);
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.06, 16), M.band);
        band.position.y = 0.79;
        group.add(band);
    } else {
        const sprout = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.22, 5), M.leafB);
        sprout.position.y = 0.88;
        group.add(sprout);
        const leaf = new THREE.Mesh(G.small, M.leafB);
        leaf.scale.set(0.15, 0.04, 0.08);
        leaf.position.set(0.1, 0.99, 0);
        leaf.rotation.z = 0.5;
        group.add(leaf);
    }
    return group;
}

// ---------- the rigged model

/** Critters still showing the stand-in, waiting for the model. */
const waiting = new Set<Critter>();
let model: GLTF | null = null;
let loading: Promise<void> | null = null;

/** Loads the rigged model once, in the background; every critter swaps to it as soon as it arrives. */
function loadModel(): void {
    loading ??= Promise.all([
        import('three/examples/jsm/loaders/GLTFLoader.js'),
        import('three/examples/jsm/utils/SkeletonUtils.js'),
    ])
        .then(async ([{ GLTFLoader }, { clone }]) => {
            model = await new GLTFLoader().loadAsync(modelUrl);
            cloneModel = clone;
            for (const critter of waiting) upgrade(critter);
            waiting.clear();
        })
        // Without the model the stand-in simply stays: the valley is still playable.
        .catch((error: unknown) => console.warn('The critter model did not load', error));
}

let cloneModel: ((source: THREE.Object3D) => THREE.Object3D) | null = null;

function upgrade(critter: Critter): void {
    if (!model || !cloneModel) return;
    const root = cloneModel(model.scene);
    root.getObjectByName(critter.hatted ? 'Sprout' : 'Hat')?.removeFromParent();
    const tinted = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    root.traverse((object) => {
        if (!(object instanceof THREE.SkinnedMesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        // Bounds are the bind pose's, and a raised arm or a hop can leave them: never cull a critter mid-wave.
        object.frustumCulled = false;
        const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material];
        const swapped = materials.map((material) => {
            if (material.name !== 'body' && material.name !== 'paw') return material;
            let copy = tinted.get(material);
            if (!copy) {
                copy = (material as THREE.MeshStandardMaterial).clone();
                tinted.set(material, copy);
            }
            return copy;
        });
        object.material = Array.isArray(object.material) ? swapped : swapped[0];
    });
    const mixer = new THREE.AnimationMixer(root);
    const clips = new Map<string, THREE.AnimationAction>();
    for (const clip of model.animations) {
        const action = mixer.clipAction(clip);
        if (!LOOPS.has(clip.name as Action)) {
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = true;
        }
        clips.set(clip.name, action);
    }
    if (critter.fallback) {
        critter.bob.remove(critter.fallback);
        disposeFallback(critter.fallback);
        critter.fallback = null;
    }
    critter.bob.add(root);
    critter.rig = { mixer, clips, current: null, tinted: [...tinted.values()] };
    tint(critter);
    crossfade(critter, critter.showing);
}

function disposeFallback(group: THREE.Group): void {
    const body = group.getObjectByName('body');
    if (body instanceof THREE.Mesh) (body.material as THREE.Material).dispose();
}

export function makeCritter(
    scene: THREE.Scene,
    color: THREE.ColorRepresentation,
    name: string,
    isPlayer: boolean,
): Critter {
    const g = new THREE.Group();
    const bob = new THREE.Group();
    g.add(bob);
    const tone = new THREE.Color(color);
    const fallback = makeFallback(tone, isPlayer);
    bob.add(fallback);
    scene.add(g);
    const critter: Critter = {
        g,
        bob,
        tag: createTag(name, isPlayer),
        color: tone,
        cue: null,
        showing: 'idle',
        fallback,
        rig: null,
        hatted: isPlayer,
    };
    if (model) upgrade(critter);
    else {
        waiting.add(critter);
        loadModel();
    }
    return critter;
}

/** Lets a critter go: its own materials are freed and it no longer waits for the model. */
export function disposeCritter(critter: Critter): void {
    waiting.delete(critter);
    if (critter.fallback) disposeFallback(critter.fallback);
    for (const material of critter.rig?.tinted ?? []) material.dispose();
    critter.rig?.mixer.stopAllAction();
    critter.tag.remove();
}
