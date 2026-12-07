/** The server's view of a plant: `PlantSnapshot` in src/models/plant.rs. */
export interface ServerPlant {
    id: number;
    species: 'flower' | 'tree';
    x: number;
    z: number;
    stage: number;
    stage_progress: number;
    planted_by: string;
    /** ISO 8601, server clock. */
    updated_at: string;
}

/** The server's view of a released bug: `BugSnapshot` in src/models/bug.rs. */
export interface ServerBug {
    id: number;
    species: 'butterfly' | 'bee' | 'glow';
    x: number;
    z: number;
    released_by: string;
    /** ISO 8601, server clock. */
    released_at: string;
}

/** `GET /api/world`: the newest plants and the bugs released lately, as of the server's `now`. */
export interface WorldSnapshot {
    now: string;
    plants: ServerPlant[];
    bugs: ServerBug[];
}

/** A failed request, carrying the server's status and body. */
export class HttpError extends Error {
    constructor(
        readonly status: number,
        readonly body: unknown,
    ) {
        super(`The server answered ${status}`);
    }

    /** The first validation message, as `{ errors: { field: [message] } }` carries it. */
    firstError(): string | null {
        const errors = (this.body as { errors?: Record<string, string[]> } | null)?.errors;
        return errors ? (Object.values(errors)[0]?.[0] ?? null) : null;
    }
}

export interface Credentials {
    token: () => string | null;
    /** This tab's WebSocket id, so the server leaves this tab out of what it broadcasts for the request. */
    socketId: () => string | undefined;
    /** Replaces a token the server no longer knows. */
    renew: () => Promise<void>;
}

export interface Api {
    get<T>(path: string): Promise<T>;
    post<T>(path: string, body?: unknown): Promise<T>;
}

/** A request that hangs this long is given up on, so a sleeping server reads as offline. */
const TIMEOUT_MS = 10_000;

/** Same-origin JSON requests to `/api`, with the guest's bearer token and this tab's socket id. */
export function createApi(credentials: Credentials): Api {
    async function send<T>(method: 'GET' | 'POST', path: string, body: unknown, renewed: boolean): Promise<T> {
        const headers: Record<string, string> = { Accept: 'application/json' };
        // Read once, so a 401 can tell a token that has died from one another request already replaced.
        const token = credentials.token();
        if (token) headers.Authorization = `Bearer ${token}`;
        const socketId = credentials.socketId();
        if (socketId) headers['X-Socket-ID'] = socketId;
        const init: RequestInit = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
        if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }
        const response = await fetch(path, init);
        if (response.status === 401 && !renewed) {
            if (credentials.token() === token) await credentials.renew();
            return send(method, path, body, true);
        }
        const data: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new HttpError(response.status, data);
        return data as T;
    }

    return {
        get: (path) => send('GET', path, undefined, false),
        post: (path, body) => send('POST', path, body, false),
    };
}
