import * as THREE from 'three';

import { type Action, animate, type Critter, type Locomotion, makeCritter } from './critter';
import { type Solid, walkable } from './landscape';
import { heightAt } from './terrain';

/** At this speed and above you run rather than walk. */
const RUN_SPEED = 4;
/** Seconds a gesture shows for at the least, even if you set off straight away. */
const GESTURE_GRACE = 0.6;

export interface Player extends Critter {
    vy: number;
    /** Seconds into the current jump; 0 while standing on the ground. */
    jump: number;
    walk: number;
    squash: number;
    moving: boolean;
    /** How you are getting about, as last moved. */
    gait: Locomotion;
}

/** Where you are and what you are doing: the state other players mirror. */
export interface Motion {
    x: number;
    z: number;
    /** Facing, in radians about the vertical. */
    ry: number;
    action: Action;
}

export const SPAWN = { x: 0, z: 2 } as const;

export function createPlayer(scene: THREE.Scene): Player {
    // Extended in place, not copied: the critter swaps to its model later, on this same object.
    const me: Player = Object.assign<Critter, Omit<Player, keyof Critter>>(makeCritter(scene, 0x8fd0a0, 'You', true), {
        vy: 0,
        jump: 0,
        walk: 0,
        squash: 0,
        moving: false,
        gait: 'idle',
    });
    me.g.position.set(SPAWN.x, heightAt(SPAWN.x, SPAWN.z), SPAWN.z);
    me.g.rotation.y = Math.atan2(-6, -11);
    return me;
}

export const facing = (me: Player): THREE.Vector3 =>
    new THREE.Vector3(Math.sin(me.g.rotation.y), 0, Math.cos(me.g.rotation.y));

export function motionOf(me: Player): Motion {
    const { x, z } = me.g.position;
    return { x, z, ry: me.g.rotation.y, action: me.showing };
}

export function jump(me: Player): void {
    if (me.jump !== 0) return;
    me.vy = 5.2;
    me.jump = 0.001;
}

const dir = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Tank controls: W/S walk, A/D turn (the camera turns with you), Q/E step sideways. */
export function movePlayer(
    me: Player,
    solids: Solid[],
    held: ReadonlySet<string>,
    dt: number,
    camera: THREE.Camera,
    pivot: THREE.Vector3,
): void {
    const key = (...names: string[]): number => (names.some((n) => held.has(n)) ? 1 : 0);
    const turn = key('a', 'arrowleft') - key('d', 'arrowright');
    if (turn) {
        const da = turn * 2.6 * dt;
        me.g.rotation.y += da;
        camera.position.sub(pivot).applyAxisAngle(UP, da).add(pivot);
    }
    const f = facing(me);
    const left = new THREE.Vector3(f.z, 0, -f.x);
    const forward = key('w', 'arrowup') - key('s', 'arrowdown');
    const strafe = key('q') - key('e');
    dir.set(0, 0, 0).addScaledVector(f, forward).addScaledVector(left, strafe);
    const speed = forward < 0 ? 2.6 : 4.2;

    const p = me.g.position;
    const moving = dir.lengthSq() > 0;
    me.moving = moving;
    if (moving) {
        dir.normalize();
        const nx = p.x + dir.x * speed * dt;
        const nz = p.z + dir.z * speed * dt;
        // Slide along whatever you bump into rather than stopping dead.
        if (walkable(solids, nx, nz)) {
            p.x = nx;
            p.z = nz;
        } else if (walkable(solids, nx, p.z)) p.x = nx;
        else if (walkable(solids, p.x, nz)) p.z = nz;
        me.walk += dt;
    }

    const ground = heightAt(p.x, p.z);
    if (me.jump > 0) {
        me.jump += dt;
        me.vy -= 15 * dt;
        const y = p.y + me.vy * dt;
        if (y <= ground) {
            p.y = ground;
            me.jump = 0;
            me.squash = 0.3;
        } else p.y = y;
    } else p.y = ground;

    me.gait = me.jump > 0 ? 'jump' : moving ? (speed >= RUN_SPEED ? 'run' : 'walk') : 'idle';
    // Getting about cuts a gesture short, once it has had long enough to be seen.
    if (me.gait !== 'idle' && me.cue && me.cue.age > GESTURE_GRACE) me.cue = null;
    animate(me, me.gait, dt);

    me.squash = Math.max(0, me.squash - dt * 2);
    // The rigged model steps and bobs in its clips; the stand-in hops along instead.
    me.bob.position.y = !me.rig && moving && me.jump === 0 ? Math.abs(Math.sin(me.walk * 11)) * 0.16 : 0;
    const sq = me.squash;
    me.bob.scale.set(1 + sq * 0.5, 1 - sq * 0.6, 1 + sq * 0.5);
}
