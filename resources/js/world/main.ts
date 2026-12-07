import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/nunito/500.css';
import '@fontsource/nunito/700.css';
import './world.css';

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { animateAnimal, nearestAnimal, pet, populateAnimals, updateAnimals } from './animals';
import { buildFireflies, releaseBug, seedBugs, updateBugs } from './bugs';
import { act } from './critter';
import { updateEffects } from './effects';
import { type Guest, NEIGHBOURS, updateGuests, upsertGuest } from './guests';
import { bindInput } from './input';
import { buildLandscape, type Zone, zoneAt } from './landscape';
import { createPlayer, jump, movePlayer } from './player';
import { animateTrees, growPlants, nearestTree, plantSeed, shakeTree } from './plants';
import { buildClouds, buildStars, createDaylight, DAY_SECONDS, phaseName } from './sky';
import { createSocial } from './social/social';
import { createTargeting } from './targeting';
import { bindTouch, type ButtonAction, coarsePointer } from './touch';
import { buildIsland, createRandom } from './terrain';
import { createBadge, createIntro, createToaster, overlay, placeTag } from './ui';
import type { Stage, Targetable, World } from './world';

const ui = overlay();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
// A phone draws fewer pixels and a smaller shadow map, so it keeps up.
renderer.setPixelRatio(Math.min(devicePixelRatio, coarsePointer ? 1.5 : 2));
ui.world.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const fog = new THREE.Fog(0xd7eef5, 90, 190);
scene.fog = fog;
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, {
    enableDamping: true,
    minDistance: 7,
    maxDistance: 100,
    minPolarAngle: 0.35,
    maxPolarAngle: 1.2,
    enablePan: false,
});
// Left click selects; the right button orbits the camera, the wheel zooms.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
// A right-drag or a finger on the valley: the camera is yours, and doesn't swing back behind you meanwhile.
let orbiting = false;
controls.addEventListener('start', () => (orbiting = true));
controls.addEventListener('end', () => (orbiting = false));

// Build order is layout: every pass below draws from the same seeded generator in turn.
const rand = createRandom(7);
const { water } = buildIsland(scene);
const land = buildLandscape(scene, rand);
const clouds = buildClouds(scene, rand);
const stage: Stage = { scene, rand, land, entities: new WeakMap<THREE.Object3D, Targetable>() };
const guests = new Map<string, Guest>();
// Solo play until the shared world answers: then real players take the neighbours' places.
for (const neighbour of NEIGHBOURS) upsertGuest({ ...stage, guests }, neighbour);
const me = createPlayer(scene);
camera.position.set(me.g.position.x + 6, me.g.position.y + 13, me.g.position.z + 11);
controls.target.copy(me.g.position).setY(me.g.position.y + 0.6);
const { animals, dog } = populateAnimals(stage);
const bugs = seedBugs(stage, land.flowerSpots);
const fireflies = buildFireflies(stage);
const stars = buildStars(scene, rand);
const toaster = createToaster(ui.toast);
const toggleIntro = createIntro(ui.intro, ui.introToggle, coarsePointer);

const world: World = {
    ...stage,
    me,
    dog,
    guests,
    animals,
    plants: [],
    bugs,
    leaves: [],
    floaters: [],
    drops: [],
    planted: 0,
    jar: [],
    caught: new Set(),
    elapsed: 0,
    clockOffset: 0,
    night: 0,
    toast: (message) => toaster.show(message),
    share: null,
};

// ---------- time of day ----------
const daylight = createDaylight(scene, ui.world, fog, coarsePointer ? 1024 : 2048);
let dayT = 0.38;
let playing = !reduceMotion;

function applyTime(t: number): void {
    world.night = daylight.apply(t);
    fireflies.material.opacity = world.night;
    stars.opacity = world.night * 0.9;
    const phase = phaseName(t);
    if (ui.phase.textContent !== phase) ui.phase.textContent = phase;
}

function setPlaying(value: boolean): void {
    playing = value;
    ui.play.textContent = value ? 'Pause time' : 'Play time';
    ui.play.setAttribute('aria-pressed', String(value));
}

ui.time.addEventListener('input', () => {
    dayT = Number(ui.time.value) / 1000;
    applyTime(dayT);
});
ui.play.addEventListener('click', () => setPlaying(!playing));
setPlaying(playing);
applyTime(dayT);

// ---------- actions ----------
const targeting = createTargeting(world, ui);
const social = createSocial(world, ui, targeting);
const INTERACT_RADIUS = { animal: 1.9, tree: 2.6 } as const;

function plant(): void {
    const message = plantSeed(world);
    if (message) world.toast(message);
    ui.planted.textContent = String(world.planted);
}

function release(): void {
    world.toast(releaseBug(world));
}

/** The jar fills from a right-click and empties from here or when the shared world turns a bug away. */
function updateJar(): void {
    const count = String(world.jar.length);
    if (ui.jar.textContent === count) return;
    ui.jar.textContent = count;
    ui.bugs.disabled = world.jar.length === 0;
    touch.setJar(world.jar.length);
}

/** Who is at your feet, or failing that the tree you're standing under: what F reaches. */
function nearby() {
    const animal = nearestAnimal(world, INTERACT_RADIUS.animal);
    return { animal, tree: animal ? null : nearestTree(world, INTERACT_RADIUS.tree) };
}

/** F: pet whoever is at your feet, otherwise shake the tree you're standing under. */
function interact(): void {
    const { animal, tree } = nearby();
    if (animal) {
        act(me, 'pet');
        world.toast(pet(world, animal));
        return;
    }
    world.toast(tree ? shakeTree(world, tree) : 'Walk up to a tree first');
}

/** The touch action button: the selection when it's in reach, else what F reaches, else the selection from afar. */
function buttonAction({ animal, tree }: ReturnType<typeof nearby>): (ButtonAction & { run(): void }) | null {
    const offer = targeting.offer();
    if (offer?.near) return { verb: offer.verb, ready: true, run: () => targeting.engage() };
    if (animal ?? tree) return { verb: animal ? 'Pet' : 'Shake', ready: true, run: interact };
    return offer && { verb: offer.verb, ready: false, run: () => targeting.engage() };
}

ui.plant.addEventListener('click', plant);
ui.bugs.addEventListener('click', release);
ui.interact.addEventListener('click', interact);

/** Where to look around a tap, in pixels: a fingertip covers more than the one pixel a mouse points at. */
const TAP_OFFSETS = [
    [0, 0],
    [12, 0],
    [-12, 0],
    [0, 12],
    [0, -12],
    [9, 9],
    [-9, 9],
    [9, -9],
    [-9, -9],
] as const;
function pickUnderFinger(x: number, y: number): Targetable | null {
    for (const [dx, dy] of TAP_OFFSETS) {
        const entity = targeting.pick(x + dx, y + dy, camera, renderer.domElement);
        if (entity) return entity;
    }
    return null;
}

const held = bindInput(renderer.domElement, {
    plant,
    releaseBug: release,
    interact,
    jump: () => jump(me),
    cycleTarget: () => targeting.cycle(),
    clearTarget: () => targeting.clear(),
    toggleIntro,
    openChat: (text) => social.open(text),
    click(x, y, button) {
        const entity = button === 'tap' ? pickUnderFinger(x, y) : targeting.pick(x, y, camera, renderer.domElement);
        // A tap on open ground lets go of the selection; a click there leaves it be.
        if (!entity) {
            if (button === 'tap') targeting.clear();
            return;
        }
        if (entity !== targeting.current) targeting.set(entity);
        if (button === 'right') targeting.engage();
    },
});

const touch = bindTouch(ui, held, {
    act: () => buttonAction(nearby())?.run(),
    jump: () => jump(me),
    plant,
    releaseBug: release,
    chat: () => social.open(),
    emote: (name) => social.emote(name),
});

// ---------- loop ----------
// The canvas fills the window, so its rectangle only changes on resize; reading it every frame forces a layout.
let rect = renderer.domElement.getBoundingClientRect();
function resize(): void {
    const w = ui.world.clientWidth;
    const h = ui.world.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    rect = renderer.domElement.getBoundingClientRect();
}
new ResizeObserver(resize).observe(ui.world);
resize();

const ZONE_GREETINGS: Partial<Record<Zone, string>> = {
    'Wild Grass': 'Wild Grass: tall, golden and quiet',
    Farm: 'The farm: say hello to the cows, pigs, sheep and llamas',
};
let zone: Zone | null = null;

function updateZone(): void {
    const next = zoneAt(land.pen, me.g.position.x, me.g.position.z);
    if (next === zone) return;
    // No greeting for the zone you start in.
    const greeting = ZONE_GREETINGS[next];
    if (greeting && zone) world.toast(greeting);
    zone = next;
    ui.zone.textContent = next;
}

function updateInteractButton(): void {
    const near = nearby();
    const { animal, tree } = near;
    let label = 'Pet / shake';
    if (animal) label = animal === dog ? 'Pet Biscuit' : `Pet the ${animal.kind}`;
    else if (tree) label = 'Shake tree';
    if (ui.interactLabel.textContent !== label) ui.interactLabel.textContent = label;
    const ready = Boolean(animal ?? tree);
    ui.interact.disabled = !ready;
    ui.interact.classList.toggle('ready', ready);
    if (touch.active) touch.setAction(buttonAction(near));
}

/** Seconds of walking forward before the camera swings back behind you, and how quickly it swings. */
const FOLLOW_AFTER = 0.5;
const FOLLOW_RATE = 6;
const UP = new THREE.Vector3(0, 1, 0);
const offset = new THREE.Vector3();
let advancingFor = 0;

/** After you've looked around, walking on swings the camera back behind you; pitch and zoom stay as you left them. */
function followBehind(advancing: boolean, dt: number): void {
    advancingFor = advancing && !orbiting ? advancingFor + dt : 0;
    if (advancingFor < FOLLOW_AFTER) return;
    offset.copy(camera.position).sub(controls.target);
    const behind = me.g.rotation.y + Math.PI;
    const yaw = Math.atan2(offset.x, offset.z);
    const gap = Math.atan2(Math.sin(behind - yaw), Math.cos(behind - yaw));
    offset.applyAxisAngle(UP, gap * (1 - Math.exp(-FOLLOW_RATE * dt)));
    camera.position.copy(controls.target).add(offset);
}

const timer = new THREE.Timer();
timer.connect(document);
const previous = new THREE.Vector3();
const moved = new THREE.Vector3();

renderer.setAnimationLoop((time: number) => {
    timer.update(time);
    // Clamped both ways: a long hidden tab would teleport everyone, and the first frame can come out negative.
    const dt = Math.min(Math.max(timer.getDelta(), 0), 0.05);
    const now = Date.now();
    world.elapsed += dt;
    if (playing) {
        dayT = (dayT + dt / DAY_SECONDS) % 1;
        ui.time.value = String(Math.round(dayT * 1000));
        applyTime(dayT);
    }
    water.position.y = Math.sin(world.elapsed * 0.7) * 0.03;
    clouds.rotation.y += dt * 0.012;

    previous.copy(me.g.position);
    const advancing = movePlayer(me, land.solids, held, dt, camera, controls.target);
    updateAnimals(world, dt, now);
    for (const a of animals) animateAnimal(world, a, dt);
    targeting.update(now);
    updateEffects(world, dt);
    updateZone();

    // The camera rides along with you, easing up and down as you climb and jump.
    moved.copy(me.g.position).sub(previous);
    camera.position.add(moved);
    controls.target.add(moved);
    controls.target.y += (me.g.position.y + 0.6 - controls.target.y) * Math.min(1, dt * 5);
    followBehind(advancing, dt);

    updateGuests(world, dt, camera, rect);
    placeTag(me.tag, me.g.position, 1.55, camera, rect);
    if (dog.tag) placeTag(dog.tag, dog.g.position, 0.95, camera, rect);
    social.update(dt, camera, rect);
    updateInteractButton();
    updateJar();

    animateTrees(world, dt, camera);
    updateBugs(world, dt);
    fireflies.update(world.elapsed);
    growPlants(world, now);
    toaster.update(dt);
    controls.update();
    renderer.render(scene, camera);
});

ui.loading.style.opacity = '0';
setTimeout(() => ui.loading.remove(), 700);

// The valley is playable before the server answers: the shared world joins in the background.
const badge = createBadge(ui.net);
import('./net/sync').then(
    ({ joinSharedWorld }) => joinSharedWorld(world, badge, social),
    () => badge.set('offline'),
);
