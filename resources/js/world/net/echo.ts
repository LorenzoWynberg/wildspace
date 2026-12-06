import Echo from 'laravel-echo';
import Pusher from 'pusher-js';

/** The WebSocket, as the badge sees it: up, on its way up, or down and retrying. */
export type SocketState = 'connecting' | 'connected' | 'down';

const env = import.meta.env as Record<string, string | undefined>;

/**
 * Echo on Reverb. Channel auth is same-origin (CORS covers only `/api`) and carries the guest's
 * bearer token, read afresh for every subscription so a renewed token is picked up.
 * Returns null when no Reverb key was built in: the world then shares plants by polling alone.
 */
export function connectEcho(token: () => string | null): Echo<'reverb'> | null {
    const key = env.VITE_REVERB_APP_KEY;
    if (!key) return null;
    const scheme = env.VITE_REVERB_SCHEME || location.protocol.slice(0, -1);
    const tls = scheme === 'https';
    const port = Number(env.VITE_REVERB_PORT) || (tls ? 443 : 80);
    const client = new Pusher(key, {
        cluster: '',
        wsHost: env.VITE_REVERB_HOST || location.hostname,
        wsPort: port,
        wssPort: port,
        forceTLS: tls,
        enabledTransports: ['ws', 'wss'],
        channelAuthorization: {
            endpoint: '/broadcasting/auth',
            transport: 'ajax',
            headersProvider: () => ({ Accept: 'application/json', Authorization: `Bearer ${token() ?? ''}` }),
        },
    });
    // Laravel Rust's events broadcast under their bare names, without Laravel's `App.Events` prefix.
    return new Echo({ broadcaster: 'reverb', client, namespace: false });
}

/** Calls back on every change of the socket's state. */
export function onSocketState(echo: Echo<'reverb'>, callback: (state: SocketState) => void): void {
    echo.connector.pusher.connection.bind('state_change', ({ current }: { current: string }) => {
        if (current === 'connected') callback('connected');
        else if (current === 'connecting' || current === 'initialized') callback('connecting');
        else callback('down');
    });
}
