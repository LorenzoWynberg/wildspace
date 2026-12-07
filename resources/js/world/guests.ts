import * as THREE from 'three';

import {
    act,
    type Action,
    animate,
    type Critter,
    disposeCritter,
    type Emote,
    hop,
    isGesture,
    lean,
    leanFor,
    type Locomotion,
    makeCritter,
    playEmote,
} from './critter';
import { SPAWN } from './player';
import { heightAt, pondDist } from './terrain';
import { placeTag } from './ui';
import { type Stage, turnTo, type World } from './world';

export interface GuestState {
    id: string;
    name: string;
    color: number;
    /** Where the guest is. A guest whose position isn't known yet arrives near the spawn point. */
    x?: number;
    z?: number;
    /** Facing, in radians about the vertical. */
    ry?: number;
    action?: Action;
    /** Wanders the valley on its own. A guest driven from outside moves to each new position instead. */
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
    /** Where a guest driven from outside is facing, and what it last said it was doing. */
    heading: number | null;
    action: Action;
    squash: number;
}

/**
 * How long a guest driven from outside takes to cover each step it is sent: a little longer than
 * the gap between updates, so it is still moving when the next one arrives and never stutters.
 */
const STEP_SECONDS = 0.14;
/** Past this, a guest driven from outside jumps to its position rather than racing across the valley. */
const TELEPORT_DISTANCE = 8;

/** In solo play (offline, or until the shared world answers) these neighbours keep you company. */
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
        if (existing.name !== state.name) {
            existing.name = state.name;
            existing.tag.textContent = state.name;
        }
        if (!existing.wanders) steerGuest(existing, state);
        return existing;
    }
    const critter = makeCritter(world.scene, state.color, state.name, false);
    critter.tag.classList.add('guest');
    critter.tag.style.setProperty('--dot', `#${state.color.toString(16).padStart(6, '0')}`);
    const x = state.x ?? SPAWN.x + (world.rand() - 0.5) * 3;
    const z = state.z ?? SPAWN.z + (world.rand() - 0.5) * 3;
    critter.g.position.set(x, heightAt(x, z), z);
    if (state.ry !== undefined) critter.g.rotation.y = state.ry;
    // Extended in place, not copied: the critter swaps to its model later, on this same object.
    const guest: Guest = Object.assign<Critter, Omit<Guest, keyof Critter>>(critter, {
        type: 'guest',
        id: state.id,
        name: state.name,
        wanders: state.wanders ?? false,
        target: null,
        wait: world.rand() * 3,
        speed: 1.4 + world.rand() * 0.6,
        greet: 0,
        greeted: false,
        heading: state.ry ?? null,
        action: state.action ?? 'idle',
        squash: 0,
    });
    world.entities.set(guest.g, guest);
    world.guests.set(guest.id, guest);
    return guest;
}

export function removeGuest(world: Pick<World, 'scene' | 'guests'>, id: string): void {
    const guest = world.guests.get(id);
    if (!guest) return;
    world.scene.remove(guest.g);
    disposeCritter(guest);
    world.guests.delete(id);
}

/** Points a guest driven from outside at its new position, and plays any gesture it just made. */
export function steerGuest(guest: Guest, state: Pick<GuestState, 'x' | 'z' | 'ry' | 'action'>): void {
    if (state.x !== undefined && state.z !== undefined) {
        const p = guest.g.position;
        const d = Math.hypot(state.x - p.x, state.z - p.z);
        guest.target = new THREE.Vector3(state.x, 0, state.z);
        guest.speed = Math.max(1.5, d / STEP_SECONDS);
    }
    if (state.ry !== undefined) guest.heading = state.ry;
    if (!state.action || state.action === guest.action) return;
    guest.action = state.action;
    if (isGesture(state.action)) act(guest, state.action);
    else guest.cue = null;
    // The stand-in has no clips, so it hops to show a greeting; a squash shows on either body.
    if (state.action === 'wave' || state.action === 'pet') guest.greet = 0.6;
    else if (state.action === 'plant' || state.action === 'water') guest.squash = 0.25;
}

/**
 * Plays an emote another player made, over again even if it is the one already showing: unlike their
 * movement, every emote they send is news.
 */
export function emoteGuest(guest: Guest, emote: Emote): void {
    // Set ahead of their movement whisper, which carries the same action, so that one does not start it again.
    guest.action = emote;
    playEmote(guest, emote);
    if (emote === 'wave') guest.greet = 0.6;
}

/** A guest driven from outside: glide to where it was last seen, facing the way it faces. */
function followRemote(o: Guest, dt: number, t: number): void {
    const p = o.g.position;
    let moving = false;
    let vx = 0;
    let vz = 0;
    if (o.target) {
        const dx = o.target.x - p.x;
        const dz = o.target.z - p.z;
        const d = Math.hypot(dx, dz);
        const stepLength = o.speed * dt;
        if (d > TELEPORT_DISTANCE || d <= stepLength) {
            p.x = o.target.x;
            p.z = o.target.z;
            o.target = null;
        } else {
            vx = dx / d;
            vz = dz / d;
            p.x += vx * stepLength;
            p.z += vz * stepLength;
            moving = true;
        }
    }
    if (o.heading !== null) turnTo(o.g, o.heading, Math.min(1, dt * 12));
    // Walking, running and jumping show as said; otherwise it walks while still gliding to where it was seen.
    const gait: Locomotion = isGesture(o.action) || o.action === 'idle' ? (moving ? 'walk' : 'idle') : o.action;
    animate(o, gait, dt);
    // Their lean is read off which way they glide against which way they face, so the whisper needn't carry it;
    // held to a diagonal, since mid-turn the two disagree and nobody moves sideways any more.
    const ry = o.g.rotation.y;
    const ahead = vx * Math.sin(ry) + vz * Math.cos(ry);
    const side = vx * Math.cos(ry) - vz * Math.sin(ry);
    lean(o, THREE.MathUtils.clamp(leanFor(ahead, side), -Math.PI / 4, Math.PI / 4), dt);
    o.greet = Math.max(0, o.greet - dt);
    o.squash = Math.max(0, o.squash - dt * 2);
    if (o.greet > 0) hop(o, Math.abs(Math.sin(o.greet * 15)) * 0.35);
    else hop(o, moving || o.action === 'walk' ? Math.abs(Math.sin(t * 11)) * 0.16 : 0);
    const sq = o.squash;
    o.bob.scale.set(1 + sq * 0.5, 1 - sq * 0.6, 1 + sq * 0.5);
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
    for (const o of world.guests.values()) {
        if (o.wanders) wander(world, o, dt);
        else followRemote(o, dt, world.elapsed);
        const p = o.g.position;
        p.y = heightAt(p.x, p.z);
        placeTag(o.tag, p, 1.45, camera, rect);
        o.tag.style.opacity = String(1 - world.night * 0.35);
    }
}

/** A neighbour of the solo valley: stroll about, and stop to say hi when you walk up. */
function wander(world: World, o: Guest, dt: number): void {
    const mp = world.me.g.position;
    const t = world.elapsed;
    const p = o.g.position;
    const dMe = p.distanceTo(mp);
    if (dMe < 2.6) {
        o.wait = Math.max(o.wait, 1);
        o.target = null;
        turnTo(o.g, Math.atan2(mp.x - p.x, mp.z - p.z), Math.min(1, dt * 6));
        if (!o.greeted) {
            o.greeted = true;
            o.greet = 0.6;
            act(o, 'wave');
            world.toast(`${o.name} says hi`);
        }
    } else if (dMe > 5) o.greeted = false;
    o.greet = Math.max(0, o.greet - dt);

    if (!o.target && o.wait <= 0) o.target = pickWanderTarget(world, o);
    if (o.wait > 0 || !o.target) {
        o.wait -= dt;
        animate(o, 'idle', dt);
        hop(o, o.greet > 0 ? Math.abs(Math.sin(o.greet * 15)) * 0.35 : Math.sin(t * 2 + o.speed * 9) * 0.015 + 0.015);
        return;
    }
    const d = step.copy(o.target).sub(p).setY(0);
    const len = d.length();
    if (len < 0.2) {
        o.target = null;
        o.wait = 1.5 + world.rand() * 5;
        animate(o, 'idle', dt);
        return;
    }
    d.normalize();
    const nx = p.x + d.x * o.speed * dt;
    const nz = p.z + d.z * o.speed * dt;
    if (heightAt(nx, nz) < 0.35) {
        o.target = null;
        o.wait = 0.5;
        animate(o, 'idle', dt);
        return;
    }
    p.x = nx;
    p.z = nz;
    turnTo(o.g, Math.atan2(d.x, d.z), Math.min(1, dt * 8));
    // Setting off cuts a gesture short.
    o.cue = null;
    animate(o, 'walk', dt);
    hop(o, Math.abs(Math.sin(t * 9 + o.speed * 5)) * 0.16);
}
