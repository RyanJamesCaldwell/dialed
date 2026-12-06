# Dialed

A hyperrealistic, mobile-first web game about dialing in and pulling a single bottomless espresso shot.

Built with **Vite + TypeScript + Three.js (`WebGPURenderer` with automatic WebGL2 fallback + TSL node materials)** and procedural **Web Audio**.

## Gameplay (~60 seconds per shot)
1. **Dose** — Drag across the scale to fill the 58 mm basket (target 18.0 g, range 16–20 g).
2. **Grind** — Turn the grind dial from fine (choke) to coarse (gusher).
3. **Distribute (WDT)** — Swipe in circles to break clumps and level the grounds bed.
4. **Tamp** — Press and hold to 15 kg while keeping the puck level (device tilt on mobile, drag on desktop).
5. **Pull** — Lock in the bottomless portafilter, hold to run the pump, and stop at ~1:2 (36 g in 25–30 s).

Watch droplets bead across the perforated basket floor, coalesce into a tiger-striped honey cone, swirl into 2D GPU-simulated crema, or spray sideways if your prep causes channeling.

## Development
```bash
npm install
npm run dev      # local dev server
npm test         # extraction & grading unit tests (Vitest)
npm run build    # type-check + production static bundle
```

## Assets & Licenses
See [ASSETS.md](./ASSETS.md) for the full list of CC0 and procedural assets.
