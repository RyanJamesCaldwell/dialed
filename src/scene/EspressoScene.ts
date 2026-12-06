import * as THREE from 'three';
import { WebGPURenderer, PostProcessing, PMREMGenerator } from 'three/webgpu';
import {
  Fn,
  pass,
  float,
  vec2,
  vec4,
  dot,
  fract,
  clamp,
  smoothstep,
  screenUV,
  screenCoordinate,
  agxToneMapping,
} from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { MachineId } from '../sim/machines';
import { mergeStaticGeometries, type MachineRig } from './machines/types';
import { createBasketFloorMaterial } from './ExtractionVisuals';
import {
  createAnodizedBlackMaterial,
  createBrushedSteelMaterial,
  createChromeMaterial,
  createContactShadowMaterial,
  createEspressoGlassMaterial,
  createMatteBlackBodyMaterial,
  createRectContactShadowMaterial,
  createSiliconeMatMaterial,
  createWalnutMaterial,
  createWarmWoodCounterMaterial,
} from './materials';

export type QualityTier = 'low' | 'balanced' | 'high';
export type CameraPresetName = 'dose' | 'grind' | 'prep' | 'pull' | 'result' | 'overview';

export interface CameraPreset {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

/** Tight low-angle macro view tucked directly under the bottomless portafilter basket */
export const PULL_MACRO_PRESET: CameraPreset = {
  position: new THREE.Vector3(-0.068, 0.066, 0.148),
  target: new THREE.Vector3(0.0, 0.104, 0.0),
  fov: 32,
};

export const CAMERA_PRESETS: Record<CameraPresetName, CameraPreset> = {
  // Left bar station: steeper 3/4 view so packed beans inside BOTH canister and ceramic dosing cup are visible + full scale LED
  dose: {
    position: new THREE.Vector3(-0.425, 0.285, 0.585),
    target: new THREE.Vector3(-0.418, 0.024, 0.032),
    fov: 38,
  },
  // Center-left station: full single-dose grinder hopper + rotating collar + spout + filling portafilter
  grind: {
    position: new THREE.Vector3(-0.365, 0.215, 0.405),
    target: new THREE.Vector3(-0.245, 0.095, 0.005),
    fov: 38,
  },
  // Tight overhead three-quarter onto open portafilter resting on silicone tamping mat (WDT & Tamp)
  prep: {
    position: new THREE.Vector3(-0.072, 0.215, 0.295),
    target: new THREE.Vector3(0.0, -0.008, 0.125),
    fov: 34,
  },
  // Side three-quarter hero shot: camera y=0.092 sits below the protruding naked basket (0.118)
  // to reveal the perforated underside, above the glass rim (0.073) for crema, and tall enough
  // for the top ~20% to clearly frame the E61 chrome mushroom bell & lever OR Linea Mini ivory brow & paddle
  pull: {
    position: new THREE.Vector3(-0.178, 0.092, 0.435),
    target: new THREE.Vector3(0.012, 0.078, 0.0),
    fov: 38,
  },
  // Post-shot hero view: frames the freshly poured espresso glass & swirling crema in the upper half above the score card
  result: {
    position: new THREE.Vector3(-0.098, 0.145, 0.232),
    target: new THREE.Vector3(0.0, 0.024, 0.0),
    fov: 34,
  },
  // Wide scannable workstation overview: canister, prep scale, grinder, tamping mat, full E61 machine & knock box
  overview: {
    position: new THREE.Vector3(-0.12, 0.36, 1.18),
    target: new THREE.Vector3(-0.1, 0.11, -0.04),
    fov: 44,
  },
};

export function detectDefaultQuality(): QualityTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  const isSmallLowEnd = /Android/i.test(nav.userAgent) && (cores <= 4 || mem <= 4);
  return isSmallLowEnd ? 'low' : 'balanced';
}

/**
 * Custom AgX tone mapping with free 1-LSB static film grain (kills 8-bit dark-wall banding)
 * and a subtle radial vignette (~14% edge darkening) — zero extra render passes!
 */
const agxGrainVignetteToneMapping = Fn(([color, exposure]: [any, any]) => {
  const mapped = agxToneMapping(color, exposure);
  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distSq = dot(centered, centered);
  const vignette = float(1.0).sub(smoothstep(0.16, 0.62, distSq).mul(0.14));
  // Interleaved gradient noise for clean 1-LSB dithering without temporal shimmer
  const ign = fract(
    float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715)))),
  );
  const grain = ign.sub(0.5).mul(0.0022);
  return clamp(mapped.mul(vignette).add(grain), 0.0, 1.0);
});

// 7-segment bitmasks: bit0=top(a), bit1=topRight(b), bit2=botRight(c), bit3=bot(d), bit4=botLeft(e), bit5=topLeft(f), bit6=mid(g)
const SEVEN_SEG_MAP: Record<string, number> = {
  '0': 0b0111111,
  '1': 0b0000110,
  '2': 0b1011011,
  '3': 0b1001111,
  '4': 0b1100110,
  '5': 0b1101101,
  '6': 0b1111101,
  '7': 0b0000111,
  '8': 0b1111111,
  '9': 0b1101111,
  '-': 0b1000000,
  ' ': 0b0000000,
};

function drawSevenSegDigit(
  ctx: CanvasRenderingContext2D,
  ch: string,
  x: number,
  y: number,
  w: number,
  h: number,
  thick: number,
  litColor: string,
  ghostColor: string,
  glowColor: string,
): void {
  const mask = SEVEN_SEG_MAP[ch] ?? 0;
  const halfH = h * 0.5;
  const pad = thick * 0.45;
  const segs: Array<[number, number, number, number]> = [
    [x + pad, y, w - pad * 2, thick], // a: top
    [x + w - thick, y + pad, thick, halfH - pad * 1.4], // b: top-right
    [x + w - thick, y + halfH + pad * 0.4, thick, halfH - pad * 1.4], // c: bot-right
    [x + pad, y + h - thick, w - pad * 2, thick], // d: bottom
    [x, y + halfH + pad * 0.4, thick, halfH - pad * 1.4], // e: bot-left
    [x, y + pad, thick, halfH - pad * 1.4], // f: top-left
    [x + pad, y + halfH - thick * 0.5, w - pad * 2, thick], // g: middle
  ];

  // 1) Faint 5% ghost unlit segments ("8")
  ctx.shadowBlur = 0;
  ctx.fillStyle = ghostColor;
  for (let i = 0; i < 7; i++) {
    if ((mask & (1 << i)) === 0) {
      const [sx, sy, sw, sh] = segs[i];
      ctx.fillRect(sx, sy, sw, sh);
    }
  }

  // 2) Lit LED segments with subtle warm halo
  if (mask !== 0) {
    ctx.fillStyle = litColor;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 4;
    for (let i = 0; i < 7; i++) {
      if ((mask & (1 << i)) !== 0) {
        const [sx, sy, sw, sh] = segs[i];
        ctx.fillRect(sx, sy, sw, sh);
      }
    }
    ctx.shadowBlur = 0;
  }
}

export class EspressoScene {
  readonly canvas: HTMLCanvasElement;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  renderer!: WebGPURenderer;
  postProcessing: PostProcessing | null = null;

  quality: QualityTier;
  readonly portafilterGroup = new THREE.Group();
  readonly cupGroup = new THREE.Group();
  readonly scaleDisplayCanvas: HTMLCanvasElement;
  readonly scaleDisplayCtx: CanvasRenderingContext2D;
  readonly scaleDisplayTex: THREE.CanvasTexture;

  basketWetnessUniform!: { value: number };
  private basketFloorUniforms: ReturnType<typeof createBasketFloorMaterial> | null = null;

  private machineRig: MachineRig | null = null;
  private currentMachineId: MachineId = 'e61-bianca';
  private machineSwapSeq = 0;
  private envRenderTarget: THREE.RenderTarget | null = null;

  private cameraPreset: CameraPresetName = 'dose';
  private currentTarget = CAMERA_PRESETS.dose.target.clone();
  private dollyEnabled = true;
  private scanYaw = 0;
  private scanPitch = 0;
  private scanPanX = 0;
  private pullZoom = 0;
  private pullZoomTarget = 0;
  private resultInspecting = false;
  private resultEnterTime = 0;
  private resultSettleUntil = 0;
  private resultSettled = false;
  private elapsed = 0;
  private lastTime = 0;
  private lastRenderTime = 0;
  private activeUntil = 0;
  private sleeping = false;
  private renderCount = 0;
  private rafId = 0;
  private onFrameCallbacks: Array<(dt: number, elapsed: number) => void> = [];
  private activityCheck: (() => boolean) | null = null;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;
  private lastPixelWidth = 0;
  private lastPixelHeight = 0;
  private scaleDisplayPlane: THREE.Mesh | null = null;
  private lastScaleText = '';
  private lastScaleSampleMs = 0;
  private keyLight: THREE.DirectionalLight | null = null;
  private groupSpot: THREE.SpotLight | null = null;
  private isIOS = /iP(hone|ad|od)/i.test(navigator.userAgent);
  private recovering = false;

  // Scratch vectors reused in tick() to avoid per-frame allocations
  private readonly _desiredPos = new THREE.Vector3();
  private readonly _desiredTarget = new THREE.Vector3();
  private readonly _offset = new THREE.Vector3();
  private readonly _yAxis = new THREE.Vector3(0, 1, 0);
  private readonly _resultCenter = new THREE.Vector3(0, 0.048, 0);

  // Key spatial anchors (meters, y = 0 at drip tray top)
  static readonly SCALE_TOP_Y = 0.017;
  static readonly CUP_BASE_Y = 0.0172;
  static readonly CUP_HEIGHT = 0.056;
  static readonly BASKET_BOTTOM_Y = 0.118;

  constructor(canvas: HTMLCanvasElement, initialQuality?: QualityTier) {
    this.canvas = canvas;
    this.quality = initialQuality ?? detectDefaultQuality();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x120d09);

    const aspect = Math.max(canvas.clientWidth, 1) / Math.max(canvas.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(CAMERA_PRESETS.pull.fov, aspect, 0.01, 10);
    this.camera.position.copy(CAMERA_PRESETS.pull.position);
    this.camera.lookAt(CAMERA_PRESETS.pull.target);

    // Mini LED scale display texture (weight + time on the front of the scale)
    this.scaleDisplayCanvas = document.createElement('canvas');
    this.scaleDisplayCanvas.width = 256;
    this.scaleDisplayCanvas.height = 64;
    this.scaleDisplayCtx = this.scaleDisplayCanvas.getContext('2d')!;
    this.scaleDisplayTex = new THREE.CanvasTexture(this.scaleDisplayCanvas);
    this.scaleDisplayTex.colorSpace = THREE.SRGBColorSpace;
    this.updateScaleDisplay(0, 0, true);
  }

  async init(onProgress?: (pct: number, label: string) => void): Promise<void> {
    onProgress?.(20, 'Initializing renderer…');
    await this.createRenderer();

    onProgress?.(45, 'Loading café lighting…');
    await this.loadEnvironment();

    onProgress?.(72, 'Building espresso station…');
    this.setupLights();
    this.buildCafeBench();
    await this.setMachine(this.currentMachineId);
    this.buildPortafilter();
    this.buildScaleAndCup();

    onProgress?.(92, 'Configuring optics…');
    this.rebuildPostProcessing();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    }
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.lastTime = performance.now();
    this.startLoop();
    onProgress?.(100, 'Ready');
  }

  private async createRenderer(): Promise<void> {
    this.renderer = new WebGPURenderer({
      canvas: this.canvas,
      antialias: !this.isIOS,
    });
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.onDeviceLost = () => {
      this.recoverFromDeviceLoss();
    };

    await this.renderer.init();

    // Register free CustomToneMapping (AgX + 1-LSB film grain + soft vignette) with graceful AgX fallback
    try {
      const lib = (this.renderer as unknown as {
        library?: { addToneMapping?: (fn: unknown, type: number) => void };
      }).library;
      if (lib && typeof lib.addToneMapping === 'function') {
        lib.addToneMapping(agxGrainVignetteToneMapping, THREE.CustomToneMapping);
        this.renderer.toneMapping = THREE.CustomToneMapping;
      }
    } catch (err) {
      console.warn('CustomToneMapping unavailable, keeping AgXToneMapping:', err);
      this.renderer.toneMapping = THREE.AgXToneMapping;
    }

    this.lastPixelWidth = 0;
    this.lastPixelHeight = 0;
    this.resize();
  }

  private async recoverFromDeviceLoss(): Promise<void> {
    if (this.disposed || this.recovering) return;
    this.recovering = true;
    console.warn('WebGPU device lost — recreating renderer…');
    try {
      this.disposePostProcessing();
      this.envRenderTarget?.dispose();
      this.envRenderTarget = null;
      this.renderer?.dispose();
      await this.createRenderer();
      await this.loadEnvironment();
      this.tangentsPrepared = false;
      this.rebuildPostProcessing();
      this.invalidateShadows();
    } catch (err) {
      console.error('Renderer recovery failed:', err);
    } finally {
      this.recovering = false;
    }
  }

  async precompilePresets(): Promise<void> {
    this.ensureAnisotropyTangents();
    this.tangentsPrepared = true;
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      // Non-fatal if compileAsync isn't supported by fallback backend
    }
    this.invalidateShadows();
  }

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      this.sleeping = true;
    } else if (document.visibilityState === 'visible') {
      this.lastTime = performance.now();
      this.lastRenderTime = 0;
      this.resize();
      this.requestRender(0.8);
    }
  };

  private async loadEnvironment(): Promise<void> {
    const loader = new RGBELoader();
    try {
      const hdr = await loader.loadAsync('./assets/comfy_cafe_1k.hdr');
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      this.scene.background = hdr;
      this.scene.backgroundBlurriness = 0.65;
      this.scene.backgroundIntensity = 0.16;
      this.scene.environmentRotation = new THREE.Euler(0, 1.85, 0);
      this.scene.backgroundRotation = new THREE.Euler(0, 1.85, 0);

      // Bake a lightweight studio softbox PMREM over the café HDRI so chrome surfaces read bright and crisp
      const softboxGeos: THREE.BufferGeometry[] = [];
      const softboxMats: THREE.Material[] = [];
      let pmrem: PMREMGenerator | null = null;
      try {
        const envScene = new THREE.Scene();
        envScene.background = hdr;
        envScene.backgroundRotation = new THREE.Euler(0, 1.85, 0);

        const addSoftbox = (
          w: number,
          h: number,
          pos: [number, number, number],
          rgb: [number, number, number],
        ) => {
          const geo = new THREE.PlaneGeometry(w, h);
          const col = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2]);
          const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
          const card = new THREE.Mesh(geo, mat);
          card.position.set(pos[0], pos[1], pos[2]);
          card.lookAt(0, 0.16, 0);
          envScene.add(card);
          softboxGeos.push(geo);
          softboxMats.push(mat);
        };

        // 3 balanced studio softboxes (dialed cleanly so chrome pops without blowing out stream/walls)
        addSoftbox(7.5, 4.5, [0.0, 5.2, 1.6], [3.1, 2.9, 2.6]); // large overhead studio softbox (~3.0)
        addSoftbox(2.2, 6.0, [-4.8, 1.8, 3.0], [4.1, 3.8, 3.4]); // vertical camera-left chrome rim strip (~4.0)
        addSoftbox(4.8, 4.0, [4.6, 2.2, 2.6], [2.5, 2.1, 1.7]); // warm café window fill (~2.4)

        pmrem = new PMREMGenerator(this.renderer as any);
        const rt = await pmrem.fromSceneAsync(envScene, 0.04, 0.1, 60, { size: 128 });
        this.envRenderTarget?.dispose();
        this.envRenderTarget = rt;
        this.scene.environment = rt.texture;
        // Baked PMREM already incorporates backgroundRotation + world-space softboxes; avoid double-rotating!
        this.scene.environmentRotation.set(0, 0, 0);
        this.scene.environmentIntensity = 0.76;
      } catch (pmremErr) {
        console.warn('PMREM softbox bake unavailable, falling back to raw HDRI:', pmremErr);
        this.scene.environment = hdr;
        this.scene.environmentRotation.set(0, 1.85, 0);
        this.scene.environmentIntensity = 0.62;
      } finally {
        for (const g of softboxGeos) g.dispose();
        for (const m of softboxMats) m.dispose();
        pmrem?.dispose();
      }
    } catch (err) {
      console.warn('HDRI failed to load, continuing with studio lights:', err);
    }
  }

  getMachineId(): MachineId {
    return this.currentMachineId;
  }

  async setMachine(id: MachineId): Promise<void> {
    const seq = ++this.machineSwapSeq;

    let nextRig: MachineRig;
    if (id === 'linea-mini') {
      const mod = await import('./machines/lineaMini');
      nextRig = mod.createLineaMiniRig();
    } else {
      const mod = await import('./machines/e61Bianca');
      nextRig = mod.createE61BiancaRig();
    }

    if (this.disposed || seq !== this.machineSwapSeq) {
      nextRig.dispose();
      return;
    }

    this.currentMachineId = id;
    if (this.machineRig) {
      this.scene.remove(this.machineRig.root);
      this.machineRig.dispose();
    }

    this.machineRig = nextRig;
    this.scene.add(nextRig.root);
    this.tangentsPrepared = false;
    this.invalidateShadows();
    this.requestRender(0.8);
  }

  setMachineControl(active01: number): void {
    this.machineRig?.setControl(active01);
  }

  updateMachineGauges(brewBar: number, steamBar: number, pulseAmp: number, elapsed: number): void {
    this.machineRig?.setGauge(brewBar, steamBar, pulseAmp, elapsed);
  }

  private setupLights(): void {
    // Soft warm café key light from upper front-left covering the entire barista bench + wall shelf
    const keyLight = new THREE.DirectionalLight(0xffe2be, 2.15);
    keyLight.position.set(-0.46, 0.56, 0.36);
    keyLight.castShadow = true;
    const shadowSize = this.quality === 'high' && !this.isIOS ? 2048 : 1024;
    keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    keyLight.shadow.camera.near = 0.05;
    keyLight.shadow.camera.far = 2.1;
    const d = 0.72;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.00045;
    keyLight.shadow.normalBias = 0.004;
    keyLight.shadow.radius = 3.2;
    keyLight.shadow.autoUpdate = false;
    keyLight.shadow.needsUpdate = true;
    this.keyLight = keyLight;
    this.scene.add(keyLight);

    // Subtle cool café skylight fill from front-right so shadows retain rich detail
    const coolFill = new THREE.DirectionalLight(0xc9d9f0, 0.35);
    coolFill.position.set(0.45, 0.3, 0.42);
    this.scene.add(coolFill);

    // Warm barista under-group LED illuminating the naked basket, stream, and crema
    const groupSpot = new THREE.SpotLight(0xffc985, 0.78, 0.44, Math.PI * 0.36, 0.72, 1.4);
    groupSpot.position.set(0.0, 0.175, -0.045);
    groupSpot.target.position.set(0.0, 0.05, 0.0);
    this.groupSpot = groupSpot;
    this.scene.add(groupSpot);
    this.scene.add(groupSpot.target);

    // Warm copper/amber rim light from right-back to carve metallic silhouettes
    const rimLight = new THREE.DirectionalLight(0xffcf9a, 0.58);
    rimLight.position.set(0.32, 0.24, -0.24);
    this.scene.add(rimLight);

    // Soft warm café under-shelf cove light washing the backsplash and espresso machine top
    const shelfGlow = new THREE.PointLight(0xffb974, 0.6, 2.0, 1.5);
    shelfGlow.position.set(-0.08, 0.42, -0.24);
    this.scene.add(shelfGlow);
  }

  private buildCafeBench(): void {
    const matteBlack = createMatteBlackBodyMaterial();
    const wood = createWarmWoodCounterMaterial();
    const walnut = createWalnutMaterial();
    const silicone = createSiliconeMatMaterial();
    const rectShadow = createRectContactShadowMaterial(0.58);
    const creamCeramic = new THREE.MeshPhysicalMaterial({
      color: 0xe5ddd0,
      roughness: 0.22,
      metalness: 0.0,
      clearcoat: 0.65,
      clearcoatRoughness: 0.14,
    });
    const espressoCeramic = new THREE.MeshPhysicalMaterial({
      color: 0x261e19,
      roughness: 0.24,
      metalness: 0.0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.18,
    });
    const warmBrass = new THREE.MeshStandardMaterial({
      color: 0xb88d4f,
      metalness: 0.88,
      roughness: 0.28,
    });

    const addRectShadow = (x: number, z: number, w: number, d: number, y = -0.0247) => {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(w, d), rectShadow);
      s.rotation.x = -Math.PI / 2;
      s.position.set(x, y, z);
      this.scene.add(s);
    };

    // Wide warm-wood café bar counter with rounded bullnose front edge (horizontal grain, no UV bullseye)
    const counter = new THREE.Mesh(new RoundedBoxGeometry(1.96, 0.048, 0.87, 3, 0.005), wood);
    counter.position.set(-0.12, -0.048, 0.045);
    counter.receiveShadow = true;
    this.scene.add(counter);

    // Matte dark-espresso bar cabinet face extending cleanly below the counter so portrait view never shows a void
    const cabinetMat = new THREE.MeshStandardMaterial({
      color: 0x17110d,
      roughness: 0.88,
      metalness: 0.04,
    });
    const cabinetFace = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.80, 0.78), cabinetMat);
    cabinetFace.position.set(-0.12, -0.47, 0.02);
    cabinetFace.receiveShadow = true;
    this.scene.add(cabinetFace);

    // Recessed under-lip shadow reveal + vertical cabinet door seams merged into 1 draw
    const cabinetDetailGeos: THREE.BufferGeometry[] = [];
    const revealGeo = new THREE.BoxGeometry(1.92, 0.012, 0.014);
    revealGeo.translate(-0.12, -0.077, 0.412);
    cabinetDetailGeos.push(revealGeo);
    for (const sx of [-0.52, -0.12, 0.28]) {
      const seamGeo = new THREE.BoxGeometry(0.004, 0.72, 0.006);
      seamGeo.translate(sx, -0.46, 0.411);
      cabinetDetailGeos.push(seamGeo);
    }
    const cabinetDetails = new THREE.Mesh(
      mergeStaticGeometries(cabinetDetailGeos),
      new THREE.MeshStandardMaterial({ color: 0x0c0907, roughness: 0.94 }),
    );
    this.scene.add(cabinetDetails);

    // Architectural café backsplash wall behind the entire bar (static, no castShadow)
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.2, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x1c1816, roughness: 0.88, metalness: 0.04 }),
    );
    backWall.position.set(-0.1, 0.45, -0.44);
    backWall.receiveShadow = true;
    this.scene.add(backWall);

    // Vertical fluted dark espresso-wood slats across the café wall for rich architectural depth
    const slatMat = new THREE.MeshStandardMaterial({ color: 0x261d17, roughness: 0.68, metalness: 0.05 });
    const slatGeo = new THREE.BoxGeometry(0.024, 1.15, 0.018);
    const slatCount = 46;
    const slats = new THREE.InstancedMesh(slatGeo, slatMat, slatCount);
    const slatM = new THREE.Matrix4();
    for (let i = 0; i < slatCount; i++) {
      slatM.makeTranslation(-1.15 + i * 0.046, 0.45, -0.415);
      slats.setMatrixAt(i, slatM);
    }
    slats.instanceMatrix.needsUpdate = true;
    this.scene.add(slats);

    // Floating warm-wood café back-bar shelf (horizontal wood grain matching counter) + warm LED cove strip
    const wallShelf = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.022, 0.16), wood);
    wallShelf.position.set(-0.1, 0.44, -0.34);
    wallShelf.receiveShadow = true;
    this.scene.add(wallShelf);

    const coveLed = new THREE.Mesh(
      new THREE.BoxGeometry(1.32, 0.004, 0.008),
      new THREE.MeshBasicMaterial({ color: 0xffd29d }),
    );
    coveLed.position.set(-0.1, 0.427, -0.37);
    this.scene.add(coveLed);

    // Shelf props for café depth: ceramic storage canisters + craft coffee bags
    const jar1 = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.11, 24), creamCeramic);
    jar1.position.set(-0.42, 0.506, -0.33);
    const jar1Lid = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.037, 0.014, 24), walnut);
    jar1Lid.position.set(-0.42, 0.568, -0.33);
    const jar2 = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.088, 24), espressoCeramic);
    jar2.position.set(-0.33, 0.495, -0.34);
    const jar2Lid = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.012, 24), warmBrass);
    jar2Lid.position.set(-0.33, 0.545, -0.34);
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x3b2c22, roughness: 0.82 });
    const coffeeBag = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.14, 0.044), bagMat);
    coffeeBag.position.set(0.22, 0.521, -0.34);
    coffeeBag.rotation.y = -0.18;
    this.scene.add(jar1, jar1Lid, jar2, jar2Lid, coffeeBag);

    // Matte charcoal silicone barista tamping mat + raised front lip merged into 1 draw
    addRectShadow(0.0, 0.142, 0.185, 0.14);
    const tampMatGeo = new RoundedBoxGeometry(0.165, 0.006, 0.12, 3, 0.002);
    tampMatGeo.translate(0.0, -0.022, 0.142);
    const matRimGeo = new RoundedBoxGeometry(0.167, 0.0035, 0.005, 2, 0.001);
    matRimGeo.translate(0.0, -0.019, 0.20);
    const tampMat = new THREE.Mesh(mergeStaticGeometries([tampMatGeo, matRimGeo]), silicone);
    tampMat.receiveShadow = true;
    this.scene.add(tampMat);

    // Matte-black barista knock box with beveled body + contact shadow (static, no castShadow)
    addRectShadow(0.255, 0.02, 0.155, 0.168);
    const knockBox = new THREE.Group();
    knockBox.position.set(0.255, -0.025, 0.02);
    const kbBody = new THREE.Mesh(new RoundedBoxGeometry(0.118, 0.095, 0.132, 3, 0.006), matteBlack);
    kbBody.position.y = 0.0475;
    kbBody.receiveShadow = true;
    knockBox.add(kbBody);
    const kbInterior = new THREE.Mesh(
      new THREE.BoxGeometry(0.102, 0.012, 0.114),
      new THREE.MeshStandardMaterial({ color: 0x160f0b, roughness: 0.96 }),
    );
    kbInterior.position.y = 0.09;
    knockBox.add(kbInterior);
    const kbBar = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.114, 20), silicone);
    kbBar.rotation.z = Math.PI / 2;
    kbBar.position.set(0, 0.088, 0.0);
    knockBox.add(kbBar);
    this.scene.add(knockBox);

    // Folded charcoal barista microfiber towel with soft rounded edges + contact shadow
    addRectShadow(0.255, 0.185, 0.12, 0.17);
    const towel = new THREE.Mesh(
      new RoundedBoxGeometry(0.095, 0.014, 0.145, 3, 0.005),
      new THREE.MeshStandardMaterial({ color: 0x262422, roughness: 0.96, metalness: 0.0 }),
    );
    towel.position.set(0.255, -0.018, 0.185);
    towel.rotation.y = 0.08;
    towel.receiveShadow = true;
    this.scene.add(towel);
  }

  private buildPortafilter(): void {
    const basketSteel = createBrushedSteelMaterial({
      tint: 0xc8c6c2,
      baseRoughness: 0.36,
      anisotropy: 0,
      envMapIntensity: 0.55,
    });
    const chrome = createChromeMaterial();
    const walnut = createWalnutMaterial();
    const basketFloorData = createBasketFloorMaterial();
    this.basketFloorUniforms = basketFloorData;
    this.basketWetnessUniform = basketFloorData.uSaturation;

    this.portafilterGroup.position.set(0, 0, 0);

    // Bottomless portafilter machined stainless head ring (cutaway open bottom so naked basket protrudes clearly!)
    const bY = EspressoScene.BASKET_BOTTOM_Y;
    const ringPts = [
      new THREE.Vector2(0.0295, bY + 0.006), // cutaway bottom bevel — leaves 6mm of naked basket exposed below!
      new THREE.Vector2(0.0365, bY + 0.006),
      new THREE.Vector2(0.0385, bY + 0.0085),
      new THREE.Vector2(0.0385, bY + 0.020), // outer wall
      new THREE.Vector2(0.0365, bY + 0.022), // top lip
      new THREE.Vector2(0.0315, bY + 0.022), // basket seat
      new THREE.Vector2(0.0305, bY + 0.009),
      new THREE.Vector2(0.0295, bY + 0.006),
    ];
    const headRing = new THREE.Mesh(new THREE.LatheGeometry(ringPts, 64), chrome);
    headRing.castShadow = true;
    headRing.receiveShadow = true;
    this.portafilterGroup.add(headRing);

    // Bayonet locking ears (merged into 1 draw)
    const earLeftGeo = new THREE.BoxGeometry(0.016, 0.0055, 0.012);
    earLeftGeo.translate(-0.04, bY + 0.017, 0);
    const earRightGeo = new THREE.BoxGeometry(0.016, 0.0055, 0.012);
    earRightGeo.translate(0.04, bY + 0.017, 0);
    const ears = new THREE.Mesh(mergeStaticGeometries([earLeftGeo, earRightGeo]), chrome);
    this.portafilterGroup.add(ears);

    // Exposed precision stainless filter basket protruding slightly below the ring
    const basketPts = [
      new THREE.Vector2(0.0265, bY),
      new THREE.Vector2(0.0282, bY + 0.002),
      new THREE.Vector2(0.0294, bY + 0.018),
      new THREE.Vector2(0.0312, bY + 0.02),
      new THREE.Vector2(0.0332, bY + 0.0215),
      new THREE.Vector2(0.0302, bY + 0.0215),
      new THREE.Vector2(0.0286, bY + 0.018),
      new THREE.Vector2(0.0258, bY + 0.0015),
    ];
    const basketWall = new THREE.Mesh(new THREE.LatheGeometry(basketPts, 64), basketSteel);
    basketWall.castShadow = false;
    this.portafilterGroup.add(basketWall);

    // Perforated bottom filter floor with dynamic extraction spotting (visible from below!)
    const basketFloor = new THREE.Mesh(new THREE.CircleGeometry(0.0268, 64), basketFloorData.material);
    basketFloor.rotation.x = Math.PI / 2; // face downward (-Y)
    basketFloor.position.y = bY;
    this.portafilterGroup.add(basketFloor);

    // Handle assembly angled forward-right (classic locked-in 5 o'clock barista angle)
    const handleAssembly = new THREE.Group();
    handleAssembly.position.set(0, bY + 0.011, 0);
    handleAssembly.rotation.y = 0.68; // angled cleanly toward right-front so walnut grain is visible

    // Machined chrome bolster / collar connecting ring to handle
    const bolsterPts = [
      new THREE.Vector2(0.009, 0.036),
      new THREE.Vector2(0.0105, 0.041),
      new THREE.Vector2(0.0095, 0.056),
      new THREE.Vector2(0.012, 0.062),
      new THREE.Vector2(0.012, 0.066),
    ];
    const bolsterGeo = new THREE.LatheGeometry(bolsterPts, 32);
    bolsterGeo.rotateX(Math.PI / 2);
    const bolster = new THREE.Mesh(bolsterGeo, chrome);
    bolster.castShadow = false;
    handleAssembly.add(bolster);

    // Ergonomic turned walnut handle
    const woodPts = [
      new THREE.Vector2(0.0118, 0.066),
      new THREE.Vector2(0.0132, 0.082),
      new THREE.Vector2(0.0148, 0.112),
      new THREE.Vector2(0.0168, 0.148),
      new THREE.Vector2(0.0162, 0.168),
      new THREE.Vector2(0.0135, 0.178),
    ];
    const woodGeo = new THREE.LatheGeometry(woodPts, 36);
    woodGeo.rotateX(Math.PI / 2);
    const woodHandle = new THREE.Mesh(woodGeo, walnut);
    woodHandle.castShadow = true;
    handleAssembly.add(woodHandle);

    // Chrome end-cap on handle tip
    const capPts = [
      new THREE.Vector2(0.0135, 0.178),
      new THREE.Vector2(0.0122, 0.183),
      new THREE.Vector2(0.007, 0.1865),
      new THREE.Vector2(0.0, 0.1875),
    ];
    const capGeo = new THREE.LatheGeometry(capPts, 32);
    capGeo.rotateX(Math.PI / 2);
    const endCap = new THREE.Mesh(capGeo, chrome);
    handleAssembly.add(endCap);

    // Slight downward ergonomic tilt on the handle
    handleAssembly.rotation.x = 0.09;
    this.portafilterGroup.add(handleAssembly);

    this.scene.add(this.portafilterGroup);
  }

  private buildScaleAndCup(): void {
    const scaleMat = createAnodizedBlackMaterial();
    const glassMat = createEspressoGlassMaterial();
    const contactShadowMat = createContactShadowMaterial();
    const scaleShadowMat = createRectContactShadowMaterial(0.55);

    // Contact shadow under the espresso scale on the drip tray
    const scaleShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.132, 0.132), scaleShadowMat);
    scaleShadow.rotation.x = -Math.PI / 2;
    scaleShadow.position.set(0, 0.0005, 0.008);
    this.scene.add(scaleShadow);

    // Minimalist Acaia-style digital espresso scale with rounded chamfered chassis (static, no castShadow)
    const scaleBody = new THREE.Mesh(new RoundedBoxGeometry(0.108, 0.015, 0.108, 3, 0.003), scaleMat);
    scaleBody.position.set(0, 0.0075, 0.008);
    scaleBody.receiveShadow = true;
    this.scene.add(scaleBody);

    // Matte rubber heat pad on top of scale
    const heatPad = new THREE.Mesh(
      new RoundedBoxGeometry(0.094, 0.0024, 0.094, 2, 0.001),
      new THREE.MeshStandardMaterial({
        color: 0x0d0d0f,
        roughness: 0.94,
        metalness: 0.02,
        envMapIntensity: 0.25,
      }),
    );
    heatPad.position.set(0, 0.016, 0.006);
    heatPad.receiveShadow = true;
    this.scene.add(heatPad);

    // Glowing recessed LED display strip on the front bezel of the scale (hidden during WDT/Tamp prep view)
    const displayPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.074, 0.012),
      new THREE.MeshBasicMaterial({ map: this.scaleDisplayTex, transparent: true }),
    );
    displayPlane.position.set(0, 0.008, 0.0626);
    this.scaleDisplayPlane = displayPlane;
    this.scene.add(displayPlane);

    // Contact shadow disc directly under the glass base
    const shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(0.064, 0.064), contactShadowMat);
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.set(0, EspressoScene.CUP_BASE_Y + 0.0002, 0.0);
    this.scene.add(shadowDisc);

    // Thick-walled borosilicate espresso glass (LatheGeometry with inner + outer wall & heavy base)
    const h = EspressoScene.CUP_HEIGHT;
    const cupPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.0225, 0.0),
      new THREE.Vector2(0.0245, 0.002),
      new THREE.Vector2(0.0265, 0.012),
      new THREE.Vector2(0.0298, h - 0.004),
      new THREE.Vector2(0.0306, h),
      new THREE.Vector2(0.0282, h + 0.0008), // rounded lip
      new THREE.Vector2(0.0268, h - 0.002),
      new THREE.Vector2(0.0238, 0.014), // inner wall
      new THREE.Vector2(0.0195, 0.0105), // thick glass base interior curve
      new THREE.Vector2(0.0, 0.0095),
    ];
    const cupGeo = new THREE.LatheGeometry(cupPts, 64);
    const cupMesh = new THREE.Mesh(cupGeo, glassMat);
    cupMesh.position.y = 0.0008;
    cupMesh.renderOrder = 10;
    cupMesh.castShadow = false;
    cupMesh.receiveShadow = false;

    this.cupGroup.position.set(0, EspressoScene.CUP_BASE_Y, 0);
    this.cupGroup.add(cupMesh);
    this.scene.add(this.cupGroup);
  }

  updateBasketFloor(
    saturation: number,
    distributionEvenness: number,
    colorProgress: number,
    channelAngle = 0,
  ): void {
    if (!this.basketFloorUniforms) return;
    this.basketFloorUniforms.uSaturation.value = Math.max(0, Math.min(1, saturation));
    this.basketFloorUniforms.uDistributionEvenness.value = Math.max(
      0,
      Math.min(1, distributionEvenness),
    );
    this.basketFloorUniforms.uColorProgress.value = Math.max(0, Math.min(1, colorProgress));
    this.basketFloorUniforms.uChannelAngle.value = channelAngle;
  }

  updateScaleDisplay(weightGrams: number, seconds: number, force = false): void {
    const now = performance.now();
    // Sample/update readout at ~9 Hz during active flow; snap immediately on force or zero/reset
    if (!force && seconds > 0.05 && now - this.lastScaleSampleMs < 110) {
      return;
    }

    const clampedSec = Math.min(99.9, Math.max(0, seconds));
    const clampedWt = Math.max(-99.9, Math.min(99.9, weightGrams));
    const neg = clampedWt < -0.04;
    const absWt = Math.abs(clampedWt);

    const secStr = clampedSec.toFixed(1).padStart(4, '0'); // "00.0"
    const wtNum = absWt.toFixed(1).padStart(4, '0'); // "00.0"
    const wtStr = `${neg ? '-' : ' '}${wtNum}`; // " 00.0" or "-62.4"

    const key = `${secStr}|${wtStr}`;
    if (!force && key === this.lastScaleText) return;
    this.lastScaleText = key;
    this.lastScaleSampleMs = now;

    const ctx = this.scaleDisplayCtx;
    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, 256, 64);

    // Subtle smoked glass bezel highlight
    ctx.fillStyle = 'rgba(255, 240, 220, 0.03)';
    ctx.fillRect(0, 0, 256, 2);

    const y = 14;
    const h = 34;
    const w = 17;
    const thick = 3.2;
    const gap = 5.5;

    // Left: timer ("00.0s") in warm amber 7-segment LED with 5% ghost unlit segments
    const timerLit = '#e0a96d';
    const timerGhost = 'rgba(224, 169, 109, 0.06)';
    const timerGlow = 'rgba(224, 169, 109, 0.55)';
    let cx = 12;
    drawSevenSegDigit(ctx, secStr[0], cx, y, w, h, thick, timerLit, timerGhost, timerGlow);
    cx += w + gap;
    drawSevenSegDigit(ctx, secStr[1], cx, y, w, h, thick, timerLit, timerGhost, timerGlow);
    cx += w + 3.5;
    // Decimal dot
    ctx.fillStyle = timerLit;
    ctx.fillRect(cx, y + h - thick - 1, thick + 0.5, thick + 0.5);
    cx += thick + 4.5;
    drawSevenSegDigit(ctx, secStr[3], cx, y, w, h, thick, timerLit, timerGhost, timerGlow);
    cx += w + 5;
    ctx.fillStyle = 'rgba(224, 169, 109, 0.72)';
    ctx.font = '700 15px "SF Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('s', cx, y + h);

    // Right: weight (" 36.0g" or "-62.4g") in crisp warm-white LED with 5% ghost segments
    const wtLit = '#fff4e4';
    const wtGhost = 'rgba(255, 244, 228, 0.055)';
    const wtGlow = 'rgba(255, 228, 192, 0.65)';
    let wx = 126;
    // Minus sign slot
    drawSevenSegDigit(ctx, wtStr[0], wx, y, 13, h, thick, wtLit, 'rgba(255, 244, 228, 0.03)', wtGlow);
    wx += 13 + 4;
    drawSevenSegDigit(ctx, wtStr[1], wx, y, w, h, thick, wtLit, wtGhost, wtGlow);
    wx += w + gap;
    drawSevenSegDigit(ctx, wtStr[2], wx, y, w, h, thick, wtLit, wtGhost, wtGlow);
    wx += w + 3.5;
    ctx.fillStyle = wtLit;
    ctx.fillRect(wx, y + h - thick - 1, thick + 0.5, thick + 0.5);
    wx += thick + 4.5;
    drawSevenSegDigit(ctx, wtStr[4], wx, y, w, h, thick, wtLit, wtGhost, wtGlow);
    wx += w + 5;
    ctx.fillStyle = 'rgba(255, 244, 228, 0.75)';
    ctx.fillText('g', wx, y + h);

    this.scaleDisplayTex.needsUpdate = true;
  }

  invalidateShadows(): void {
    if (this.keyLight) {
      this.keyLight.shadow.needsUpdate = true;
    }
    this.requestRender(0.35);
  }

  setActivityCheck(fn: () => boolean): void {
    this.activityCheck = fn;
  }

  getRenderCount(): number {
    return this.renderCount;
  }

  requestRender(holdSeconds = 0.65): void {
    if (this.disposed) return;
    const now = performance.now();
    this.activeUntil = Math.max(this.activeUntil, now + holdSeconds * 1000);
    if (this.sleeping && document.visibilityState !== 'hidden') {
      this.sleeping = false;
      this.lastTime = now;
      this.startLoop();
    }
  }

  setPullZoom(zoom: number): void {
    const clamped = Math.max(0, Math.min(1, zoom));
    if (Math.abs(clamped - this.pullZoomTarget) > 0.001) {
      this.pullZoomTarget = clamped;
      this.requestRender(0.9);
    }
  }

  getPullZoomTarget(): number {
    return this.pullZoomTarget;
  }

  setQuality(tier: QualityTier): void {
    if (this.quality === tier) return;
    this.quality = tier;
    if (this.keyLight) {
      const shadowSize = tier === 'high' && !this.isIOS ? 2048 : 1024;
      if (this.keyLight.shadow.mapSize.x !== shadowSize) {
        this.keyLight.shadow.mapSize.set(shadowSize, shadowSize);
        this.keyLight.shadow.map?.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    this.resize();
    this.rebuildPostProcessing();
    this.invalidateShadows();
  }

  setCameraPreset(preset: CameraPresetName): void {
    if (this.cameraPreset !== preset) {
      this.cameraPreset = preset;
      this.scanYaw = 0;
      this.scanPitch = 0;
      this.scanPanX = 0;
      if (preset !== 'pull') {
        this.pullZoomTarget = 0;
      }
      if (preset === 'result') {
        // Strict 2.0s autonomous settle/orbit on result screen at <=24 fps, then snap & sleep
        this.resultEnterTime = performance.now();
        this.resultSettleUntil = this.resultEnterTime + 2000;
        this.resultSettled = false;
        this.activeUntil = 0;
        this.requestRender(0.05);
      } else {
        this.resultSettled = false;
        this.requestRender(1.2);
      }
    }
  }

  getCameraPreset(): CameraPresetName {
    return this.cameraPreset;
  }

  setResultInspectMode(inspecting: boolean): void {
    this.resultInspecting = inspecting;
    if (this.cameraPreset === 'result') {
      this.resultSettled = true;
    }
    this.requestRender(1.0);
  }

  addScanDelta(dx: number, dy: number): void {
    if (this.cameraPreset === 'overview') {
      // Horizontal drag scans across the entire espresso bar + subtle yaw; vertical tilts elevation
      this.scanPanX = Math.max(-0.26, Math.min(0.24, this.scanPanX - dx * 0.0014));
      this.scanYaw = Math.max(-0.48, Math.min(0.48, this.scanYaw - dx * 0.0022));
      this.scanPitch = Math.max(-0.14, Math.min(0.28, this.scanPitch + dy * 0.0018));
      this.requestRender(0.9);
    } else if (this.cameraPreset === 'result') {
      // User took control: end autonomous settle and orbit smoothly around the espresso glass
      this.resultSettled = true;
      this.scanYaw = this.scanYaw - dx * 0.008;
      this.scanPitch = Math.max(-0.06, Math.min(0.35, this.scanPitch + dy * 0.004));
      this.requestRender(0.9);
    } else if (this.cameraPreset === 'pull') {
      // Vertical drag on canvas during pull smoothly zooms into under-basket macro view
      this.setPullZoom(this.pullZoomTarget - dy * 0.006);
    }
  }

  snapCameraToPreset(preset: CameraPresetName): void {
    this.cameraPreset = preset;
    this.scanYaw = 0;
    this.scanPitch = 0;
    this.scanPanX = 0;
    if (preset !== 'pull') {
      this.pullZoom = 0;
      this.pullZoomTarget = 0;
    }
    if (preset === 'result') {
      this.resultEnterTime = performance.now();
      this.resultSettleUntil = this.resultEnterTime + 2000;
      this.resultSettled = false;
      this.activeUntil = 0;
    } else {
      this.resultSettled = false;
    }
    const p = CAMERA_PRESETS[preset];
    this.camera.position.copy(p.position);
    this.currentTarget.copy(p.target);
    this.camera.fov = p.fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.currentTarget);
    this.requestRender(preset === 'result' ? 0.05 : 0.4);
  }

  setDollyEnabled(enabled: boolean): void {
    this.dollyEnabled = enabled;
    this.requestRender(0.4);
  }

  onFrame(cb: (dt: number, elapsed: number) => void): void {
    this.onFrameCallbacks.push(cb);
  }

  private disposePostProcessing(): void {
    if (this.postProcessing) {
      const pp = this.postProcessing as unknown as { dispose?: () => void };
      try {
        pp.dispose?.();
      } catch {
        // Ignore disposal errors
      }
      this.postProcessing = null;
    }
  }

  private rebuildPostProcessing(): void {
    this.disposePostProcessing();
    // Only run the 5-level HalfFloat bloom chain on opt-in High quality; Balanced & Low render directly
    if (this.quality !== 'high') {
      return;
    }

    try {
      const pp = new PostProcessing(this.renderer);
      const scenePass = pass(this.scene, this.camera);
      const sceneColor = scenePass.getTextureNode('output');
      // Clamp HalfFloat RGB before bloom to eliminate Inf/NaN fireflies that can flash iOS WebGPU black!
      const safeRgb = sceneColor.rgb.max(0.0).min(48.0);
      const bloomNode = bloom(vec4(safeRgb, float(1.0)), 0.07, 0.28, 1.38);
      pp.outputNode = vec4(safeRgb.add(bloomNode.rgb), float(1.0));
      this.postProcessing = pp;
    } catch (err) {
      console.warn('PostProcessing unavailable, falling back to direct render:', err);
      this.postProcessing = null;
    }
  }

  private handleResize = (): void => {
    this.resize();
  };

  resize(): void {
    const w = Math.max(Math.round(this.canvas.clientWidth || window.innerWidth), 1);
    const h = Math.max(Math.round(this.canvas.clientHeight || window.innerHeight), 1);
    const maxDpr =
      this.quality === 'high' ? (this.isIOS ? 1.5 : 2.0) : this.quality === 'balanced' ? 1.5 : 1.25;
    const pixelBudget =
      this.quality === 'high' ? 3_600_000 : this.quality === 'balanced' ? 2_200_000 : 1_300_000;
    let dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (w * h * dpr * dpr > pixelBudget) {
      dpr = Math.max(1.0, Math.sqrt(pixelBudget / (w * h)));
    }
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (pw === this.lastPixelWidth && ph === this.lastPixelHeight) return;
    this.lastPixelWidth = pw;
    this.lastPixelHeight = ph;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender(0.4);
  }

  private tangentsPrepared = false;

  ensureAnisotropyTangents(): void {
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const needsTangent = mats.some((m) => m && 'anisotropy' in m && Number((m as any).anisotropy) > 0);
      if (!needsTangent) return;
      const geo = mesh.geometry;
      if (!geo.attributes.tangent && geo.index && geo.attributes.position && geo.attributes.normal && geo.attributes.uv) {
        geo.computeTangents();
      }
      // Sanitize any zero-length or NaN pole tangents so WebGPU anisotropic BRDF never emits NaN
      const tan = geo.attributes.tangent as THREE.BufferAttribute | undefined;
      if (tan) {
        for (let i = 0; i < tan.count; i++) {
          const tx = tan.getX(i);
          const ty = tan.getY(i);
          const tz = tan.getZ(i);
          const lenSq = tx * tx + ty * ty + tz * tz;
          if (!Number.isFinite(lenSq) || lenSq < 1e-6) {
            tan.setXYZW(i, 1, 0, 0, 1);
          }
        }
        tan.needsUpdate = true;
      }
    });
  }

  private startLoop(): void {
    if (this.rafId) return;
    const tick = (now: number) => {
      this.rafId = 0;
      if (this.disposed || document.visibilityState === 'hidden') {
        this.sleeping = true;
        return;
      }
      if (this.recovering) {
        this.rafId = requestAnimationFrame(tick);
        return;
      }

      // Frame-rate governor: 60 FPS max during active interaction; strict <=24 FPS during autonomous result settle
      const isActiveSim = this.activityCheck ? this.activityCheck() : false;
      const isResultAutonomous =
        this.cameraPreset === 'result' && !this.resultSettled && !isActiveSim;
      const minIntervalMs = isResultAutonomous ? 1000 / 24 : 1000 / 60;
      if (this.lastRenderTime > 0 && now - this.lastRenderTime < minIntervalMs - 0.5) {
        this.rafId = requestAnimationFrame(tick);
        return;
      }
      this.lastRenderTime = now;

      if (!this.tangentsPrepared) {
        this.ensureAnisotropyTangents();
        this.tangentsPrepared = true;
      }

      const dt = Math.max(0, Math.min((now - this.lastTime) / 1000, 0.05));
      this.lastTime = now;
      this.elapsed += dt;

      // Hide drip-tray scale LED during WDT/Tamp prep close-up so stray digits don't photobomb the background
      if (this.scaleDisplayPlane) {
        this.scaleDisplayPlane.visible = this.cameraPreset !== 'prep';
      }

      // Smoothly interpolate under-portafilter macro zoom during pull
      const zoomAlpha = 1 - Math.exp(-dt * 9.5);
      this.pullZoom += (this.pullZoomTarget - this.pullZoom) * zoomAlpha;
      if (Math.abs(this.pullZoom - this.pullZoomTarget) < 0.001) {
        this.pullZoom = this.pullZoomTarget;
      }
      if (this.groupSpot) {
        // Gently brighten the under-group LED when zoomed in under the naked basket
        this.groupSpot.intensity = 0.78 + this.pullZoom * 0.48;
      }

      // Smoothly interpolate camera toward active preset + subtle breathing dolly / macro zoom / interactive scan
      const preset = CAMERA_PRESETS[this.cameraPreset];
      const desiredPos = this._desiredPos.copy(preset.position);
      const desiredTarget = this._desiredTarget.copy(preset.target);
      let desiredFov = preset.fov;

      // Aspect-aware distance boost on narrow portrait viewports so full bar / canister+scale fit cleanly
      const aspect = Math.max(this.camera.aspect, 0.35);
      const portraitPullback = aspect < 0.65 ? 0.65 / aspect : 1.0;

      if (this.cameraPreset === 'overview') {
        desiredTarget.x += this.scanPanX;
        const offset = this._offset
          .copy(desiredPos)
          .sub(preset.target)
          .multiplyScalar(Math.min(1.42, portraitPullback));
        offset.applyAxisAngle(this._yAxis, this.scanYaw);
        offset.y = Math.max(0.08, offset.y + this.scanPitch * 0.45);
        desiredPos.copy(desiredTarget).add(offset);
      } else if (this.cameraPreset === 'dose') {
        const offset = this._offset
          .copy(desiredPos)
          .sub(preset.target)
          .multiplyScalar(Math.min(1.18, 0.92 + (portraitPullback - 1) * 0.35));
        desiredPos.copy(desiredTarget).add(offset);
      } else if (this.cameraPreset === 'result') {
        // Center the glass vertically when inspecting fullscreen, or raise it into top half above score card
        desiredTarget.y = this.resultInspecting ? 0.048 : 0.022;
        const baseOffset = this._offset.copy(preset.position).sub(this._resultCenter);
        // Gentle damped settle sway only within the strict 2.0s settle window, then rest cleanly at scanYaw
        const settleRemaining =
          !this.resultSettled && this.resultSettleUntil > this.resultEnterTime
            ? Math.max(0, Math.min(1, (this.resultSettleUntil - now) / 2000))
            : 0;
        const sway =
          this.dollyEnabled && settleRemaining > 0
            ? Math.sin((1 - settleRemaining) * Math.PI) * 0.11
            : 0;
        const orbitAngle = this.scanYaw + sway;
        baseOffset.applyAxisAngle(this._yAxis, orbitAngle);
        baseOffset.y = Math.max(0.025, baseOffset.y + this.scanPitch * 0.18);
        desiredPos.set(
          desiredTarget.x + baseOffset.x,
          0.048 + baseOffset.y,
          desiredTarget.z + baseOffset.z,
        );
      } else if (this.cameraPreset === 'pull') {
        if (this.pullZoom > 0.001) {
          desiredPos.lerp(PULL_MACRO_PRESET.position, this.pullZoom);
          desiredTarget.lerp(PULL_MACRO_PRESET.target, this.pullZoom);
          desiredFov = preset.fov + (PULL_MACRO_PRESET.fov - preset.fov) * this.pullZoom;
        }
        if (this.dollyEnabled && isActiveSim) {
          const dollyScale = 1 - this.pullZoom * 0.65;
          desiredPos.x += Math.sin(this.elapsed * 0.28) * 0.006 * dollyScale;
          desiredPos.y += Math.cos(this.elapsed * 0.21) * 0.002 * dollyScale;
        }
      }

      if (isResultAutonomous && now >= this.resultSettleUntil) {
        // Hard 2.0s result sleep deadline: snap to terminal pose and enter idle sleep immediately
        this.camera.position.copy(desiredPos);
        this.currentTarget.copy(desiredTarget);
        if (Math.abs(this.camera.fov - desiredFov) > 0.01) {
          this.camera.fov = desiredFov;
          this.camera.updateProjectionMatrix();
        }
        this.resultSettled = true;
        this.activeUntil = 0;
      } else {
        const lerpAlpha = 1 - Math.exp(-dt * 5.8);
        this.camera.position.lerp(desiredPos, lerpAlpha);
        this.currentTarget.lerp(desiredTarget, lerpAlpha);
        if (Math.abs(this.camera.fov - desiredFov) > 0.04) {
          this.camera.fov += (desiredFov - this.camera.fov) * lerpAlpha;
          this.camera.updateProjectionMatrix();
        }
      }
      this.camera.lookAt(this.currentTarget);

      for (const cb of this.onFrameCallbacks) {
        cb(dt, this.elapsed);
      }

      if (this.postProcessing && this.quality === 'high') {
        try {
          this.postProcessing.render();
        } catch (err) {
          console.warn('PostProcessing render failed, falling back to direct render:', err);
          this.disposePostProcessing();
          this.renderer.render(this.scene, this.camera);
        }
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      this.renderCount++;

      // Settle into zero-CPU/GPU idle sleep when camera has converged and nothing is animating
      const cameraSettled =
        this.camera.position.distanceToSquared(desiredPos) < 1e-7 &&
        this.currentTarget.distanceToSquared(desiredTarget) < 1e-7 &&
        Math.abs(this.camera.fov - desiredFov) <= 0.05 &&
        Math.abs(this.pullZoom - this.pullZoomTarget) <= 0.001;
      const needsResultSettle =
        this.cameraPreset === 'result' &&
        !this.resultSettled &&
        this.dollyEnabled &&
        now < this.resultSettleUntil;
      const stillActive =
        isActiveSim || now < this.activeUntil || !cameraSettled || needsResultSettle;

      if (stillActive) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.sleeping = true;
      }
    };

    this.sleeping = false;
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (this.machineRig) {
      this.scene.remove(this.machineRig.root);
      this.machineRig.dispose();
      this.machineRig = null;
    }
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
    this.disposePostProcessing();
    this.renderer.dispose();
  }
}
