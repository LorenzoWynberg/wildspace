import * as THREE from 'three';

import { type Critter, type Emote, playEmote } from '../critter';
import { floatHeart } from '../effects';
import { emoteGuest, type Guest } from '../guests';
import type { Targeting } from '../targeting';
import type { Overlay } from '../ui';
import { flatDistance, turnTo, type World } from '../world';
import { createBubbles } from './bubbles';
import { describe, HELP, nameOf, parse } from './emotes';
import { createLog, type Speaker } from './log';

/** The client says at most one thing a second. */
const SAY_GAP_MS = 1000;
/** Emotes may come quicker, so a double wave is two waves, but not as a flood. */
const EMOTE_GAP_MS = 250;
/** Close enough to a target to turn and face it as you emote. */
const FACE_RANGE = 8;

/** The social layer: what the shared world tells it others said and did, and the chat box you type in. */
export interface Social {
    /** Opens the chat box, starting it with `text` (a `/` to begin a command). */
    open(text?: string): void;
    /** You emote, at whatever you have selected. */
    emote(name: Emote): void;
    /** Another player said something. */
    hear(speaker: Guest, text: string): void;
    /** Another player emoted, at `target` (already worded: "Biscuit", "you") or at nobody. */
    see(actor: Guest, emote: Emote, target: string | null): void;
    update(dt: number, camera: THREE.Camera, rect: DOMRect): void;
}

const hex = (color: THREE.Color): string => `#${color.getHexString()}`;
const heartAt = new THREE.Vector3();

export function createSocial(world: World, ui: Overlay, targeting: Targeting): Social {
    const log = createLog(ui.chat, ui.chatLog);
    const bubbles = createBubbles();
    const you = (): Speaker => ({ name: 'You', colour: hex(world.me.color) });
    const them = (guest: Guest): Speaker => ({ name: guest.name, colour: hex(guest.color) });
    let saidAt = -Infinity;
    let emotedAt = -Infinity;

    function flourish(critter: Critter, emote: Emote): void {
        if (emote !== 'kiss') return;
        for (let k = 0; k < 3; k++) {
            heartAt.copy(critter.g.position);
            heartAt.x += (world.rand() - 0.5) * 0.5;
            heartAt.y -= 0.3 - k * 0.2;
            heartAt.z += (world.rand() - 0.5) * 0.5;
            floatHeart(world, heartAt);
        }
    }

    /** Returns false when it is too soon after the last thing you said, leaving the words in the box. */
    function say(text: string): boolean {
        const now = performance.now();
        if (now - saidAt < SAY_GAP_MS) {
            log.note('One message a second: give it a moment.');
            return false;
        }
        saidAt = now;
        bubbles.show(world.me, text);
        log.said(you(), text);
        world.share?.said(text);
        return true;
    }

    function emote(name: Emote): void {
        const now = performance.now();
        if (now - emotedAt < EMOTE_GAP_MS) return;
        emotedAt = now;
        const target = targeting.current;
        const p = world.me.g.position;
        if (target && flatDistance(target.g.position, p) < FACE_RANGE) {
            turnTo(world.me.g, Math.atan2(target.g.position.x - p.x, target.g.position.z - p.z), 1);
        }
        playEmote(world.me, name);
        flourish(world.me, name);
        log.emoted(you(), describe(name, true, target ? nameOf(target) : null));
        world.share?.emoted(name, target);
    }

    // ---------- the chat box ----------
    function close(): void {
        ui.say.hidden = true;
        log.hold(false);
        ui.sayText.blur();
    }

    /** Returns whether the box is done with: false keeps it open with the words still in it. */
    function submit(input: string): boolean {
        const command = parse(input);
        switch (command.kind) {
            case 'say':
                return say(command.text);
            case 'emote':
                emote(command.emote);
                return true;
            case 'help':
                log.note(HELP);
                return true;
            case 'unknown':
                log.note(`There is no /${command.name}. Type /help for the emotes.`);
                return true;
            case 'nothing':
                return true;
        }
    }

    ui.say.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!submit(ui.sayText.value)) return;
        ui.sayText.value = '';
        close();
    });
    ui.sayText.addEventListener('keydown', (e) => {
        // Esc mid-composition belongs to the input method, not to the box.
        if (e.key !== 'Escape' || e.isComposing) return;
        ui.sayText.value = '';
        close();
    });
    // Clicking back into the valley puts the box away; what you were typing waits for Enter to bring it back.
    ui.sayText.addEventListener('blur', close);

    return {
        open(text) {
            ui.say.hidden = false;
            log.hold(true);
            if (text !== undefined) ui.sayText.value = text;
            ui.sayText.focus();
        },
        emote,
        hear(speaker, text) {
            bubbles.show(speaker, text);
            log.said(them(speaker), text);
        },
        see(actor, name, target) {
            emoteGuest(actor, name);
            flourish(actor, name);
            log.emoted(them(actor), describe(name, false, target));
        },
        update: (dt, camera, rect) => bubbles.update(dt, camera, rect),
    };
}
