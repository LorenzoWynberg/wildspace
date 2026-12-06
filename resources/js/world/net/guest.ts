import { HttpError, TIMEOUT_MS } from './api';

/** Who you are in the shared world: the guest `POST /api/guests` registered, and its token. */
export interface Identity {
    id: number;
    name: string;
    /** `#rrggbb`, handed out by the server so every client draws you the same. */
    colour: string;
    token: string;
}

interface Registration {
    guest: { id: number; name: string };
    colour: string;
    token: string;
}

const STORAGE_KEY = 'wildspace.guest';
const NAMES = ['Bramble', 'Clover', 'Hazel', 'Mallow', 'Nettle', 'Poppy', 'Rowan', 'Sorrel', 'Tansy', 'Yarrow'];

/** The guest this browser registered on an earlier visit, if any. */
export function storedIdentity(): Identity | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const stored = JSON.parse(raw) as Partial<Identity>;
        const { id, name, colour, token } = stored;
        if (typeof id !== 'number' || !name || !colour || !token) return null;
        return { id, name, colour, token };
    } catch {
        // Storage can be off (private windows, blocked cookies): you are then a new guest each visit.
        return null;
    }
}

/** Registers a new guest, keeping the old name when an earlier token has stopped working. */
export async function register(previous: Identity | null): Promise<Identity> {
    const name =
        previous?.name ?? `${NAMES[Math.floor(Math.random() * NAMES.length)]} ${Math.floor(Math.random() * 90 + 10)}`;
    const response = await fetch('/api/guests', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new HttpError(response.status, data);
    const { guest, colour, token } = data as Registration;
    const identity: Identity = { id: guest.id, name: guest.name, colour, token };
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
    } catch {
        // See storedIdentity: without storage the guest lasts as long as the tab.
    }
    return identity;
}
