import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** A loaded glTF and the skeleton-aware clone every instance of it is made with. */
export interface Model {
    gltf: GLTF;
    clone: (source: THREE.Object3D) => THREE.Object3D;
}

/** One posed, animated instance of a model. */
export interface Rig {
    root: THREE.Object3D;
    mixer: THREE.AnimationMixer;
    clips: Map<string, THREE.AnimationAction>;
    current: THREE.AnimationAction | null;
}

const FADE_SECONDS = 0.2;
const loaded = new Map<string, Promise<Model>>();
const importLoaders = () =>
    Promise.all([
        import('three/examples/jsm/loaders/GLTFLoader.js'),
        import('three/examples/jsm/utils/SkeletonUtils.js'),
    ]);
let loaders: ReturnType<typeof importLoaders> | null = null;

/**
 * Loads a model once, in the background. The loader is its own chunk, fetched with the first model asked for,
 * so the valley paints before any of it arrives.
 */
export function loadModel(url: string): Promise<Model> {
    let model = loaded.get(url);
    if (!model) {
        loaders ??= importLoaders();
        model = loaders.then(async ([{ GLTFLoader }, { clone }]) => ({
            gltf: await new GLTFLoader().loadAsync(url),
            clone,
        }));
        loaded.set(url, model);
    }
    return model;
}

/** A fresh instance of a model, its clips ready to play; the ones `loops` names repeat, the rest play once. */
export function instantiate(model: Model, loops: (clip: string) => boolean): Rig {
    const root = model.clone(model.gltf.scene);
    root.traverse((object) => {
        if (!(object instanceof THREE.SkinnedMesh)) return;
        // It casts on the ground but takes none on itself: at the sun's shadow resolution a raised head or the
        // critter's brim would only band the body with jagged stripes.
        object.castShadow = true;
        object.receiveShadow = false;
        // Bounds are the bind pose's, and a raised arm or a hop can leave them: never cull a model mid-move.
        object.frustumCulled = false;
    });
    const mixer = new THREE.AnimationMixer(root);
    const clips = new Map<string, THREE.AnimationAction>();
    for (const clip of model.gltf.animations) {
        const action = mixer.clipAction(clip);
        if (!loops(clip.name)) {
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = true;
        }
        clips.set(clip.name, action);
    }
    return { root, mixer, clips, current: null };
}

/** Starts a clip from its first frame, fading over from whatever was playing. */
export function crossfade(rig: Rig, name: string, timeScale = 1): void {
    const next = rig.clips.get(name);
    if (!next) return;
    const previous = rig.current;
    next.reset();
    next.timeScale = timeScale;
    // Fading in from nothing, or into the clip already showing, would sag toward the bind pose meanwhile.
    if (previous && previous !== next) {
        next.fadeIn(FADE_SECONDS).play();
        previous.fadeOut(FADE_SECONDS);
    } else next.setEffectiveWeight(1).play();
    rig.current = next;
}

/** Frees what an instance owns alone: its skeletons and its mixer's bindings. */
export function disposeRig(rig: Rig): void {
    rig.root.traverse((object) => {
        if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose();
    });
    rig.mixer.stopAllAction();
    rig.mixer.uncacheRoot(rig.root);
}
