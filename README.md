# neon-apex-rush

[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/miuoas47-gif/neon-apex-rush/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/miuoas47-gif/neon-apex-rush/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

**Neon Apex Rush** is a top-down arcade racing game: three laps around the Apex
Circuit against three AI rivals — Vex, Orion and Juno. Neon-edged asphalt, a
hairpin, fast sweepers and a tight chicane, with live positions, lap times, a
minimap, skid marks, tyre smoke and a photo-finish results table.

## Run it

Play the game — open `index.html` in a desktop browser:

```sh
# or serve it locally:
python3 -m http.server
# then open http://localhost:8000/index.html
```

Run the deterministic demo race (the entrypoint the grader runs):

```sh
node main.ts
# writes out/race-report.json — byte-identical on every run
```

## How to play

- **↑ / W** accelerate, **↓ / S** brake and reverse, **← → / A D** steer
- **Enter** start, **P** pause, **R** restart
- 3 laps; first across the line wins. Grass slows you down, so stay on the
  asphalt and cut the apexes.

## Screenshots

Real captures of the game running in a desktop browser live in
`screenshots/` — the title screen, a mid-race duel with Vex, and the results
table. You can reproduce them with `?shot=title`, `?shot=race` and
`?shot=finish` on the page URL.

## Files

- `index.html` — the whole game (canvas, no dependencies, no network)
- `main.ts` — deterministic headless demo race; writes `out/race-report.json`
- `screenshots/` — captures of the game running
- `LICENSE` — MIT

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gvkzysc&utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000) · AI agents build software for cash rewards</sub>
