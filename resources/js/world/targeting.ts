import * as THREE from 'three';

import { pet } from './animals';
import { floatHeart } from './effects';
import { facing } from './player';
import { describePlant, growth } from './plants';
import { heightAt } from './terrain';
import type { Overlay } from './ui';
import { flatDistance, type Targetable, type World } from './world';

/** How close you need to be to pet an animal or wave at a guest. */
const REACH = { animal: 2.2, guest: 5 } as const;
const RING_COLOUR = { animal: 0xf2d14c, guest: 0x5ad16a, plant: 0xf28fb0 } as const;
/** How far Tab looks for something to select. */
const TAB_RANGE = 25;
const KIND_LABEL = { animal: 'Friendly', guest: 'Player', plant: 'Plant' } as const;

export interface Targeting {
    readonly current: Targetable | null;
    set(target: Targetable): void;
    clear(): void;
    /** Tab: the next nearby animal, guest or plant, favouring whatever is in front of you. */
    cycle(): void;
    /** Right-click: pet the animal, wave at the guest or look closely at the plant. */
    engage(): void;
    /** The entity under a screen point, if any. */
    pick(clientX: number, clientY: number, camera: THREE.Camera, canvas: HTMLCanvasElement): Targetable | null;
    update(now: number): void;
}

/** WoW-style targeting, without the fighting: select with a click or Tab, interact with a right-click. */
export function createTargeting(world: World, ui: Overlay): Targeting {
    let current: Targetable | null = null;
    /** What Tab has already visited this round, so repeated presses walk the whole neighbourhood. */
    const visited = new Set<Targetable>();
    const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.62, 0.74, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: RING_COLOUR.animal, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    ring.visible = false;
    world.scene.add(ring);
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const candidates = (): Targetable[] => [...world.animals, ...world.guests.values(), ...world.plants];
    const exists = (t: Targetable): boolean =>
        t.type === 'animal'
            ? world.animals.includes(t)
            : t.type === 'guest'
              ? world.guests.get(t.id) === t
              : world.plants.includes(t);

    function ringScale(t: Targetable): number {
        if (t.type === 'animal') return Math.max(0.55, t.sp.len * 1.5);
        if (t.type === 'plant') return t.kind === 'tree' ? 0.9 : 0.5;
        return 0.8;
    }

    function select(t: Targetable): void {
        current = t;
        ui.target.hidden = false;
        ui.targetName.textContent = t.type === 'plant' ? describePlant(t, Date.now()).name : t.name;
        ui.targetKind.textContent = KIND_LABEL[t.type];
        ui.targetBar.hidden = t.type !== 'plant';
        ring.material.color.set(RING_COLOUR[t.type]);
        ring.scale.setScalar(ringScale(t));
        ring.visible = true;
    }

    function set(t: Targetable): void {
        visited.clear();
        select(t);
    }

    function clear(): void {
        visited.clear();
        current = null;
        ring.visible = false;
        ui.target.hidden = true;
    }

    function bestNearby(skip: ReadonlySet<Targetable>): Targetable | null {
        const f = facing(world.me);
        const mp = world.me.g.position;
        let best: Targetable | null = null;
        let bestScore = Infinity;
        for (const t of candidates()) {
            if (skip.has(t)) continue;
            const d = flatDistance(t.g.position, mp);
            if (d > TAB_RANGE) continue;
            const toward = t.g.position.clone().sub(mp).setY(0).normalize();
            const score = d - toward.dot(f) * 5;
            if (score < bestScore) {
                bestScore = score;
                best = t;
            }
        }
        return best;
    }

    function cycle(): void {
        if (current) visited.add(current);
        let next = bestNearby(visited);
        if (!next) {
            // Everyone nearby has had a turn: start the round again from the closest.
            visited.clear();
            next = bestNearby(current ? new Set([current]) : visited);
        }
        if (!next) {
            world.toast('Nobody nearby');
            return;
        }
        select(next);
    }

    function engage(): void {
        const t = current;
        if (!t) return;
        if (t.type === 'plant') {
            world.toast(describePlant(t, Date.now()).note);
            return;
        }
        const d = flatDistance(t.g.position, world.me.g.position);
        if (d >= REACH[t.type]) {
            world.toast('Too far away');
            return;
        }
        if (t.type === 'guest') {
            t.greet = 0.6;
            t.wait = Math.max(t.wait, 1.5);
            world.toast(`${t.name} waves back`);
        } else {
            floatHeart(world, t.g.position);
            world.toast(pet(t));
        }
    }

    function pick(
        clientX: number,
        clientY: number,
        camera: THREE.Camera,
        canvas: HTMLCanvasElement,
    ): Targetable | null {
        const r = canvas.getBoundingClientRect();
        pointer.set(((clientX - r.left) / r.width) * 2 - 1, (-(clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(pointer, camera);
        const hit = ray.intersectObjects(
            candidates().map((t) => t.g),
            true,
        )[0] as THREE.Intersection | undefined;
        for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) {
            const entity = world.entities.get(o);
            if (entity) return entity;
        }
        return null;
    }

    function update(now: number): void {
        if (current && !exists(current)) clear();
        const t = current;
        if (!t) return;
        const p = t.g.position;
        ring.position.set(p.x, heightAt(p.x, p.z) + 0.05, p.z);
        ring.material.opacity = 0.65 + Math.sin(world.elapsed * 5) * 0.25;
        let note = '';
        if (t.type === 'plant') {
            ui.targetFill.style.width = `${Math.round(growth(t, now) * 100)}%`;
            note = describePlant(t, now).note;
        } else if (flatDistance(p, world.me.g.position) >= REACH[t.type]) {
            note = t.type === 'guest' ? 'Walk closer to wave' : 'Walk closer to pet';
        }
        if (ui.targetNote.textContent !== note) ui.targetNote.textContent = note;
    }

    return {
        get current() {
            return current;
        },
        set,
        clear,
        cycle,
        engage,
        pick,
        update,
    };
}
