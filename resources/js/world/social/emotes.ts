import { type Emote, EMOTES } from '../critter';
import { describePlant } from '../plants';
import type { Targetable } from '../world';

/** How an emote reads in the log: what you do, what someone else does, and the word that joins a target on. */
interface Phrase {
    you: string;
    they: string;
    /** `at` in "waves at Biscuit"; empty where the target follows the verb, as in "hugs Biscuit". */
    to: string;
    /** What an emote that needs someone reads as with nobody targeted. */
    alone?: { you: string; they: string };
}

/** Every emote the critter can play has its words here: a missing one fails the type check. */
const PHRASES: Record<Emote, Phrase> = {
    wave: { you: 'wave', they: 'waves', to: 'at' },
    salute: { you: 'salute', they: 'salutes', to: '' },
    kiss: { you: 'blow a kiss', they: 'blows a kiss', to: 'to' },
    dance: { you: 'dance', they: 'dances', to: 'with' },
    cheer: { you: 'cheer', they: 'cheers', to: 'for' },
    sit: { you: 'sit down', they: 'sits down', to: 'beside' },
    bow: { you: 'bow', they: 'bows', to: 'to' },
    laugh: { you: 'laugh', they: 'laughs', to: 'with' },
    hug: { you: 'hug', they: 'hugs', to: '', alone: { you: 'want a hug', they: 'wants a hug' } },
    yes: { you: 'nod', they: 'nods', to: 'at' },
    no: { you: 'shake your head', they: 'shakes their head', to: 'at' },
};

/** The face each emote wears on the touch emote grid. */
export const EMOTE_FACES: Record<Emote, string> = {
    wave: '👋',
    salute: '🫡',
    kiss: '😘',
    dance: '💃',
    cheer: '🙌',
    sit: '🪑',
    bow: '🙇',
    laugh: '😂',
    hug: '🤗',
    yes: '👍',
    no: '🙅',
};

/** Other names players reach for. */
const ALIASES: ReadonlyMap<string, Emote> = new Map([
    ['hi', 'wave'],
    ['lol', 'laugh'],
    ['nod', 'yes'],
]);

export type Command =
    | { kind: 'say'; text: string }
    | { kind: 'emote'; emote: Emote }
    | { kind: 'help' }
    | { kind: 'unknown'; name: string }
    | { kind: 'nothing' };

/** The longest a chat message may be, here and on arrival from anyone else; `#sayText`'s maxlength matches. */
export const MAX_CHAT = 120;

export const isEmote = (name: string): name is Emote => (EMOTES as readonly string[]).includes(name);

/** Reads what was typed into the chat box: a slash command, or something to say. */
export function parse(input: string): Command {
    const text = input.trim();
    if (!text.startsWith('/')) return text ? { kind: 'say', text: text.slice(0, MAX_CHAT) } : { kind: 'nothing' };
    const name = text.slice(1).split(/\s/, 1)[0].toLowerCase();
    if (!name) return { kind: 'nothing' };
    if (name === 'help') return { kind: 'help' };
    const emote = isEmote(name) ? name : ALIASES.get(name);
    return emote ? { kind: 'emote', emote } : { kind: 'unknown', name };
}

export const HELP = `Emotes: ${EMOTES.map((e) => `/${e}`).join(' ')}. Also /hi, /lol and /nod. Select someone first to aim it at them.`;

/** What follows the name in the log: "wave at Biscuit." after You, "waves at Biscuit." after anyone else. */
export function describe(emote: Emote, mine: boolean, target: string | null): string {
    const phrase = PHRASES[emote];
    const words = !target && phrase.alone ? phrase.alone : phrase;
    const aim = target ? ` ${phrase.to ? `${phrase.to} ` : ''}${target}` : '';
    return `${mine ? words.you : words.they}${aim}.`;
}

/** How an emote names what you aimed it at: Biscuit and other guests by name, anything else as "the cow". */
export function nameOf(target: Targetable): string {
    if (target.type === 'guest') return target.name;
    if (target.type === 'animal' && target.name.toLowerCase() !== target.kind) return target.name;
    const name = target.type === 'plant' ? describePlant(target, Date.now()).name : target.name;
    return `the ${name.toLowerCase()}`;
}
