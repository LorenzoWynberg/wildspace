/** Lines the log keeps; older ones scroll off for good. */
const MAX_LINES = 30;
/** Quiet this long, the log fades back into the scenery. */
const IDLE_MS = 12_000;

/** Who a line is from: a name, and the colour their critter wears. */
export interface Speaker {
    name: string;
    /** `#rrggbb` */
    colour: string;
}

export interface ChatLog {
    said(speaker: Speaker, text: string): void;
    /** An emote line: the name, then what they did. */
    emoted(speaker: Speaker, deed: string): void;
    /** Something only you see: help, a hint, a refusal. */
    note(text: string): void;
    /** Shows the log and keeps it up while `open`; once closed it fades again after a quiet spell. */
    hold(open: boolean): void;
}

/** The chat log: the last few things said and done in the valley, every word placed as text and never as HTML. */
export function createLog(panel: HTMLElement, list: HTMLOListElement): ChatLog {
    let open = false;
    let idle: ReturnType<typeof setTimeout> | undefined;

    function wake(): void {
        panel.classList.remove('idle');
        clearTimeout(idle);
        if (!open) idle = setTimeout(() => panel.classList.add('idle'), IDLE_MS);
    }

    function add(kind: string, speaker: Speaker | null, rest: string): void {
        const line = document.createElement('li');
        line.className = kind;
        if (speaker) {
            const name = document.createElement('b');
            name.textContent = speaker.name;
            name.style.setProperty('--c', speaker.colour);
            line.append(name);
        }
        line.append(rest);
        list.append(line);
        while (list.childElementCount > MAX_LINES) list.firstElementChild?.remove();
        list.scrollTop = list.scrollHeight;
        clip();
        wake();
    }

    /** Lines scrolled up out of view fade at the top edge rather than being cut through. */
    function clip(): void {
        list.classList.toggle('clipped', list.scrollTop > 0);
    }

    list.addEventListener('scroll', clip);

    return {
        said: (speaker, text) => add('say', speaker, `: ${text}`),
        emoted: (speaker, deed) => add('emote', speaker, ` ${deed}`),
        note: (text) => add('note', null, text),
        hold(value) {
            open = value;
            panel.classList.toggle('open', value);
            wake();
        },
    };
}
