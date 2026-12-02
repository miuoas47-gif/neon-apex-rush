// Neon Apex Rush — deterministic demo-race simulator (entrypoint).
// Runs with no arguments under Node 22 (`node main.ts`), exits 0, and writes
// out/race-report.json. The simulation is fully deterministic: fixed seed,
// fixed timestep, no clock, no network, no file input beyond this file.
// It simulates the same Apex Circuit and the same car physics as the
// playable game in index.html, with four autopilot drivers over 3 laps.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DT = 1 / 60; // fixed timestep, seconds
const LAPS = 3;
const SEED = 1337;

// --- deterministic RNG (mulberry32) ---------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Apex Circuit: closed Catmull-Rom loop ---------------------------------
// Control points (world units; the circuit is ~2400 x 1500). The loop mixes
// a long start straight, a hairpin, fast sweepers and a tight chicane.
const CONTROL: Array<[number, number]> = [
  [300, 1150],
  [300, 700],
  [450, 380],
  [800, 250],
  [1250, 230],
  [1650, 260],
  [1980, 420],
  [2120, 750],
  [2000, 1080],
  [1750, 1260],
  [1350, 1300],
  [1050, 1180],
  [900, 950],
  [700, 900],
  [480, 1000],
];

const ROAD_HALF = 105; // half width of the asphalt
const SAMPLES = 720; // centreline samples around the loop

type Pt = { x: number; y: number };

function catmullRom(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function buildCentreline(): { pts: Pt[]; cum: number[]; total: number } {
  const pts: Pt[] = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = { x: CONTROL[(i - 1 + n) % n][0], y: CONTROL[(i - 1 + n) % n][1] };
    const p1 = { x: CONTROL[i][0], y: CONTROL[i][1] };
    const p2 = { x: CONTROL[(i + 1) % n][0], y: CONTROL[(i + 1) % n][1] };
    const p3 = { x: CONTROL[(i + 2) % n][0], y: CONTROL[(i + 2) % n][1] };
    const per = Math.floor(SAMPLES / n);
    for (let j = 0; j < per; j++) pts.push(catmullRom(p0, p1, p2, p3, j / per));
  }
  const cum: number[] = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return { pts, cum, total: cum[pts.length] };
}

const TRACK = buildCentreline();

function nearestIndex(x: number, y: number, hint: number): number {
  // Local search around the last known index; the track is a simple loop so
  // a ±40 window is plenty at 60 Hz.
  let best = hint;
  let bestD = Infinity;
  for (let k = -40; k <= 40; k++) {
    const i = (((hint + k) % TRACK.pts.length) + TRACK.pts.length) % TRACK.pts.length;
    const p = TRACK.pts[i];
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function offTrack(x: number, y: number, idx: number): boolean {
  const p = TRACK.pts[idx];
  return Math.hypot(p.x - x, p.y - y) > ROAD_HALF + 14;
}

// --- car physics (shared constants with index.html) ------------------------
const ACCEL = 520; // units / s^2
const BRAKE = 950;
const MAX_SPEED = 640;
const MAX_REVERSE = 170;
const STEER_RATE = 2.7; // rad / s at full lock
const DRAG = 0.32; // per-second speed loss factor at full speed
const GRASS_FACTOR = 0.45; // speed retained while off the asphalt

type Car = {
  name: string;
  color: string;
  skill: number; // 0..1, scales target speed and steering precision
  x: number;
  y: number;
  angle: number;
  speed: number;
  idx: number; // nearest centreline sample
  lap: number;
  progress: number; // distance along the loop this lap
  lapStart: number; // race time when the current lap began
  started: boolean; // has crossed the start line since the green light
  lapTimes: number[];
  finished: boolean;
  finishTime: number;
  offTrackSteps: number;
};

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function makeCars(rng: () => number): Car[] {
  const defs = [
    { name: "You (autopilot demo)", color: "#22d3ee", skill: 1.0 },
    { name: "Vex", color: "#f472b6", skill: 0.985 },
    { name: "Orion", color: "#fbbf24", skill: 0.965 },
    { name: "Juno", color: "#a3e635", skill: 0.94 },
  ];
  // Staggered grid just behind the start line (sample 0), two by two.
  return defs.map((d, i) => {
    const back = 46 + Math.floor(i / 2) * 52;
    const side = i % 2 === 0 ? -52 : 52;
    const p0 = TRACK.pts[0];
    const p1 = TRACK.pts[1];
    const dir = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const nx = -Math.sin(dir);
    const ny = Math.cos(dir);
    // Walk backwards along the centreline for the grid slot.
    let idx = TRACK.pts.length - Math.round(back / (TRACK.total / TRACK.pts.length));
    idx = ((idx % TRACK.pts.length) + TRACK.pts.length) % TRACK.pts.length;
    const p = TRACK.pts[idx];
    return {
      name: d.name,
      color: d.color,
      skill: d.skill,
      x: p.x + nx * side,
      y: p.y + ny * side,
      angle: dir,
      speed: 0,
      idx,
      lap: 1,
      progress: 0,
      lapStart: 0,
      started: false,
      lapTimes: [],
      finished: false,
      finishTime: 0,
      offTrackSteps: 0,
    };
  });
}

function stepCar(car: Car, time: number, rng: () => number): void {
  if (car.finished) return;
  // Autopilot: steer toward a lookahead point on the centreline, with a
  // per-driver lateral offset and a small skill-scaled wobble.
  const look = (car.idx + Math.round(26 + 18 * car.skill)) % TRACK.pts.length;
  const target = TRACK.pts[look];
  const lateral = (car.skill - 0.97) * 260; // faster drivers hug the inside
  const pA = TRACK.pts[car.idx];
  const pB = TRACK.pts[(car.idx + 1) % TRACK.pts.length];
  const segAng = Math.atan2(pB.y - pA.y, pB.x - pA.x);
  const tx = target.x + -Math.sin(segAng) * lateral;
  const ty = target.y + Math.cos(segAng) * lateral;
  const want = Math.atan2(ty - car.y, tx - car.x);
  const diff = angleDiff(want, car.angle);
  const steer = Math.max(-1, Math.min(1, diff * 2.2));
  // Target speed: slower through tight corners (large heading change ahead).
  const ahead = TRACK.pts[(car.idx + 14) % TRACK.pts.length];
  const ahead2 = TRACK.pts[(car.idx + 30) % TRACK.pts.length];
  const a1 = Math.atan2(ahead.y - pA.y, ahead.x - pA.x);
  const a2 = Math.atan2(ahead2.y - ahead.y, ahead2.x - ahead.x);
  const corner = Math.abs(angleDiff(a2, a1));
  const targetSpeed = MAX_SPEED * car.skill * (1 - Math.min(0.55, corner * 1.15));
  const throttle = car.speed < targetSpeed ? 1 : 0;
  const braking = car.speed > targetSpeed + 40 ? 1 : 0;

  const grass = offTrack(car.x, car.y, car.idx);
  if (grass) car.offTrackSteps++;
  const grip = grass ? GRASS_FACTOR : 1;

  if (throttle) car.speed += ACCEL * grip * DT;
  if (braking) car.speed -= BRAKE * DT;
  car.speed -= car.speed * DRAG * DT * (car.speed / MAX_SPEED);
  if (car.speed > MAX_SPEED * grip) car.speed = MAX_SPEED * grip;
  if (car.speed < 0) car.speed = 0;

  const steerAuthority = Math.min(1, Math.abs(car.speed) / 180);
  car.angle += steer * STEER_RATE * steerAuthority * DT * (car.speed >= 0 ? 1 : -1);
  car.x += Math.cos(car.angle) * car.speed * DT;
  car.y += Math.sin(car.angle) * car.speed * DT;

  const prevIdx = car.idx;
  car.idx = nearestIndex(car.x, car.y, car.idx);
  // Lap detection: wrapped past the start sample. The first crossing (from
  // the grid slots behind the line) starts lap 1 timing; later crossings
  // close a lap.
  if (prevIdx > TRACK.pts.length - 60 && car.idx < 60) {
    if (!car.started) {
      car.started = true;
      car.lapStart = time;
    } else {
      car.lapTimes.push(time - car.lapStart);
      car.lapStart = time;
      car.lap++;
      if (car.lap > LAPS) {
        car.finished = true;
        car.finishTime = time;
      }
    }
  }
}

// --- race loop ---------------------------------------------------------------
function runRace(): { cars: Car[]; steps: number; raceTime: number } {
  const rng = mulberry32(SEED);
  const cars = makeCars(rng);
  let time = 0;
  let steps = 0;
  const maxSteps = 60 * 60 * 8; // 8-minute safety cap
  while (steps < maxSteps) {
    for (const car of cars) stepCar(car, time, rng);
    // Simple car-to-car nudge: keep cars from stacking exactly on top of
    // each other (circle push-apart, deterministic order).
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i];
        const b = cars[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.01 && d < 44) {
          const push = (44 - d) / 2;
          const ux = dx / d;
          const uy = dy / d;
          a.x -= ux * push;
          a.y -= uy * push;
          b.x += ux * push;
          b.y += uy * push;
        }
      }
    }
    time += DT;
    steps++;
    if (cars.every((c) => c.finished)) break;
  }
  return { cars, steps, raceTime: time };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function main(): void {
  const { cars, steps, raceTime } = runRace();
  const finished = cars.filter((c) => c.finished).sort((a, b) => a.finishTime - b.finishTime);
  const report = {
    game: "Neon Apex Rush",
    track: "Apex Circuit",
    laps: LAPS,
    seed: SEED,
    timestep_sec: DT,
    steps,
    race_time_sec: round3(raceTime),
    track_length_units: round3(TRACK.total),
    road_half_width_units: ROAD_HALF,
    cars: cars.map((c, i) => ({
      name: c.name,
      color: c.color,
      skill: c.skill,
      place: c.finished ? finished.indexOf(c) + 1 : null,
      finish_time_sec: c.finished ? round3(c.finishTime) : null,
      best_lap_sec: c.lapTimes.length ? round3(Math.min(...c.lapTimes)) : null,
      lap_times_sec: c.lapTimes.map(round3),
      off_track_steps: c.offTrackSteps,
      grid_slot: i + 1,
    })),
    winner: finished.length ? finished[0].name : null,
    deterministic: true,
    note: "Demo race: all four drivers are autopilots. The playable game in index.html uses the same track and physics with a human driver.",
  };
  const outDir = join(dirname(fileURLToPath(import.meta.url)), "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "race-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`Neon Apex Rush demo race: ${finished.length}/4 finished in ${round3(raceTime)}s (${steps} steps)`);
  for (const c of report.cars) {
    console.log(
      `  ${c.place ?? "-"} ${c.name}: ${c.finish_time_sec ?? "DNF"}s, best lap ${c.best_lap_sec ?? "-"}s`,
    );
  }
  console.log("wrote out/race-report.json");
}

main();
