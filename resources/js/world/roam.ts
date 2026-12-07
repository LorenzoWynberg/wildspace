/**
 * Wandering that every screen works out alike. Where an animal is follows from its seed and the clock alone,
 * so two players who opened the valley at different times see it in the same spot with nothing sent between
 * them. Time is cut into legs: in each the animal rests where the last one left it, then walks to a waypoint
 * picked by hashing its seed with the leg's number.
 */

/** Where an animal roams, and how. */
export interface Roam {
    seed: number;
    /** The middle of its patch; every waypoint is in sight of it, so it is the way round when a path is blocked. */
    homeX: number;
    homeZ: number;
    radius: number;
    speed: number;
    /** Seconds each leg lasts, resting and walking together. */
    leg: number;
    /** Whether the animal may stand here. Only ever the fixed valley, never anything players change. */
    ok: (x: number, z: number) => boolean;
}

/** Where a roaming animal is at one moment. */
export interface Pose {
    x: number;
    z: number;
    /** Facing, in radians about the vertical. */
    heading: number;
    /** Walking pace, or 0 while it rests. */
    speed: number;
}

/** Of each leg, the walking never takes more than this share: there is always a rest in between. */
const MAX_WALK_SHARE = 0.8;
const LINE_STEP = 0.3;
const TRIES = 12;

/** A well-mixed number in [0, 1) from integers: integer arithmetic only, so every browser gets the same one. */
function hash01(a: number, b: number, c: number): number {
    let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b ^ 0xc2b2ae35, 0x27d4eb2f) ^ Math.imul(c, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

function clearLine(r: Roam, ax: number, az: number, bx: number, bz: number): boolean {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / LINE_STEP);
    for (let i = 1; i < steps; i++) {
        const k = i / steps;
        if (!r.ok(ax + (bx - ax) * k, az + (bz - az) * k)) return false;
    }
    return true;
}

/** Leg `k`'s waypoint: somewhere in the patch the animal can stand and can see home from, or home itself. */
function waypoint(r: Roam, k: number): [number, number] {
    for (let j = 0; j < TRIES; j++) {
        const dx = (hash01(r.seed, k, 2 * j) * 2 - 1) * r.radius;
        const dz = (hash01(r.seed, k, 2 * j + 1) * 2 - 1) * r.radius;
        if (dx * dx + dz * dz > r.radius * r.radius) continue;
        const x = r.homeX + dx;
        const z = r.homeZ + dz;
        if (r.ok(x, z) && clearLine(r, r.homeX, r.homeZ, x, z)) return [x, z];
    }
    return [r.homeX, r.homeZ];
}

/** Each roam's recent routes: every frame asks for the same two again, and each costs many checks. */
const remembered = new WeakMap<Roam, Map<number, [number, number][]>>();
const REMEMBER = 8;

function route(r: Roam, k: number): [number, number][] {
    let known = remembered.get(r);
    if (!known) remembered.set(r, (known = new Map()));
    let points = known.get(k);
    if (!points) {
        if (known.size >= REMEMBER) known.clear();
        points = plan(r, k);
        known.set(k, points);
    }
    return points;
}

/** The points leg `k` walks through: straight to its waypoint, or by way of home when something is in the way. */
function plan(r: Roam, k: number): [number, number][] {
    const [ax, az] = waypoint(r, k - 1);
    const [bx, bz] = waypoint(r, k);
    if (clearLine(r, ax, az, bx, bz))
        return [
            [ax, az],
            [bx, bz],
        ];
    return [
        [ax, az],
        [r.homeX, r.homeZ],
        [bx, bz],
    ];
}

function length(points: [number, number][]): number {
    let total = 0;
    for (let i = 1; i < points.length; i++)
        total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    return total;
}

/** The way the last stretch of a route faces, so an animal resting at the end of it still looks where it went. */
function arrivalHeading(points: [number, number][], fallback: number): number {
    for (let i = points.length - 1; i > 0; i--) {
        const dx = points[i][0] - points[i - 1][0];
        const dz = points[i][1] - points[i - 1][1];
        if (dx * dx + dz * dz > 1e-6) return Math.atan2(dx, dz);
    }
    return fallback;
}

/** Where a roaming animal is at `seconds` on the shared clock. */
export function roamAt(r: Roam, seconds: number): Pose {
    const k = Math.floor(seconds / r.leg);
    const into = seconds - k * r.leg;
    const points = route(r, k);
    const distance = length(points);
    const speed = Math.max(r.speed, distance / (r.leg * MAX_WALK_SHARE));
    const walking = distance / speed;
    // The rest comes first, its length the leg's own, so a pen of animals never sets off in step.
    const start = hash01(r.seed, k, 101) * (r.leg - walking);
    const resting = arrivalHeading(route(r, k - 1), hash01(r.seed, k, 103) * Math.PI * 2);
    if (into <= start || distance === 0) return { x: points[0][0], z: points[0][1], heading: resting, speed: 0 };
    let travelled = Math.min(distance, (into - start) * speed);
    const moving = travelled < distance;
    for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1];
        const [bx, bz] = points[i];
        const stretch = Math.hypot(bx - ax, bz - az);
        if (travelled <= stretch || i === points.length - 1) {
            const f = stretch > 0 ? Math.min(1, travelled / stretch) : 1;
            return {
                x: ax + (bx - ax) * f,
                z: az + (bz - az) * f,
                heading: stretch > 0 ? Math.atan2(bx - ax, bz - az) : arrivalHeading(points, resting),
                speed: moving ? speed : 0,
            };
        }
        travelled -= stretch;
    }
    return { x: points[0][0], z: points[0][1], heading: resting, speed: 0 };
}
