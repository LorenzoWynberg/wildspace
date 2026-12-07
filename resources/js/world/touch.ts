import { type Emote, EMOTES } from './critter';
import type { Overlay } from './ui';

/** A phone or tablet: the page draws lighter and shows the touch controls from the start. */
export const coarsePointer = matchMedia('(pointer: coarse)').matches;

/** How far the knob travels from the middle of the stick, in CSS pixels. */
const STICK_REACH = 44;
/** Past this share of the reach, up and down walk and sideways turns. */
const WALK_AT = 0.35;
const TURN_AT = 0.3;
/** Pushed this far along a diagonal, you move diagonally (Q or E) instead of turning. */
const SLANT_AT = 0.8;
/** How near a diagonal counts as one, in radians either side of 45°. */
const SLANT_BAND = Math.PI / 9;

const EMOTE_FACES: Record<Emote, [string, string]> = {
    wave: ['👋', 'Wave'],
    salute: ['🫡', 'Salute'],
    kiss: ['😘', 'Kiss'],
    dance: ['💃', 'Dance'],
    cheer: ['🙌', 'Cheer'],
    sit: ['🪑', 'Sit'],
    bow: ['🙇', 'Bow'],
    laugh: ['😂', 'Laugh'],
    hug: ['🤗', 'Hug'],
    yes: ['👍', 'Yes'],
    no: ['🙅', 'No'],
};

export interface TouchActions {
    act: () => void;
    jump: () => void;
    plant: () => void;
    releaseBug: () => void;
    chat: () => void;
    emote: (name: Emote) => void;
}

/** What the big button would do now: its verb, and whether it is in reach. */
export interface Deed {
    verb: string;
    ready: boolean;
}

export interface TouchControls {
    readonly active: boolean;
    setDeed(deed: Deed | null): void;
    setJar(count: number): void;
}

/**
 * The touch controls: a stick that holds the same keys the keyboard does, an action button with the
 * verb on it, and buttons for the rest. They come up on a coarse pointer, or on a first touch anywhere.
 */
export function bindTouch(ui: Overlay, held: Set<string>, actions: TouchActions): TouchControls {
    let active = false;
    function activate(): void {
        if (active) return;
        active = true;
        document.documentElement.classList.add('touch');
        ui.touch.hidden = false;
        // iOS Safari zooms the page on a pinch over the controls whatever the viewport says.
        document.addEventListener('gesturestart', (e) => e.preventDefault());
    }
    if (coarsePointer) activate();
    else addEventListener('touchstart', activate, { once: true, passive: true });

    bindStick(ui.stick, ui.knob, held);

    ui.touchAct.addEventListener('click', actions.act);
    ui.touchJump.addEventListener('click', actions.jump);
    ui.touchPlant.addEventListener('click', actions.plant);
    ui.touchRelease.addEventListener('click', actions.releaseBug);
    ui.touchChat.addEventListener('click', () => {
        showEmotes(false);
        actions.chat();
    });

    function showEmotes(open: boolean): void {
        ui.emotes.hidden = !open;
        ui.touchEmote.setAttribute('aria-expanded', String(open));
    }
    for (const name of EMOTES) {
        const [face, label] = EMOTE_FACES[name];
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.setAttribute('role', 'menuitem');
        const glyph = document.createElement('span');
        glyph.textContent = face;
        glyph.setAttribute('aria-hidden', 'true');
        tile.append(glyph, label);
        tile.addEventListener('click', () => {
            showEmotes(false);
            actions.emote(name);
        });
        ui.emotes.append(tile);
    }
    ui.touchEmote.addEventListener('click', () => showEmotes(ui.emotes.hidden !== false));
    // Touching the valley puts the emote grid away.
    ui.world.addEventListener('pointerdown', () => showEmotes(false));

    return {
        get active() {
            return active;
        },
        setDeed(deed) {
            const label = deed?.verb ?? 'Act';
            if (ui.touchActLabel.textContent !== label) ui.touchActLabel.textContent = label;
            ui.touchAct.disabled = !deed;
            ui.touchAct.classList.toggle('far', deed?.ready === false);
        },
        setJar(count) {
            ui.touchJar.textContent = count ? String(count) : '';
            ui.touchRelease.disabled = count === 0;
        },
    };
}

/** The stick turns where the knob sits into held keys: the same ones movement reads from the keyboard. */
function bindStick(stick: HTMLElement, knob: HTMLElement, held: Set<string>): void {
    let finger: number | null = null;
    let centre = { x: 0, y: 0 };
    let mine: string[] = [];

    function steer(dx: number, dy: number): void {
        const length = Math.hypot(dx, dy);
        const k = length > STICK_REACH ? STICK_REACH / length : 1;
        knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        const x = (dx * k) / STICK_REACH;
        const y = (dy * k) / STICK_REACH;
        const keys: string[] = [];
        if (y < -WALK_AT) keys.push('w');
        else if (y > WALK_AT) keys.push('s');
        const slant = Math.abs(Math.atan2(Math.abs(x), Math.abs(y)) - Math.PI / 4) < SLANT_BAND;
        if (slant && Math.hypot(x, y) > SLANT_AT) keys.push(x < 0 ? 'q' : 'e');
        else if (Math.abs(x) > TURN_AT) keys.push(x < 0 ? 'a' : 'd');
        for (const key of mine) held.delete(key);
        for (const key of keys) held.add(key);
        mine = keys;
    }

    function release(e: PointerEvent): void {
        if (e.pointerId !== finger) return;
        finger = null;
        stick.classList.remove('held');
        steer(0, 0);
    }

    stick.addEventListener('pointerdown', (e) => {
        if (finger !== null) return;
        finger = e.pointerId;
        stick.setPointerCapture(finger);
        stick.classList.add('held');
        const r = stick.getBoundingClientRect();
        centre = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        steer(e.clientX - centre.x, e.clientY - centre.y);
    });
    stick.addEventListener('pointermove', (e) => {
        if (e.pointerId === finger) steer(e.clientX - centre.x, e.clientY - centre.y);
    });
    stick.addEventListener('pointerup', release);
    stick.addEventListener('pointercancel', release);
}
