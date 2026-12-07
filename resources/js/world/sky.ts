import * as THREE from 'three';

import { std } from './materials';
import { type Random, smooth } from './terrain';

/** Seconds for one full day while time is playing. */
export const DAY_SECONDS = 150;

/**
 * The prototype was tuned in three's legacy lighting mode (off by default since r155, removed
 * in r165), which scaled hemisphere and directional light by π behind the scenes. Scaling here
 * keeps its look.
 */
const LEGACY_LIGHT = Math.PI;

export function buildClouds(scene: THREE.Scene, rand: Random): THREE.Group {
    const clouds = new THREE.Group();
    scene.add(clouds);
    const material = std(0xffffff, { roughness: 1, transparent: true, opacity: 0.95 });
    for (let n = 0; n < 7; n++) {
        const cloud = new THREE.Group();
        const a = (n / 7) * 6.28;
        const r = 20 + rand() * 12;
        for (let k = 0; k < 4; k++) {
            const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1.2 + rand() * 1.1, 1), material);
            const py = rand() * 0.6;
            puff.position.set(k * 1.5 - 2.2, py, (rand() - 0.5) * 1.4);
            puff.scale.y = 0.7;
            puff.castShadow = true;
            cloud.add(puff);
        }
        cloud.scale.setScalar(0.75);
        const cy = 17 + rand() * 4;
        cloud.position.set(Math.cos(a) * r, cy, Math.sin(a) * r);
        cloud.rotation.y = rand() * 6;
        clouds.add(cloud);
    }
    return clouds;
}

export function buildStars(scene: THREE.Scene, rand: Random): THREE.PointsMaterial {
    const positions: number[] = [];
    for (let i = 0; i < 700; i++) {
        const u = rand() * 6.28;
        const v = Math.acos(rand());
        const r = 220;
        positions.push(Math.sin(v) * Math.cos(u) * r, Math.cos(v) * r * 0.9 + 10, Math.sin(v) * Math.sin(u) * r);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
        size: 1.1,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        fog: false,
        depthWrite: false,
    });
    scene.add(new THREE.Points(geometry, material));
    return material;
}

const C = (hex: number): THREE.Color => new THREE.Color(hex);
type Gradient = [THREE.Color, THREE.Color];
const SKY: Record<'day' | 'dusk' | 'night', Gradient> = {
    day: [C(0x6fbbe3), C(0xd5eef6)],
    dusk: [C(0x6c74b4), C(0xf7b98d)],
    night: [C(0x070b1d), C(0x1d2850)],
};
const SUN_LOW = C(0xff9f68);
const SUN_HIGH = C(0xfff2dc);
const MOON = C(0x9db4ff);
const HEMI_NIGHT = C(0x8aa0ff);
const HEMI_DAY = C(0xdff4ff);

const mix = (a: Gradient, b: Gradient, t: number): Gradient => [a[0].clone().lerp(b[0], t), a[1].clone().lerp(b[1], t)];

export function phaseName(t: number): string {
    if (t < 0.2) return 'Night';
    if (t < 0.3) return 'Sunrise';
    if (t < 0.44) return 'Morning';
    if (t < 0.58) return 'Midday';
    if (t < 0.7) return 'Afternoon';
    if (t < 0.8) return 'Sunset';
    return 'Night';
}

export interface Daylight {
    /** Sets the time of day (0 and 1 are midnight) and returns how dark it is, from 0 to 1. */
    apply(t: number): number;
}

/** The sun, the sky dome behind the canvas and the fog, all driven by the time of day. */
export function createDaylight(
    scene: THREE.Scene,
    backdrop: HTMLElement,
    fog: THREE.Fog,
    shadowSize: number,
): Daylight {
    const hemi = new THREE.HemisphereLight(0xdff4ff, 0x5d7f45, 0.7 * LEGACY_LIGHT);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff2dc, 1.7 * LEGACY_LIGHT);
    sun.castShadow = true;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 160 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    scene.add(sun, sun.target);

    return {
        apply(t) {
            const th = t * Math.PI * 2;
            const e = -Math.cos(th);
            const night = smooth(0.04, -0.16, e);
            let sky: Gradient;
            if (e > 0.25) sky = SKY.day;
            else if (e > 0) sky = mix(SKY.dusk, SKY.day, e / 0.25);
            else if (e > -0.2) sky = mix(SKY.night, SKY.dusk, (e + 0.2) / 0.2);
            else sky = SKY.night;
            backdrop.style.background = `linear-gradient(#${sky[0].getHexString()}, #${sky[1].getHexString()} 70%)`;
            fog.color.copy(sky[1]);

            const p = new THREE.Vector3(-Math.sin(th) * 45, -Math.cos(th) * 45, 18);
            if (e > -0.05) {
                sun.position.copy(p);
                sun.intensity = 1.8 * LEGACY_LIGHT * smooth(-0.05, 0.3, e);
                sun.color.copy(SUN_LOW).lerp(SUN_HIGH, smooth(0, 0.45, e));
            } else {
                // After dusk the same light becomes a cool moon on the opposite side of the sky.
                sun.position.copy(p.negate());
                sun.position.z = -18;
                sun.intensity = 0.45 * LEGACY_LIGHT * night;
                sun.color.copy(MOON);
            }
            hemi.intensity = (0.28 + 0.5 * (1 - night)) * LEGACY_LIGHT;
            hemi.color.copy(HEMI_NIGHT).lerp(HEMI_DAY, 1 - night);
            return night;
        },
    };
}
