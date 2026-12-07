import type Echo from 'laravel-echo';

import { type Animal, petFrom } from '../animals';
import { addSharedBug, removeBug, returnToJar } from '../bugs';
import { type Action, ACTIONS, paint } from '../critter';
import { type Guest, removeGuest, steerGuest, upsertGuest } from '../guests';
import { type Motion, motionOf } from '../player';
import { addPlant, MAX_PLANTS, type PlantState, removePlant, replacePlant, secondsGrown } from '../plants';
import { isEmote, MAX_CHAT, nameOf } from '../social/emotes';
import type { Social } from '../social/social';
import type { Badge } from '../ui';
import { isShared, type Sharing, type Targetable, type World } from '../world';
import { createApi, type Credentials, HttpError, type ServerBug, type ServerPlant, type WorldSnapshot } from './api';
import { connectEcho, onSocketState, type SocketState } from './echo';
import { type Identity, register, storedIdentity } from './guest';

/** A slow refetch while the tab is visible, so a broadcast that went missing heals on its own. */
const POLL_MS = 20_000;
/** About eight movement updates a second, and only while something changes. */
const WHISPER_MS = 125;
/** Waits between attempts to reach a server that isn't answering, longest last. */
const RETRY_MS = [2_000, 4_000, 8_000, 16_000, 30_000] as const;
/** A channel auth refused this soon after re-registering is not a stale token, so it is not renewed again. */
const RENEW_COOLDOWN_MS = 60_000;
/** Whispered positions further out than this are nonsense, not somewhere a guest could stand. */
const WHISPER_REACH = 40;
const ACTION_NAMES: ReadonlySet<string> = new Set(ACTIONS);
/** The longest name an emote's target may carry, when the target is not a player. */
const MAX_TARGET = 40;

/** A `presence-world` member, as `src/routes/channels.rs` describes it. */
interface Member {
    id: number;
    name: string;
    colour: string;
}

/** The `client-move` whisper each player sends about itself. */
interface MoveWhisper {
    id: number;
    x: number;
    z: number;
    ry: number;
    /** An action; one this client doesn't know, from a newer or older one, shows as idle. */
    a: string;
}

/** The `client-chat` whisper: something a player said. Reverb stamps who said it. */
interface ChatWhisper {
    t: string;
}

/** The `client-emote` whisper: an emote a player made. */
interface EmoteWhisper {
    e: string;
    /** A player's member id, or the name of anything else they had selected. */
    target?: number | string;
    /**
     * Numbers each emote, so a whisper delivered twice plays once while the same emote made again plays again.
     * Each page starts somewhere random, so a reloaded tab or a second tab never reuses the last number heard.
     */
    n: number;
}

/** The `client-pet` whisper: an animal a player petted, by its place in the valley's list. */
interface PetWhisper {
    animal: number;
    /** Numbers each pat, as an emote's `n` does, so a whisper delivered twice plays once. */
    n: number;
}

/** Reverb's stamp on a whisper: the presence member who sent it. */
interface WhisperMetadata {
    user_id?: string;
}

type PresenceChannel = ReturnType<Echo<'reverb'>['join']>;

const retryDelay = (attempt: number): number => RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
const GUEST_PREFIX = 'guest-';
const guestId = (memberId: number | string): string => `${GUEST_PREFIX}${memberId}`;
const colourOf = (hex: string): number => Number.parseInt(hex.slice(1), 16) || 0;
/** Server timestamps carry microseconds; trimmed to milliseconds, every browser parses them alike. */
const parseTime = (iso: string): number => Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));
const round = (value: number, places: number): number => Number(value.toFixed(places));

function isMoveWhisper(data: unknown): data is MoveWhisper {
    const w = data as Partial<MoveWhisper> | null;
    return (
        typeof w === 'object' &&
        w !== null &&
        [w.x, w.z, w.ry].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
        Math.abs(w.x as number) < WHISPER_REACH &&
        Math.abs(w.z as number) < WHISPER_REACH &&
        typeof w.a === 'string'
    );
}

function isChatWhisper(data: unknown): data is ChatWhisper {
    return typeof data === 'object' && data !== null && typeof (data as Partial<ChatWhisper>).t === 'string';
}

function isEmoteWhisper(data: unknown): data is EmoteWhisper {
    const w = data as Partial<EmoteWhisper> | null;
    return (
        typeof w === 'object' &&
        w !== null &&
        typeof w.e === 'string' &&
        Number.isInteger(w.n) &&
        (w.target === undefined || typeof w.target === 'number' || typeof w.target === 'string')
    );
}

function isPetWhisper(data: unknown): data is PetWhisper {
    const w = data as Partial<PetWhisper> | null;
    return typeof w === 'object' && w !== null && Number.isInteger(w.animal) && Number.isInteger(w.n);
}

/** Words from someone else, as plain text: no control or direction-flipping characters, trimmed and capped. */
const clean = (text: string, max: number): string =>
    text
        .replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
        .trim()
        .slice(0, max);

const isAction = (name: string): name is Action => ACTION_NAMES.has(name);
const actionOf = (name: string): Action => (isAction(name) ? name : 'idle');

function sameMotion(a: Motion, b: Motion): boolean {
    return (
        a.action === b.action &&
        Math.abs(a.x - b.x) < 0.01 &&
        Math.abs(a.z - b.z) < 0.01 &&
        Math.abs(a.ry - b.ry) < 0.01
    );
}

/**
 * Joins the shared world in the background and keeps the valley in step with it: plants and released
 * bugs from `GET /api/world` and their broadcasts, other players from `presence-world` and their
 * whispers: where they are, what they say, the emotes they make and the animals they pet. Anything that fails leaves solo
 * play running and is retried.
 */
export function joinSharedWorld(world: World, badge: Badge, social: Social): void {
    let identity: Identity | null = storedIdentity();
    let renewing: Promise<void> | null = null;
    let echo: Echo<'reverb'> | null = null;
    let channel: PresenceChannel | null = null;

    /** Client clock minus server clock, from the latest snapshot. */
    let clockOffset = 0;
    let latestSnapshot = -Infinity;
    /** Server time each shared plant's data was true at: older data never overwrites newer. */
    const freshness = new Map<string, number>();
    /** Server time each shared bug was last known at: a snapshot taken before that can't take it away. */
    const bugsSeen = new Map<string, number>();

    let socket: SocketState = 'connecting';
    let joined = false;
    let everJoined = false;
    let subscribeAttempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let renewedAt = -Infinity;
    let lastMotion: Motion | null = null;
    let whisperNow = false;
    let emotesSent = Math.floor(Math.random() * 1e9);
    /** The last emote count heard from each player, so a whisper heard twice plays once. */
    const emotesSeen = new Map<string, number>();
    let petsSent = Math.floor(Math.random() * 1e9);
    /** The last pat count heard from each player, likewise. */
    const petsSeen = new Map<string, number>();

    const credentials: Credentials = {
        token: () => identity?.token ?? null,
        socketId: () => echo?.socketId(),
        renew: () => {
            renewing ??= register(identity)
                .then((fresh) => {
                    identity = fresh;
                    renewedAt = Date.now();
                    paint(world.me, fresh.colour);
                    // The presence member is the guest, so a new guest rejoins as itself.
                    if (channel) subscribe();
                })
                .finally(() => (renewing = null));
            return renewing;
        },
    };
    const api = createApi(credentials);
    const serverNow = (): number => Date.now() - clockOffset;

    function showStatus(): void {
        if (joined) badge.set('connected');
        else if (everJoined) badge.set('reconnecting');
        else badge.set(socket === 'down' ? 'offline' : 'connecting');
    }

    // ---------- plants ----------
    function toState(plant: ServerPlant, at: number): PlantState {
        const grown = secondsGrown(plant.species, { stage: plant.stage, progress: plant.stage_progress });
        return {
            id: String(plant.id),
            kind: plant.species,
            x: plant.x,
            z: plant.z,
            plantedAt: at + clockOffset - grown * 1000,
            plantedBy: plant.planted_by,
        };
    }

    /** Shows a plant as the server had it at server time `at`, unless what's shown is newer. */
    function applyPlant(plant: ServerPlant, at: number): void {
        const id = String(plant.id);
        const known = freshness.get(id);
        if (known !== undefined && known > at) return;
        freshness.set(id, at);
        addPlant(world, toState(plant, at));
    }

    /**
     * News about a plant that may be one the valley has no room to show: it updates a shown plant,
     * and never brings back one the newest-plants window left out (that would push a newer one out).
     */
    function updatePlant(plant: ServerPlant, at: number): void {
        if (world.plants.some((p) => p.id === String(plant.id))) applyPlant(plant, at);
    }

    /** `receivedAt` is the client time halfway through the request, the best guess at when the server answered. */
    function applySnapshot(snapshot: WorldSnapshot, receivedAt: number): void {
        const now = parseTime(snapshot.now);
        if (!(now >= latestSnapshot)) return;
        latestSnapshot = now;
        clockOffset = receivedAt - now;
        world.clockOffset = clockOffset;
        // The valley shows the newest plants it has room for; the server lists them oldest first.
        const shown = snapshot.plants.slice(-MAX_PLANTS);
        const ids = new Set(shown.map((p) => String(p.id)));
        for (const plant of shown) applyPlant(plant, now);
        for (const [id, at] of freshness) {
            // Gone from a snapshot taken after we last heard of it: it really is gone.
            if (ids.has(id) || at > now) continue;
            removePlant(world, id);
            freshness.delete(id);
        }
        const bugIds = new Set(snapshot.bugs.map((b) => String(b.id)));
        for (const bug of snapshot.bugs) applyBug(bug, now);
        for (const [id, at] of bugsSeen) {
            // Flown off: released too long ago for the snapshot to list it.
            if (bugIds.has(id) || at > now) continue;
            const bug = world.bugs.find((b) => b.id === id);
            if (bug) removeBug(world, bug);
            bugsSeen.delete(id);
        }
    }

    // ---------- bugs ----------
    function applyBug(bug: ServerBug, at: number): void {
        const id = String(bug.id);
        if (world.caught.has(id)) return;
        bugsSeen.set(id, Math.max(at, bugsSeen.get(id) ?? -Infinity));
        if (!world.bugs.some((b) => b.id === id)) addSharedBug(world, bug.species, bug.x, bug.z, id);
    }

    async function refresh(): Promise<void> {
        const sentAt = Date.now();
        const snapshot = await api.get<WorldSnapshot>('/api/world');
        applySnapshot(snapshot, (sentAt + Date.now()) / 2);
    }

    const sharing: Sharing = {
        planted(plant, quiet) {
            api.post<ServerPlant>('/api/plants', { species: plant.kind, x: plant.x, z: plant.z }).then(
                (shared) => {
                    const at = serverNow();
                    freshness.set(String(shared.id), at);
                    replacePlant(world, plant.id, toState(shared, at));
                },
                (error: unknown) => {
                    // Turned away by the valley: take the seed back. Unreachable: it stays, as solo planting.
                    if (!(error instanceof HttpError) || error.status !== 422) return;
                    removePlant(world, plant.id);
                    if (!quiet) world.toast(error.firstError() ?? "That seed won't take here");
                },
            );
        },
        watered(plant) {
            // A plant still waiting for its id, or one planted offline, only lives here.
            if (!isShared(plant.id)) return;
            api.post<ServerPlant>(`/api/plants/${plant.id}/water`).then(
                (shared) => updatePlant(shared, serverNow()),
                (error: unknown) => {
                    if (!(error instanceof HttpError) || error.status !== 404) return;
                    removePlant(world, plant.id);
                    freshness.delete(plant.id);
                },
            );
        },
        released(bug) {
            api.post<ServerBug>('/api/bugs', { species: bug.kind, x: bug.home.x, z: bug.home.z }).then(
                (shared) => {
                    const id = String(shared.id);
                    bugsSeen.set(id, serverNow());
                    // A snapshot can bring the bug in before this answer does: keep the one already flying.
                    const twin = world.bugs.find((b) => b.id === id && b !== bug);
                    if (twin) removeBug(world, twin);
                    bug.id = id;
                    // Caught before the server answered, as itself or as the snapshot's copy: it stays caught.
                    if (bug.g.parent === null) world.caught.add(id);
                    else if (world.caught.has(id)) removeBug(world, bug);
                },
                (error: unknown) => {
                    // Turned away: back in the jar. Unreachable: it stays, flying in this valley alone.
                    if (!(error instanceof HttpError) || (error.status !== 422 && error.status !== 429)) return;
                    if (bug.g.parent !== null) returnToJar(world, bug);
                    world.toast(
                        error.status === 429
                            ? 'Let the last ones settle before you open the jar again'
                            : (error.firstError() ?? "That bug won't go there"),
                    );
                },
            );
        },
        said(text) {
            if (!joined || !channel) return;
            const payload: ChatWhisper = { t: text };
            channel.whisper('chat', payload);
        },
        emoted(emote, target) {
            if (!joined || !channel) return;
            const payload: EmoteWhisper = { e: emote, n: ++emotesSent };
            const aim = target ? wireTarget(target) : null;
            if (aim !== null) payload.target = aim;
            channel.whisper('emote', payload);
        },
        petted(animal) {
            if (!joined || !channel) return;
            const payload: PetWhisper = { animal: animal.id, n: ++petsSent };
            channel.whisper('pet', payload);
        },
    };

    // ---------- players ----------
    function upsertMember(member: Member): void {
        upsertGuest(world, { id: guestId(member.id), name: member.name, color: colourOf(member.colour) });
    }

    /** Everyone but `keep`, the solo neighbours included. */
    function removePlayers(keep: ReadonlySet<string>): void {
        for (const guest of world.guests.values()) if (!keep.has(guest.id)) removeGuest(world, guest.id);
    }

    function here(members: Member[]): void {
        const first = !everJoined;
        joined = everJoined = true;
        subscribeAttempts = 0;
        showStatus();
        const others = members.filter((m) => m.id !== identity?.id);
        // The solo neighbours step aside for the real thing, and anyone who left while we were away goes too.
        removePlayers(new Set(others.map((m) => guestId(m.id))));
        for (const member of others) upsertMember(member);
        whisperNow = true;
        if (first) {
            const count = others.length;
            world.toast(
                count ? `${count} other ${count === 1 ? 'guest is' : 'guests are'} here` : 'You are the first one here',
            );
        } else void refresh().catch(() => undefined);
    }

    function joining(member: Member): void {
        if (member.id === identity?.id) return;
        upsertMember(member);
        world.toast(`${member.name} wandered in`);
        // They know nothing of where you stand until you say.
        whisperNow = true;
    }

    function moved(data: unknown, metadata?: WhisperMetadata): void {
        if (!isMoveWhisper(data)) return;
        // Reverb stamps who sent a whisper; the id in the payload is only a fallback.
        const sender = metadata?.user_id ?? String(data.id);
        if (sender === String(identity?.id)) return;
        const guest = world.guests.get(guestId(sender));
        if (guest) steerGuest(guest, { x: data.x, z: data.z, ry: data.ry, action: actionOf(data.a) });
    }

    /** A target as a whisper names it: a player by member id, so each screen words it its own way. */
    function wireTarget(target: Targetable): number | string | null {
        if (target.type !== 'guest') return nameOf(target);
        // The solo neighbours are this browser's alone: nobody else could tell who was meant.
        return target.wanders ? null : Number(target.id.slice(GUEST_PREFIX.length));
    }

    /** The target a whisper names, worded for this screen; a player who has left is nobody. */
    function targetName(target: number | string | undefined): string | null {
        if (typeof target === 'string') return clean(target, MAX_TARGET) || null;
        if (target === undefined) return null;
        if (target === identity?.id) return 'you';
        return world.guests.get(guestId(target))?.name ?? null;
    }

    /** Who sent a whisper, as Reverb stamped it, among the players shown here. Never the payload's say-so. */
    function sender(metadata: WhisperMetadata | undefined): Guest | null {
        const id = metadata?.user_id;
        if (id === undefined || id === String(identity?.id)) return null;
        return world.guests.get(guestId(id)) ?? null;
    }

    function heard(data: unknown, metadata?: WhisperMetadata): void {
        const speaker = sender(metadata);
        if (!speaker || !isChatWhisper(data)) return;
        const text = clean(data.t, MAX_CHAT);
        if (text) social.hear(speaker, text);
    }

    function gestured(data: unknown, metadata?: WhisperMetadata): void {
        const actor = sender(metadata);
        if (!actor || !isEmoteWhisper(data) || !isEmote(data.e)) return;
        if (emotesSeen.get(actor.id) === data.n) return;
        emotesSeen.set(actor.id, data.n);
        social.see(actor, data.e, targetName(data.target));
    }

    function patted(data: unknown, metadata?: WhisperMetadata): void {
        const petter = sender(metadata);
        if (!petter || !isPetWhisper(data)) return;
        const animal = world.animals[data.animal] as Animal | undefined;
        if (!animal || petsSeen.get(petter.id) === data.n) return;
        petsSeen.set(petter.id, data.n);
        petFrom(world, animal, petter.g);
    }

    function whisper(): void {
        if (!joined || !channel || !identity) return;
        const motion = motionOf(world.me);
        if (!whisperNow && lastMotion && sameMotion(lastMotion, motion)) return;
        whisperNow = false;
        lastMotion = motion;
        const payload: MoveWhisper = {
            id: identity.id,
            x: round(motion.x, 2),
            z: round(motion.z, 2),
            ry: round(motion.ry, 3),
            a: motion.action,
        };
        channel.whisper('move', payload);
    }

    // ---------- connection ----------
    function subscribe(): void {
        if (!echo) return;
        clearTimeout(retryTimer);
        // Pusher reuses a channel object resubscribed while its auth is in flight, handlers and all.
        channel?.subscription.unbind_all();
        echo.leave('world');
        joined = false;
        channel = echo
            .join('world')
            .here(here)
            .joining(joining)
            .leaving((member: Member) => {
                emotesSeen.delete(guestId(member.id));
                petsSeen.delete(guestId(member.id));
                removeGuest(world, guestId(member.id));
            })
            .listen('PlantPlanted', ({ plant }: { plant: ServerPlant }) => applyPlant(plant, serverNow()))
            .listen('PlantWatered', ({ plant }: { plant: ServerPlant }) => updatePlant(plant, serverNow()))
            .listen('BugReleased', ({ bug }: { bug: ServerBug }) => applyBug(bug, serverNow()))
            .listenForWhisper('move', moved)
            .listenForWhisper('chat', heard)
            .listenForWhisper('emote', gestured)
            .listenForWhisper('pet', patted)
            .error((error: { status?: number } | null) => {
                joined = false;
                showStatus();
                // A 401 means the guest is gone (a reset server): register again, which rejoins. Once only,
                // though: a 401 straight after that is something else, and waits like any other failure.
                if (error?.status === 401 && Date.now() - renewedAt > RENEW_COOLDOWN_MS) {
                    credentials.renew().catch(retrySubscribe);
                } else retrySubscribe();
            });
    }

    function retrySubscribe(): void {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(subscribe, retryDelay(subscribeAttempts++));
    }

    function connect(): void {
        socket = 'connecting';
        showStatus();
        echo = connectEcho(credentials.token);
        if (!echo) {
            socket = 'down';
            showStatus();
            return;
        }
        onSocketState(echo, (state) => {
            socket = state;
            if (state !== 'connected') joined = false;
            // Players seen before the socket dropped are only guesses now; `here` brings them back.
            // The solo neighbours stay: until the first join they are all the company there is.
            if (state === 'down') {
                for (const guest of world.guests.values()) if (!guest.wanders) removeGuest(world, guest.id);
            }
            showStatus();
        });
        subscribe();
        setInterval(whisper, WHISPER_MS);
    }

    async function start(attempt: number): Promise<void> {
        try {
            if (identity) paint(world.me, identity.colour);
            else await credentials.renew();
            await refresh();
        } catch {
            socket = 'down';
            showStatus();
            setTimeout(() => void start(attempt + 1), retryDelay(attempt));
            return;
        }
        world.share = sharing;
        // Seeds planted before the server answered go out now, so they are not this browser's alone.
        for (const plant of world.plants) if (!isShared(plant.id)) sharing.planted(plant, true);
        for (const bug of world.bugs) if (bug.id !== null && !isShared(bug.id)) sharing.released(bug);
        setInterval(() => {
            if (!document.hidden) void refresh().catch(() => undefined);
        }, POLL_MS);
        // A tab coming back catches up at once rather than at the next tick.
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) void refresh().catch(() => undefined);
        });
        connect();
    }

    void start(0);
}
