/** Keys whose browser default (scrolling, focus moves) would fight the game. */
const CAPTURED = new Set(['q', 'w', 'e', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'tab']);

export interface Actions {
    plant(): void;
    releaseBug(): void;
    interact(): void;
    jump(): void;
    cycleTarget(): void;
    clearTarget(): void;
    /** H folds or opens the intro panel. */
    toggleIntro(): void;
    /** Enter opens the chat box; `/` opens it ready for a command. */
    openChat(text?: string): void;
    /** A click that didn't drag: the left button selects, the right button interacts. */
    click(clientX: number, clientY: number, button: 'left' | 'right'): void;
}

/** Wires the keyboard and pointer to the world's actions and returns the set of held keys. */
export function bindInput(canvas: HTMLCanvasElement, actions: Actions): ReadonlySet<string> {
    const held = new Set<string>();

    addEventListener('keydown', (e) => {
        // Typing in the chat box (or any box) is words, never movement.
        if (e.target instanceof HTMLInputElement) return;
        const k = e.key.toLowerCase();
        if ((k === 'enter' || k === '/') && !e.ctrlKey && !e.metaKey && !e.altKey) {
            // Enter on a button you last clicked would press it again: here it is chat.
            e.preventDefault();
            // A key held as the box opens would otherwise keep walking you until it comes up.
            held.clear();
            if (!e.repeat) actions.openChat(k === '/' ? '/' : undefined);
            return;
        }
        if (CAPTURED.has(k)) e.preventDefault();
        held.add(k);
        if (e.repeat) return;
        if (k === '1') actions.plant();
        else if (k === '2') actions.releaseBug();
        else if (k === 'f' || k === '3') actions.interact();
        else if (k === 'escape') actions.clearTarget();
        else if (k === 'tab') actions.cycleTarget();
        else if (k === ' ') actions.jump();
        else if (k === 'h') actions.toggleIntro();
    });
    addEventListener('keyup', (e) => held.delete(e.key.toLowerCase()));
    addEventListener('blur', () => held.clear());

    // The right button also orbits the camera, so only a press that barely moved counts as a click.
    let down: { x: number; y: number; button: number } | null = null;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
        down = { x: e.clientX, y: e.clientY, button: e.button };
    });
    canvas.addEventListener('pointerup', (e) => {
        const start = down;
        down = null;
        if (!start || start.button !== e.button || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
        if (e.button === 0) actions.click(e.clientX, e.clientY, 'left');
        else if (e.button === 2) actions.click(e.clientX, e.clientY, 'right');
    });

    return held;
}
