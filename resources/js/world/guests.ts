import * as THREE from 'three';

import { type Critter, makeCritter } from './critter';
import { heightAt, pondDist } from './terrain';
import { placeTag } from './ui';
import { type Stage, turnTo, type World } from './world';

export interface GuestState {
    id: string;
    name: string;
    color: number;
    x: number;
    z: number;
    /** Wanders the valley on its own. A guest driven from outside walks to each new position instead. */
    wanders?: boolean;
}

export interface Guest extends Critter {
    type: 'guest';
    id: string;
    name: string;
    wanders: boolean;
    target: THREE.Vector3 | null;
    wait: number;
    speed: number;
    /** Counts down while the guest hops to say hello. */
    greet: number;
    greeted: boolean;
}

/** Until the world is shared, these neighbours keep you company. */
export const NEIGHBOURS: GuestState[] = (
    [
        ['Moss', 0xf0a35e],
        ['Pip', 0x7ec4e0],
        ['Juniper', 0xc99ae0],
        ['Wren', 0xf3d36b],
        ['Fern', 0xf08fa8],
    ] as const
).map(([name, color], i) => {
    const a = i * 1.25;
    return {
        id: `neighbour-${i}`,
        name,
        color,
        x: Math.cos(a) * 7 - 2,
        z: Math.sin(a) * 7 + 1,
        wanders: true,
    };
});

/** Adds a guest, or moves an existing one toward its new position. */
export function upsertGuest(world: Stage & Pick<World, 'guests'>, state: GuestState): Guest {
    const existing = world.guests.get(state.id);
    if (existing) {
        existing.name = state.name;
        existing.tag.textContent = state.name;
        if (!existing.wanders) {
            existing.target = new THREE.Vector3(state.x, 0, state.z);
            existing.wait = 0;
        }
        return existing;
    }
    const critter = makeCritter(world.scene, state.color, state.name, false);
    critter.g.position.set(state.x, heightAt(state.x, state.z), state.z);
    const guest: Guest = {
        ...critter,
        type: 'guest',
        id: state.id,
        name: state.name,
        wanders: state.wanders ?? false,
        target: null,
        wait: world.rand() * 3,
        speed: 1.4 + world.rand() * 0.6,
        greet: 0,
        greeted: false,
    };
    world.entities.set(guest.g, guest);
    world.guests.set(guest.id, guest);
    return guest;
}

export function removeGuest(world: Pick<World, 'scene' | 'guests'>, id: string): void {
    const guest = world.guests.get(id);
    if (!guest) return;
    world.scene.remove(guest.g);
    guest.tag.remove();
    world.guests.delete(id);
}

function pickWanderTarget(world: World, guest: Guest): THREE.Vector3 {
    for (let k = 0; k < 40; k++) {
        const x = guest.g.position.x + (world.rand() - 0.5) * 16;
        const z = guest.g.position.z + (world.rand() - 0.5) * 16;
        if (Math.hypot(x, z) < 17 && heightAt(x, z) > 0.45 && pondDist(x, z) > 3.4) return new THREE.Vector3(x, 0, z);
    }
    return new THREE.Vector3(0, 0, -6);
}

const step = new THREE.Vector3();

export function updateGuests(world: World, dt: number, camera: THREE.Camera, rect: DOMRect): void {
    const mp = world.me.g.position;
    const t = world.elapsed;
    for (const o of world.guests.values()) {
        const p = o.g.position;
        const dMe = p.distanceTo(mp);
        if (dMe < 2.6) {
            // Wandering guests stop and turn to face you when you walk up, and say hi each time you approach.
            // A guest driven from outside keeps walking to where it was told to be.
            if (o.wanders) {
                o.wait = Math.max(o.wait, 1);
                o.target = null;
            }
            turnTo(o.g, Math.atan2(mp.x - p.x, mp.z - p.z), Math.min(1, dt * 6));
            if (!o.greeted) {
                o.greeted = true;
                o.greet = 0.6;
                world.toast(`${o.name} says hi`);
            }
        } else if (dMe > 5) o.greeted = false;
        o.greet = Math.max(0, o.greet - dt);

        if (!o.target && o.wait <= 0 && o.wanders) o.target = pickWanderTarget(world, o);
        if (o.wait > 0 || !o.target) {
            o.wait -= dt;
            o.bob.position.y =
                o.greet > 0 ? Math.abs(Math.sin(o.greet * 15)) * 0.35 : Math.sin(t * 2 + o.speed * 9) * 0.015 + 0.015;
        } else {
            const d = step.copy(o.target).sub(p).setY(0);
            const len = d.length();
            if (len < 0.2) {
                o.target = null;
                if (o.wanders) o.wait = 1.5 + world.rand() * 5;
            } else {
                d.normalize();
                const nx = p.x + d.x * o.speed * dt;
                const nz = p.z + d.z * o.speed * dt;
                if (heightAt(nx, nz) < 0.35) {
                    o.target = null;
                    o.wait = 0.5;
                } else {
                    p.x = nx;
                    p.z = nz;
                    turnTo(o.g, Math.atan2(d.x, d.z), Math.min(1, dt * 8));
                    o.bob.position.y = Math.abs(Math.sin(t * 9 + o.speed * 5)) * 0.16;
                }
            }
        }
        p.y = heightAt(p.x, p.z);
        placeTag(o.tag, p, 1.45, camera, rect);
        o.tag.style.opacity = String(1 - world.night * 0.35);
    }
}
