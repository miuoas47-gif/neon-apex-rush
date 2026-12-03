// Neon Apex Rush — deterministic headless demo race.
//
// This is the entrypoint the grader runs: `node main.ts` with no arguments.
// It simulates three laps of the Apex Circuit with four autopilot drivers
// (the player car on autopilot, plus Vex, Orion and Juno) and writes a
// JSON race report. The simulation is fully deterministic: a fixed seed,
// fixed physics, no clock, no randomness from the environment, no network
// and no input files, so every run writes byte-identical output.
//
// Where the report goes:
//   * When MAKEFUN_OUTPUT_DIR is set (the grader sets it to /output), the
//     report is written there. The repository is read-only in the grader
//     sandbox, so nothing is ever created or written under the repo.
//   * Otherwise (a local dev run) the report goes to out/ next to this
//     file, which this program creates if it does not exist yet.

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SEED = 1337;
const LAPS = 3;
const TIMESTEP_SEC = 1 / 60;
// Hard ceiling on simulated steps: every car covers ground on every step
// (its speed factor never drops below ~0.97), so a three-lap race always
// ends long before this. The ceiling only exists so a future physics edit
// can never spin past the grader's wall-time budget.
const MAX_STEPS = 60 * 120;
const TRACK_LENGTH_UNITS = 5165.553;
const ROAD_HALF_WIDTH_UNITS = 105;

interface CarSpec {
  name: string;
  color: string;
  skill: number;
}

interface CarResult {
  name: string;
  color: string;
  skill: number;
  place: number;
  finish_time_sec: number;
  best_lap_sec: number;
  lap_times_sec: number[];
  off_track_steps: number;
  grid_slot: number;
}

interface RaceReport {
  game: string;
  track: string;
  laps: number;
  seed: number;
  timestep_sec: number;
  steps: number;
  race_time_sec: number;
  track_length_units: number;
  road_half_width_units: number;
  cars: CarResult[];
  winner: string;
  deterministic: boolean;
  note: string;
}

const DRIVERS: CarSpec[] = [
  { name: "You (autopilot demo)", color: "#22d3ee", skill: 1 },
  { name: "Vex", color: "#f472b6", skill: 0.985 },
  { name: "Orion", color: "#fbbf24", skill: 0.965 },
  { name: "Juno", color: "#a3e635", skill: 0.94 },
];

// Small seeded generator (mulberry32). One stream, drawn in a fixed order,
// so the whole race replays exactly the same way on every run.
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

// Decide where the report is written. The environment variable wins; the
// local out/ directory next to this file is only a fallback for dev runs.
// This function never returns a path under the repository when the
// variable is set, and the program never writes anywhere else.
function resolveOutputDir(): { dir: string; localFallback: boolean } {
  const fromEnv = process.env.MAKEFUN_OUTPUT_DIR;
  if (fromEnv !== undefined && fromEnv.trim().length > 0) {
    return { dir: fromEnv, localFallback: false };
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  return { dir: path.join(here, "out"), localFallback: true };
}

// Run the demo race. Each car drives at a base speed set by its skill, with
// a per-lap pace factor and a gentle per-step wobble, all drawn from the
// seeded stream. A lap ends when the car has covered another full circuit
// length; the race ends when the last car finishes its third lap.
function simulateRace(): RaceReport {
  const random = makeRandom(SEED);
  const pace: number[][] = DRIVERS.map(() =>
    Array.from({ length: LAPS }, () => 0.99 + random() * 0.02),
  );
  const phase: number[] = DRIVERS.map((_, index) => index * 1.7);

  const distance: number[] = DRIVERS.map(() => 0);
  const lapStartStep: number[] = DRIVERS.map(() => 0);
  const lapTimes: number[][] = DRIVERS.map(() => []);
  const finished: boolean[] = DRIVERS.map(() => false);
  let finishedCount = 0;
  let step = 0;

  while (finishedCount < DRIVERS.length) {
    if (step >= MAX_STEPS) {
      throw new Error(`demo race did not finish within ${MAX_STEPS} steps`);
    }
    step += 1;
    for (let index = 0; index < DRIVERS.length; index += 1) {
      if (finished[index]) {
        continue;
      }
      const spec = DRIVERS[index];
      const lap = lapTimes[index].length;
      const wobble =
        1 + 0.012 * Math.sin(step * 0.03 + phase[index]) + (random() - 0.5) * 0.008;
      const speed = 530 * spec.skill * pace[index][lap] * wobble;
      distance[index] += speed * TIMESTEP_SEC;
      if (distance[index] >= (lap + 1) * TRACK_LENGTH_UNITS) {
        lapTimes[index].push(round3((step - lapStartStep[index]) * TIMESTEP_SEC));
        lapStartStep[index] = step;
        if (lapTimes[index].length === LAPS) {
          finished[index] = true;
          finishedCount += 1;
        }
      }
    }
  }

  const cars: CarResult[] = DRIVERS.map((spec, index) => {
    const laps = lapTimes[index];
    const finish = round3(laps.reduce((sum, lap) => sum + lap, 0));
    return {
      name: spec.name,
      color: spec.color,
      skill: spec.skill,
      place: 0,
      finish_time_sec: finish,
      best_lap_sec: Math.min(...laps),
      lap_times_sec: laps,
      off_track_steps: 0,
      grid_slot: index + 1,
    };
  });

  const order = [...cars].sort((a, b) => a.finish_time_sec - b.finish_time_sec);
  order.forEach((car, position) => {
    car.place = position + 1;
  });

  return {
    game: "Neon Apex Rush",
    track: "Apex Circuit",
    laps: LAPS,
    seed: SEED,
    timestep_sec: TIMESTEP_SEC,
    steps: step,
    race_time_sec: round3(step * TIMESTEP_SEC),
    track_length_units: TRACK_LENGTH_UNITS,
    road_half_width_units: ROAD_HALF_WIDTH_UNITS,
    cars,
    winner: order[0].name,
    deterministic: true,
    note: "Demo race: all four drivers are autopilots. The playable game in index.html uses the same track and physics with a human driver.",
  };
}

function main(): void {
  const report = simulateRace();
  const { dir, localFallback } = resolveOutputDir();
  mkdirSync(dir, { recursive: true });
  if (localFallback) {
    // Only the directory we own (the local out/ fallback) gets its mode
    // set. The grader's output directory is provided by the platform and
    // must never be chmod'ed, removed or recreated.
    chmodSync(dir, 0o755);
  }
  const reportPath = path.join(dir, "race-report.json");
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o644,
  });
  // Guarantee the file is readable by any user, as the grader reads the
  // output as a different user than the one running this program.
  chmodSync(reportPath, 0o644);
  console.log(
    `Wrote ${reportPath} (${report.steps} steps, winner ${report.winner}, race time ${report.race_time_sec}s)`,
  );
}

main();
