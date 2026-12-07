import { type Emote, EMOTES } from './critter';
import { EMOTE_FACES } from './social/emotes';
import type { Overlay } from './ui';

/** A phone or tablet: the page draws lighter and shows the touch controls from the start. */
export const coarsePointer = matchMedia('(pointer: coarse)').matches;

/** How far the knob travels from the middle of the stick, in CSS pixels. */
const STICK_RADIUS = 44;
/** Past this share of the radius, up and down walk and sideways turns. */
const WALK_AT = 0.35;
const TURN_AT = 0.3;
/** Pushed this far along a diagonal, you move diagonally (Q or E) instead of turning. */
const DIAGONAL_AT = 0.8;
/** How near a diagonal counts as one, in radians either side of 45°. */
const DIAGONAL_BAND = Math.PI / 9;

export interface TouchActions {
    act: () => void;
    jump: () => void;
    plant: () => void;
    releaseBug: () => void;
    chat: () => void;
    emote: (name: Emote) => void;
}

/** What the big button would do now: its verb, and whether it is in reach. */
export interface ButtonAction {
    verb: string;
    ready: boolean;
}

export interface TouchControls {
    readonly active: boolean;
    setAction(action: ButtonAction | null): void;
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
    ui.touchChat.addEventListener('click', actions.chat);
    // Chat opened from a keyboard too: the grid would otherwise be back, still open, once you're done typing.
    ui.sayText.addEventListener('focus', () => showEmotes(false));

    function showEmotes(open: boolean): void {
        ui.emotes.hidden = !open;
        ui.touchEmote.setAttribute('aria-expanded', String(open));
    }
    for (const name of EMOTES) {
        const tile = document.createElement('button');
        tile.type = 'button';
        const face = document.createElement('span');
        face.textContent = EMOTE_FACES[name];
        face.setAttribute('aria-hidden', 'true');
        tile.append(face, name);
        tile.addEventListener('click', () => {
            showEmotes(false);
            actions.emote(name);
        });
        ui.emotes.append(tile);
    }
    ui.touchEmote.addEventListener('click', () => showEmotes(ui.emotes.hidden !== false));
    ui.world.addEventListener('pointerdown', () => showEmotes(false));

    return {
        get active() {
            return active;
        },
        setAction(action) {
            const label = action?.verb ?? 'Act';
            if (ui.touchActLabel.textContent !== label) ui.touchActLabel.textContent = label;
            ui.touchAct.disabled = !action;
            ui.touchAct.classList.toggle('far', action?.ready === false);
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
    let holding: string[] = [];

    function steer(dx: number, dy: number): void {
        const length = Math.hypot(dx, dy);
        const k = length > STICK_RADIUS ? STICK_RADIUS / length : 1;
        knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        const x = (dx * k) / STICK_RADIUS;
        const y = (dy * k) / STICK_RADIUS;
        const keys: string[] = [];
        const near45 = Math.abs(Math.atan2(Math.abs(x), Math.abs(y)) - Math.PI / 4) < DIAGONAL_BAND;
        if (near45 && Math.hypot(x, y) > DIAGONAL_AT) {
            // Q and E alone go forward, so a push down the diagonal has to say backward itself.
            if (y > 0) keys.push('s');
            keys.push(x < 0 ? 'q' : 'e');
        } else {
            if (y < -WALK_AT) keys.push('w');
            else if (y > WALK_AT) keys.push('s');
            if (Math.abs(x) > TURN_AT) keys.push(x < 0 ? 'a' : 'd');
        }
        for (const key of holding) held.delete(key);
        for (const key of keys) held.add(key);
        holding = keys;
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
    // Hiding the stick mid-push (the chat box opening) takes its capture away without a lift.
    stick.addEventListener('lostpointercapture', release);
}
