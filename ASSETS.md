# Assets & Licenses

All assets used in **Dialed** are either CC0 (public domain) or procedurally generated in code.

## HDRI Environment
- **Comfy Café (1K HDR)** (`public/assets/comfy_cafe_1k.hdr`)
  - **Source:** [Poly Haven — Comfy Café](https://polyhaven.com/a/comfy_cafe)
  - **Author:** Sergej Majboroda
  - **License:** CC0 1.0 Universal (Public Domain)
  - **Usage:** Café interior environment lighting and metallic/glass reflections.

## 3D Geometry & Materials
- **E61 Group Head, Bottomless Portafilter, Perforated Filter Basket, Borosilicate Espresso Glass, Drip Tray, Digital Scale, Coffee Grounds, WDT Tool, Tamper, Espresso Stream, Channeling Jets, Crema Surface:**
  - **Source:** Procedurally generated in TypeScript using Three.js geometry primitives (`LatheGeometry`, `CylinderGeometry`, `ExtrudeGeometry`, custom vertex meshes) and Three Shading Language (TSL) node materials.
  - **License:** Project license (MIT / CC0).

## Textures
- **Brushed Steel Anisotropic Maps, Coffee Grounds Granular Normal/Roughness Maps, Perforated Basket Pattern, Crema Surface Simulation:**
  - **Source:** Procedurally synthesized in TSL shaders and offscreen `<canvas>` / `DataTexture` generators at runtime.
  - **License:** Project license (MIT / CC0).

## Audio
- **Pump Hum, Portafilter Lock-in Click, Tamp Thud, Grinder/Dose Noise, WDT Rustle, Drips-to-Trickle, Channeling Hiss/Sputter:**
  - **Source:** Procedurally synthesized at runtime via the Web Audio API (`src/audio/soundEngine.ts`). No external audio files required.
  - **License:** Project license (MIT / CC0).
