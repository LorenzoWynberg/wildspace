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
    /** A click that didn't drag: the left button selects, the right button interacts; a tap selects or lets go. */
    click(clientX: number, clientY: number, button: 'left' | 'right' | 'tap'): void;
}

/** Wires the keyboard and pointer to the world's actions and returns the set of held keys, which the touch stick holds too. */
export function bindInput(canvas: HTMLCanvasElement, actions: Actions): Set<string> {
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
        else if (k === 'h' && !e.ctrlKey && !e.metaKey && !e.altKey) actions.toggleIntro();
    });
    addEventListener('keyup', (e) => held.delete(e.key.toLowerCase()));
    addEventListener('blur', () => held.clear());

    // The right button also orbits the camera, so only a press that barely moved counts as a click.
    // A second finger makes it a pinch, which is never a tap, not even when one finger lifts first.
    let down: { x: number; y: number; button: number; id: number } | null = null;
    let fingers = 0;
    const lift = (e: PointerEvent): void => {
        if (e.pointerType === 'touch') fingers = Math.max(0, fingers - 1);
    };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' && ++fingers > 1) {
            down = null;
            return;
        }
        down = { x: e.clientX, y: e.clientY, button: e.button, id: e.pointerId };
    });
    canvas.addEventListener('pointercancel', (e) => {
        lift(e);
        down = null;
    });
    canvas.addEventListener('pointerup', (e) => {
        lift(e);
        const start = down;
        down = null;
        const touch = e.pointerType === 'touch';
        if (!start || start.id !== e.pointerId || start.button !== e.button) return;
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > (touch ? 10 : 5)) return;
        if (touch) actions.click(e.clientX, e.clientY, 'tap');
        else if (e.button === 0) actions.click(e.clientX, e.clientY, 'left');
        else if (e.button === 2) actions.click(e.clientX, e.clientY, 'right');
    });

    return held;
}
