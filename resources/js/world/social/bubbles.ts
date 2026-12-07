import type * as THREE from 'three';

import type { Critter } from '../critter';
import { placeTag } from '../ui';

/** How long a speech bubble stays up, and how long of that it spends fading out. */
const BUBBLE_SECONDS = 6;
const FADE_SECONDS = 0.4;
/** Anchored just over the head; the stylesheet lifts it clear of the name tag. */
const HEIGHT = 1.5;

export interface Bubbles {
    /** Puts what a critter said over its head, in place of anything it said before. */
    show(critter: Critter, text: string): void;
    update(dt: number, camera: THREE.Camera, rect: DOMRect): void;
}

/** Speech bubbles, one per speaker, each following its critter around the screen like a name tag. */
export function createBubbles(): Bubbles {
    const shown = new Map<Critter, { element: HTMLDivElement; life: number }>();

    function drop(critter: Critter): void {
        shown.get(critter)?.element.remove();
        shown.delete(critter);
    }

    return {
        show(critter, text) {
            let bubble = shown.get(critter);
            if (!bubble) {
                const element = document.createElement('div');
                element.className = 'bubble';
                element.setAttribute('aria-hidden', 'true');
                document.body.append(element);
                bubble = { element, life: 0 };
                shown.set(critter, bubble);
            }
            bubble.element.textContent = text;
            bubble.element.classList.remove('fading');
            bubble.life = BUBBLE_SECONDS;
        },
        update(dt, camera, rect) {
            for (const [critter, bubble] of shown) {
                bubble.life -= dt;
                // A critter taken out of the scene has left the valley, and its words go with it.
                if (bubble.life <= 0 || critter.g.parent === null) {
                    drop(critter);
                    continue;
                }
                if (bubble.life < FADE_SECONDS) bubble.element.classList.add('fading');
                placeTag(bubble.element, critter.g.position, HEIGHT, camera, rect);
            }
        },
    };
}
