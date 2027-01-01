import { Vector3 } from 'three';
import type { Light } from '../sim/levels';
import { WINDOW, layout, v3 } from './room';

/** Direction of the morning sun. Matches art/blender/room.py. */
export const SUN = new Vector3(0.4, -0.62, -3.3).normalize();

export interface Mood {
  /** Lamps and lampshades, 0 or 1. */
  lamps: number;
  /** Daylight outside and in the dust, 0 or 1. */
  day: number;
  /** Brightness of an unlit lampshade. */
  shade: number;
  /** Multiplies the light of the television and the zapper. */
  tv: number;
  zapper: number;
  /** The light that casts shadows on people: a lamp, the moon or the sun. */
  key: {
    pos: Vector3;
    at: Vector3;
    color: [number, number, number];
    candela: number;
    angle: number;
    soft: number;
    near: number;
    far: number;
  };
  /** Light on the insect's own legs. */
  legs: { color: number; power: number };
  /** Colour of bug spray in this light. */
  mist: [number, number, number];
  exposure: number;
  /** White balance. */
  tint: [number, number, number];
}

const lamp = layout.lights.lamp;
export const MOODS: Record<Light, Mood> = {
  evening: {
    lamps: 1,
    day: 0,
    shade: 0,
    tv: 1,
    zapper: 1,
    key: {
      pos: v3(lamp.pos),
      at: new Vector3(-1.72, 0.98, -0.02),
      color: lamp.color as [number, number, number],
      candela: (lamp.watts / (4 * Math.PI)) * 1.15,
      angle: 1.12,
      soft: 0.5,
      near: 0.12,
      far: 6,
    },
    legs: { color: 0xffc48a, power: 1.6 },
    mist: [0.62, 0.52, 0.36],
    exposure: 1.3,
    tint: [0.94, 1.01, 1.08],
  },
  night: {
    lamps: 0,
    day: 0,
    shade: 0.05,
    tv: 1.5,
    zapper: 1.4,
    key: {
      pos: WINDOW.clone().add(new Vector3(-0.6, 1.3, 2)),
      at: new Vector3(-0.9, 0.5, -0.4),
      color: [0.34, 0.5, 1],
      candela: 16,
      angle: 0.3,
      soft: 0.4,
      near: 1,
      far: 8,
    },
    legs: { color: 0x7f9cff, power: 0.9 },
    mist: [0.1, 0.13, 0.2],
    exposure: 0.8,
    tint: [0.5, 0.78, 1.3],
  },
  morning: {
    lamps: 0,
    day: 1,
    shade: 0.6,
    tv: 0.6,
    zapper: 0.5,
    key: {
      pos: WINDOW.clone().addScaledVector(SUN, -6),
      at: WINDOW.clone().addScaledVector(SUN, 3),
      color: [1, 0.78, 0.52],
      candela: 13 * 9 ** 2,
      angle: 0.11,
      soft: 0.2,
      near: 5,
      far: 13,
    },
    legs: { color: 0xffdcb0, power: 2 },
    mist: [0.85, 0.82, 0.74],
    exposure: 1,
    tint: [0.94, 1.01, 1.08],
  },
};
