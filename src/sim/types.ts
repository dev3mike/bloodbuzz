import type { Vector3 } from 'three';
import type { Thrill } from './tuning';

export type HostId = 'grandpa' | 'teen' | 'dad' | 'mom' | 'dog' | 'cat';
export type Zone = 'eyelid' | 'ear' | 'nose' | 'face' | 'neck' | 'hand' | 'arm' | 'leg' | 'foot' | 'body';

/** Input for one step. Look is in radians, with sensitivity applied. */
export interface Input {
  moveX: number;
  moveY: number;
  moveZ: number;
  lookX: number;
  lookY: number;
  /** Press to bite, or to sip while feeding. Hold to fly forward. */
  drink: boolean;
  dash: boolean;
  /** Direction of a spot the player tapped, from the eye. */
  tap: Vector3 | null;
}
export const idleInput = (): Input => ({
  moveX: 0,
  moveY: 0,
  moveZ: 0,
  lookX: 0,
  lookY: 0,
  drink: false,
  dash: false,
  tap: null,
});

/** A spot on a body, stored so it can be found again after the body moves. */
export interface Anchor {
  host: HostId;
  tri: number;
  u: number;
  v: number;
}

export interface SkinHit {
  anchor: Anchor;
  point: Vector3;
  normal: Vector3;
  distance: number;
  zone: Zone;
}

/** What a host's body should do this step. Set by the rules, carried out by the body. */
export interface HostPose {
  mood: Mood;
  suspicion: number;
  /** Where the host is looking for the insect. */
  attention: Vector3;
  asleep: boolean;
  strike: StrikePose | null;
}
export interface StrikePose {
  target: Vector3;
  normal: Vector3;
  time: number;
  warn: number;
  white: number;
}

export type Mood = 'relaxed' | 'suspicious' | 'striking' | 'searching' | 'settling';

/** Body of a person or animal. Implemented by the real models and by test fakes. */
export interface HostBody {
  readonly id: HostId;
  update(dt: number, pose: HostPose): void;
  head(out: Vector3): Vector3;
  /** Distance from a point to the body, or Infinity when it is further than `limit`. */
  distance(p: Vector3, limit: number): number;
  /** Nearest bitable skin the insect is facing. */
  aim(p: Vector3, dir: Vector3, reach: number): SkinHit | null;
  resolve(a: Anchor, point: Vector3, normal: Vector3): void;
  /** Push a sphere out of the body. Returns true when it touched. */
  collide(p: Vector3, radius: number): boolean;
  canReach(p: Vector3): boolean;
  /** Centre of the hand or paw that is striking. */
  striker(out: Vector3): Vector3;
  /** Moves the whole body. Only the cat can. */
  moveTo?(place: Place): void;
}

export interface Place {
  pos: Vector3;
  /** Turn about the vertical axis, in radians. */
  turn: number;
}

export interface World {
  readonly hosts: readonly HostBody[];
  readonly entry: Vector3;
  readonly entryYaw: number;
  readonly exit: Vector3;
  readonly exitNormal: Vector3;
  readonly exitRadius: number;
  readonly zapper: Vector3;
  /** Nozzle of the bug spray machine. */
  readonly sprayer: Vector3;
  /** Hub of the fan, and the middle of its swing. */
  readonly fan: Place;
  /** Places to hover over water. */
  readonly pools: readonly Vector3[];
  /** Places where the cat can sit. The first is its home. */
  readonly perches: readonly Place[];
  /** Distance to the nearest solid surface, capped at `limit`. */
  clearance(p: Vector3, limit: number): number;
  collide(p: Vector3, radius: number): boolean;
  /** Distance to the first solid surface along a line, capped at `limit`. */
  trace(p: Vector3, dir: Vector3, limit: number): number;
}

export type Cause = 'swat' | 'zap' | 'cat' | 'spray' | 'fan' | 'late' | 'hunger';
export type SimEvent =
  | { type: 'entered' }
  | { type: 'landed'; host: HostId; zone: Zone }
  | { type: 'pierced'; host: HostId }
  | { type: 'pulse'; host: HostId }
  | { type: 'rhythm'; streak: number; bonus: number }
  | { type: 'offbeat' }
  | { type: 'takeoff'; host: HostId; zone: Zone; gained: number; first: boolean }
  | { type: 'shrugged'; host: HostId }
  | { type: 'warning'; host: HostId; striker: HostId; warn: number }
  | { type: 'white'; striker: HostId }
  | { type: 'slap'; striker: HostId; point: Vector3; hit: boolean }
  | { type: 'wing'; bonus: number }
  | { type: 'mood'; host: HostId; mood: Mood }
  | { type: 'thrill'; kind: Thrill; chain: number; points: number }
  | { type: 'dash' }
  | { type: 'bump'; speed: number }
  | { type: 'stage'; stage: number }
  | { type: 'enough' }
  | { type: 'notyet'; need: number }
  | { type: 'tasted'; host: HostId; left: number }
  | { type: 'served'; left: number }
  | { type: 'laid'; pool: number; left: number }
  | { type: 'dry'; need: number }
  | { type: 'stir'; host: HostId }
  | { type: 'woke'; host: HostId }
  | { type: 'dozed' }
  | { type: 'beep' }
  | { type: 'spray' }
  | { type: 'prowl'; point: Vector3; near: boolean }
  | { type: 'hurry'; left: number }
  | { type: 'hour'; hour: number }
  | { type: 'sneeze' }
  | { type: 'died'; cause: Cause; lives: number }
  | { type: 'respawn' }
  | { type: 'won' }
  | { type: 'lost' };
