import * as THREE from 'three';

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
    const element = document.getElementById(id);
    if (!(element instanceof type)) throw new Error(`The world page is missing #${id}`);
    return element;
}

/** The HTML overlay the view renders around the canvas. */
export function overlay() {
    return {
        world: byId('world', HTMLDivElement),
        loading: byId('loading', HTMLDivElement),
        intro: byId('intro', HTMLElement),
        introToggle: byId('introToggle', HTMLButtonElement),
        toast: byId('toast', HTMLDivElement),
        net: byId('net', HTMLDivElement),
        zone: byId('zone', HTMLSpanElement),
        target: byId('target', HTMLElement),
        targetName: byId('tName', HTMLSpanElement),
        targetKind: byId('tKind', HTMLSpanElement),
        targetBar: byId('tBar', HTMLDivElement),
        targetFill: byId('tFill', HTMLElement),
        targetNote: byId('tNote', HTMLDivElement),
        plant: byId('plant', HTMLButtonElement),
        bugs: byId('bugs', HTMLButtonElement),
        interact: byId('interact', HTMLButtonElement),
        interactLabel: byId('ctx', HTMLSpanElement),
        planted: byId('nPlant', HTMLElement),
        jar: byId('nJar', HTMLElement),
        play: byId('play', HTMLButtonElement),
        phase: byId('phase', HTMLSpanElement),
        time: byId('time', HTMLInputElement),
        chat: byId('chat', HTMLElement),
        chatLog: byId('chatLog', HTMLOListElement),
        say: byId('say', HTMLFormElement),
        sayText: byId('sayText', HTMLInputElement),
        touch: byId('touch', HTMLDivElement),
        stick: byId('stick', HTMLDivElement),
        knob: byId('knob', HTMLElement),
        touchAct: byId('tAct', HTMLButtonElement),
        touchActLabel: byId('tActLabel', HTMLSpanElement),
        touchJump: byId('tJump', HTMLButtonElement),
        touchPlant: byId('tPlant', HTMLButtonElement),
        touchRelease: byId('tRelease', HTMLButtonElement),
        touchJar: byId('tJar', HTMLElement),
        touchChat: byId('tChat', HTMLButtonElement),
        touchEmote: byId('tEmote', HTMLButtonElement),
        emotes: byId('emotes', HTMLDivElement),
    };
}

export type Overlay = ReturnType<typeof overlay>;

const INTRO_KEY = 'wildspace.intro';

/** The intro panel, folded or open as you last left it; on a first visit, `foldedFirst` decides. Returns its toggle. */
export function createIntro(panel: HTMLElement, button: HTMLButtonElement, foldedFirst: boolean): () => void {
    function set(collapsed: boolean): void {
        panel.classList.toggle('collapsed', collapsed);
        button.setAttribute('aria-expanded', String(!collapsed));
    }
    function toggle(): void {
        const collapsed = !panel.classList.contains('collapsed');
        set(collapsed);
        // Storage can be off (private windows, blocked cookies): the panel still folds, it just forgets.
        try {
            localStorage.setItem(INTRO_KEY, collapsed ? 'collapsed' : 'open');
        } catch {}
    }
    let stored: string | null = null;
    try {
        stored = localStorage.getItem(INTRO_KEY);
    } catch {}
    set(stored === null ? foldedFirst : stored === 'collapsed');
    // Transitions only from the frame after the first paint, so a panel that starts folded doesn't fold on load.
    requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.add('ready')));
    button.addEventListener('click', toggle);
    return toggle;
}

export interface Toaster {
    show(message: string): void;
    update(dt: number): void;
}

export function createToaster(element: HTMLElement): Toaster {
    let remaining = 0;
    return {
        show(message) {
            element.textContent = message;
            element.classList.add('on');
            remaining = 2.2;
        },
        update(dt) {
            if (remaining <= 0) return;
            remaining -= dt;
            if (remaining <= 0) element.classList.remove('on');
        },
    };
}

/** How the valley is connected to everyone else's. */
export type Connection = 'connecting' | 'connected' | 'reconnecting' | 'offline';

const CONNECTION_TEXT: Record<Connection, string> = {
    connecting: 'Connecting to the shared world…',
    connected: 'In the shared world',
    reconnecting: 'Reconnecting…',
    offline: 'Offline: playing solo',
};
/** How long "connected" shows before the badge steps out of the way. */
const CONNECTED_SECONDS = 1.6;

export interface Badge {
    set(state: Connection): void;
}

/** The connection pill: says how connected you are, and gets out of the way once you are. */
export function createBadge(element: HTMLElement): Badge {
    const text = element.querySelector('span') ?? element;
    let hide: ReturnType<typeof setTimeout> | undefined;
    const badge: Badge = {
        set(state) {
            if (element.dataset.state === state) return;
            element.dataset.state = state;
            text.textContent = CONNECTION_TEXT[state];
            element.classList.remove('gone');
            clearTimeout(hide);
            if (state === 'connected') hide = setTimeout(() => element.classList.add('gone'), CONNECTED_SECONDS * 1000);
        },
    };
    badge.set('connecting');
    return badge;
}

/** A floating name label that follows a character around the screen. */
export function createTag(name: string, isPlayer = false): HTMLDivElement {
    const tag = document.createElement('div');
    tag.className = isPlayer ? 'tag me' : 'tag';
    tag.textContent = name;
    tag.setAttribute('aria-hidden', 'true');
    document.body.appendChild(tag);
    return tag;
}

const projected = new THREE.Vector3();

export function placeTag(
    tag: HTMLElement,
    position: THREE.Vector3,
    height: number,
    camera: THREE.Camera,
    rect: DOMRect,
): void {
    const v = projected.copy(position);
    v.y += height;
    v.project(camera);
    tag.style.display = v.z < 1 ? '' : 'none';
    tag.style.transform = `translate(${(v.x * 0.5 + 0.5) * rect.width + rect.left}px, ${(-v.y * 0.5 + 0.5) * rect.height + rect.top}px) translate(-50%, -100%)`;
}
