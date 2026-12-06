import * as THREE from 'three';
import { WebGPURenderer, PostProcessing } from 'three/webgpu';
import { pass, float, vec4 } from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  createAnodizedBlackMaterial,
  createBrushedSteelMaterial,
  createChromeMaterial,
  createContactShadowMaterial,
  createEspressoGlassMaterial,
  createMatteBlackBodyMaterial,
  createPerforatedBasketMaterial,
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
  // Tight side three-quarter hero shot: camera y=0.079 sits below the protruding naked basket (0.118)
  // to reveal the perforated underside AND above the glass rim (0.073) to show crema, with scale LED above bottom UI
  pull: {
    position: new THREE.Vector3(-0.158, 0.079, 0.368),
    target: new THREE.Vector3(0.012, 0.048, 0.0),
    fov: 36,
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

  private cameraPreset: CameraPresetName = 'dose';
  private currentTarget = CAMERA_PRESETS.dose.target.clone();
  private dollyEnabled = true;
  private scanYaw = 0;
  private scanPitch = 0;
  private scanPanX = 0;
  private pullZoom = 0;
  private pullZoomTarget = 0;
  private resultInspecting = false;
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
    this.updateScaleDisplay(0, 0);
  }

  async init(onProgress?: (pct: number, label: string) => void): Promise<void> {
    onProgress?.(20, 'Initializing renderer…');
    await this.createRenderer();

    onProgress?.(45, 'Loading café lighting…');
    await this.loadEnvironment();

    onProgress?.(75, 'Building espresso station…');
    this.setupLights();
    this.buildMachineAndTray();
    this.buildGroupHead();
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
      this.renderer?.dispose();
      await this.createRenderer();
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
      this.scene.environment = hdr;
      this.scene.environmentIntensity = 0.52;
      this.scene.background = hdr;
      this.scene.backgroundBlurriness = 0.65;
      this.scene.backgroundIntensity = 0.16;
      this.scene.environmentRotation = new THREE.Euler(0, 1.85, 0);
      this.scene.backgroundRotation = new THREE.Euler(0, 1.85, 0);
    } catch (err) {
      console.warn('HDRI failed to load, continuing with studio lights:', err);
    }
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

  private createGaugeTexture(title: string, maxVal: number, needleFrac: number, greenRange?: [number, number]): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    // Warm ivory enamel dial face
    ctx.fillStyle = '#efe6d6';
    ctx.beginPath();
    ctx.arc(128, 128, 122, 0, Math.PI * 2);
    ctx.fill();

    // Subtle recessed inner ring
    ctx.strokeStyle = 'rgba(40,30,22,0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(128, 128, 110, 0, Math.PI * 2);
    ctx.stroke();

    const startA = Math.PI * 0.78;
    const sweep = Math.PI * 1.44;

    // Optional green sweet-spot arc (e.g. 8–10 bar brew pressure or 1.0–1.5 bar steam)
    if (greenRange) {
      const a0 = startA + (greenRange[0] / maxVal) * sweep;
      const a1 = startA + (greenRange[1] / maxVal) * sweep;
      ctx.strokeStyle = '#3c8f54';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(128, 128, 92, a0, a1);
      ctx.stroke();
    }

    // Tick marks & numbers
    const ticks = maxVal <= 3 ? 10 : 16;
    for (let i = 0; i <= ticks; i++) {
      const t = i / ticks;
      const a = startA + t * sweep;
      const major = i % 2 === 0;
      const r0 = major ? 80 : 88;
      const r1 = 102;
      ctx.strokeStyle = '#231b15';
      ctx.lineWidth = major ? 3 : 1.6;
      ctx.beginPath();
      ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
      ctx.lineTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1);
      ctx.stroke();
    }

    ctx.fillStyle = '#3b2f26';
    ctx.font = '700 20px "SF Pro Display", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 128, 186);

    // Brass-black needle
    const nA = startA + needleFrac * sweep;
    ctx.strokeStyle = '#1c1510';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(128 - Math.cos(nA) * 18, 128 - Math.sin(nA) * 18);
    ctx.lineTo(128 + Math.cos(nA) * 86, 128 + Math.sin(nA) * 86);
    ctx.stroke();

    ctx.fillStyle = '#b88848';
    ctx.beginPath();
    ctx.arc(128, 128, 11, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildMachineAndTray(): void {
    const darkBrushed = createBrushedSteelMaterial({
      tint: 0x3b3835,
      baseRoughness: 0.36,
      anisotropy: 0,
    });
    const brushed = createBrushedSteelMaterial({
      tint: 0xa8a49e,
      baseRoughness: 0.28,
      anisotropy: 0,
    });
    const grateBrushed = createBrushedSteelMaterial({
      tint: 0x8f8c86,
      baseRoughness: 0.38,
      anisotropy: 0,
      envMapIntensity: 0.65,
    });
    const chrome = createChromeMaterial();
    const darkMetal = createAnodizedBlackMaterial();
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

    // Wide walnut café bar counter with beveled front edge
    const counter = new THREE.Mesh(new RoundedBoxGeometry(1.95, 0.045, 0.84, 3, 0.004), wood);
    counter.position.set(-0.12, -0.0475, 0.04);
    counter.receiveShadow = true;
    this.scene.add(counter);

    // Subtle dark front counter apron shadow under the overhanging walnut bar slab
    const counterApron = new THREE.Mesh(
      new THREE.BoxGeometry(1.85, 0.32, 0.72),
      new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.9, metalness: 0.04 }),
    );
    counterApron.position.set(-0.1, -0.225, -0.04);
    this.scene.add(counterApron);

    // Architectural café backsplash wall behind the entire bar (replaces flat background void with real depth)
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

    // Floating walnut café back-bar shelf + brass brackets + warm LED cove strip
    const wallShelf = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.022, 0.16), walnut);
    wallShelf.position.set(-0.1, 0.44, -0.34);
    wallShelf.castShadow = true;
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

    // Matte charcoal silicone barista tamping mat with soft beveled edges + contact shadow
    addRectShadow(0.0, 0.142, 0.185, 0.14);
    const tampMat = new THREE.Mesh(new RoundedBoxGeometry(0.165, 0.006, 0.12, 3, 0.002), silicone);
    tampMat.position.set(0.0, -0.022, 0.142);
    tampMat.receiveShadow = true;
    this.scene.add(tampMat);

    // Raised lip around tamping mat
    const matRim = new THREE.Mesh(new RoundedBoxGeometry(0.167, 0.0035, 0.005, 2, 0.001), silicone);
    matRim.position.set(0.0, -0.019, 0.20);
    this.scene.add(matRim);

    // Full deep dual-boiler E61 espresso machine chassis with chamfered edges + contact shadow
    addRectShadow(0, -0.15, 0.39, 0.56);
    const machineBody = new THREE.Mesh(new RoundedBoxGeometry(0.33, 0.34, 0.34, 3, 0.005), darkBrushed);
    machineBody.position.set(0, 0.145, -0.238);
    machineBody.castShadow = true;
    machineBody.receiveShadow = true;
    this.scene.add(machineBody);

    // Subtle horizontal brushed-chrome panel seam & brass badge strip across machine front
    const frontSeam = new THREE.Mesh(new THREE.BoxGeometry(0.312, 0.0025, 0.003), darkMetal);
    frontSeam.position.set(0, 0.214, -0.067);
    const frontBadge = new THREE.Mesh(new RoundedBoxGeometry(0.056, 0.011, 0.003, 2, 0.001), warmBrass);
    frontBadge.position.set(0, 0.296, 0.01);
    this.scene.add(frontSeam, frontBadge);

    // Recessed brushed chrome side cheeks + top cup-warmer gallery rail
    const trimGeo = new RoundedBoxGeometry(0.009, 0.342, 0.344, 2, 0.002);
    const leftTrim = new THREE.Mesh(trimGeo, chrome);
    leftTrim.position.set(-0.164, 0.145, -0.238);
    const rightTrim = leftTrim.clone();
    rightTrim.position.x = 0.164;
    this.scene.add(leftTrim, rightTrim);

    // Brushed stainless cup warmer tray on top of machine
    const cupTray = new THREE.Mesh(new RoundedBoxGeometry(0.31, 0.006, 0.31, 2, 0.0015), brushed);
    cupTray.position.set(0, 0.318, -0.235);
    cupTray.receiveShadow = true;
    this.scene.add(cupTray);

    // 24-segment chrome cup-warmer guard rails (smooth reflections, no grazing spikes)
    const railMat = chrome;
    const railPostGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.028, 24);
    for (const [px, pz] of [
      [-0.145, -0.09],
      [0.145, -0.09],
      [-0.145, -0.38],
      [0.145, -0.38],
    ]) {
      const post = new THREE.Mesh(railPostGeo, railMat);
      post.position.set(px, 0.334, pz);
      this.scene.add(post);
    }
    const backRailBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0036, 0.0036, 0.295, 24), railMat);
    backRailBar.rotation.z = Math.PI / 2;
    backRailBar.position.set(0, 0.346, -0.38);
    const leftRailBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0036, 0.0036, 0.295, 24), railMat);
    leftRailBar.rotation.x = Math.PI / 2;
    leftRailBar.position.set(-0.145, 0.346, -0.235);
    const rightRailBar = leftRailBar.clone();
    rightRailBar.position.x = 0.145;
    this.scene.add(backRailBar, leftRailBar, rightRailBar);

    // 3 ceramic demitasse espresso cups warming upside-down on the machine top deck
    const demiGeo = new THREE.CylinderGeometry(0.025, 0.029, 0.048, 28);
    for (const [cx, cz, mat] of [
      [-0.085, -0.22, creamCeramic],
      [-0.015, -0.25, creamCeramic],
      [0.068, -0.21, espressoCeramic],
    ] as Array<[number, number, THREE.Material]>) {
      const demi = new THREE.Mesh(demiGeo, mat);
      demi.position.set(cx, 0.345, cz);
      demi.castShadow = true;
      this.scene.add(demi);
    }

    // Upper machine overhang housing with chamfered edges
    const upperBox = new THREE.Mesh(new RoundedBoxGeometry(0.33, 0.1, 0.155, 3, 0.004), darkBrushed);
    upperBox.position.set(0, 0.265, -0.068);
    upperBox.castShadow = true;
    this.scene.add(upperBox);

    // Subtle warm barista LED light bar recessed under the overhang
    const ledStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.003, 0.006),
      new THREE.MeshBasicMaterial({ color: 0xffe0b2 }),
    );
    ledStrip.position.set(0, 0.214, -0.048);
    this.scene.add(ledStrip);

    // Articulated stainless steam wand (left) + turned walnut steam valve knob with brass cap
    const knobPts = [
      new THREE.Vector2(0.012, 0.0),
      new THREE.Vector2(0.017, 0.003),
      new THREE.Vector2(0.021, 0.009),
      new THREE.Vector2(0.0215, 0.015),
      new THREE.Vector2(0.019, 0.019),
      new THREE.Vector2(0.009, 0.02),
    ];
    const knobGeo = new THREE.LatheGeometry(knobPts, 32);
    knobGeo.rotateX(Math.PI / 2);

    const steamKnobBase = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.018, 24), chrome);
    steamKnobBase.rotation.x = Math.PI / 2;
    steamKnobBase.position.set(-0.125, 0.255, 0.012);
    const steamKnob = new THREE.Mesh(knobGeo, walnut);
    steamKnob.position.set(-0.125, 0.255, 0.019);
    const steamCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.003, 24), warmBrass);
    steamCap.rotation.x = Math.PI / 2;
    steamCap.position.set(-0.125, 0.255, 0.039);
    const steamJoint = new THREE.Mesh(new THREE.SphereGeometry(0.011, 20, 16), chrome);
    steamJoint.position.set(-0.125, 0.185, -0.055);
    const steamCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.125, 0.185, -0.055),
      new THREE.Vector3(-0.132, 0.125, -0.028),
      new THREE.Vector3(-0.128, 0.068, 0.012),
      new THREE.Vector3(-0.124, 0.036, 0.025),
    ]);
    const steamPipe = new THREE.Mesh(new THREE.TubeGeometry(steamCurve, 28, 0.0046, 16, false), chrome);
    steamPipe.castShadow = true;
    const steamSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.034, 18), matteBlack);
    steamSleeve.position.set(-0.13, 0.115, -0.02);
    steamSleeve.rotation.x = 0.42;
    this.scene.add(steamKnobBase, steamKnob, steamCap, steamJoint, steamPipe, steamSleeve);

    // Hot-water tap (right) + matching walnut valve knob
    const waterKnobBase = steamKnobBase.clone();
    waterKnobBase.position.x = 0.125;
    const waterKnob = steamKnob.clone();
    waterKnob.position.x = 0.125;
    const waterCap = steamCap.clone();
    waterCap.position.x = 0.125;
    const waterCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.125, 0.185, -0.055),
      new THREE.Vector3(0.125, 0.135, -0.02),
      new THREE.Vector3(0.125, 0.095, -0.005),
    ]);
    const waterSpout = new THREE.Mesh(new THREE.TubeGeometry(waterCurve, 20, 0.0044, 16, false), chrome);
    const waterTip = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0058, 0.016, 20), chrome);
    waterTip.position.set(0.125, 0.088, -0.005);
    this.scene.add(waterKnobBase, waterKnob, waterCap, waterSpout, waterTip);

    // Matte-black barista knock box with beveled body + contact shadow
    addRectShadow(0.255, 0.02, 0.155, 0.168);
    const knockBox = new THREE.Group();
    knockBox.position.set(0.255, -0.025, 0.02);
    const kbBody = new THREE.Mesh(new RoundedBoxGeometry(0.118, 0.095, 0.132, 3, 0.006), matteBlack);
    kbBody.position.y = 0.0475;
    kbBody.castShadow = true;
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

    // Dark recessed drip tray basin with chamfered front lip
    const basin = new THREE.Mesh(new RoundedBoxGeometry(0.33, 0.025, 0.18, 2, 0.003), darkMetal);
    basin.position.set(0, -0.014, 0.016);
    basin.receiveShadow = true;
    this.scene.add(basin);

    // Front lip of stainless drip tray
    const frontLip = new THREE.Mesh(new RoundedBoxGeometry(0.335, 0.027, 0.009, 2, 0.002), grateBrushed);
    frontLip.position.set(0, -0.013, 0.108);
    this.scene.add(frontLip);

    // Slotted stainless drip tray grate bars (15 bars batched into 1 InstancedMesh draw call)
    const grateGroup = new THREE.Group();
    const barGeo = new RoundedBoxGeometry(0.31, 0.0028, 0.0065, 2, 0.0008);
    const barInstanced = new THREE.InstancedMesh(barGeo, grateBrushed, 15);
    barInstanced.receiveShadow = true;
    const barMat = new THREE.Matrix4();
    for (let idx = 0; idx < 15; idx++) {
      const i = idx - 7;
      barMat.makeTranslation(0, -0.001, 0.012 + i * 0.0115);
      barInstanced.setMatrixAt(idx, barMat);
    }
    barInstanced.instanceMatrix.needsUpdate = true;
    grateGroup.add(barInstanced);
    const sideRailGeo = new THREE.BoxGeometry(0.012, 0.003, 0.17);
    const leftRail = new THREE.Mesh(sideRailGeo, grateBrushed);
    leftRail.position.set(-0.154, -0.001, 0.012);
    const rightRail = leftRail.clone();
    rightRail.position.x = 0.154;
    grateGroup.add(leftRail, rightRail);
    this.scene.add(grateGroup);
  }

  private buildGroupHead(): void {
    const chrome = createChromeMaterial();
    const darkMetal = createAnodizedBlackMaterial();
    const group = new THREE.Group();

    // E61 thermosyphon chrome bell profile via LatheGeometry
    const bellPts = [
      new THREE.Vector2(0.036, 0.138),
      new THREE.Vector2(0.043, 0.138),
      new THREE.Vector2(0.0445, 0.142),
      new THREE.Vector2(0.0445, 0.154),
      new THREE.Vector2(0.042, 0.159),
      new THREE.Vector2(0.039, 0.163),
      new THREE.Vector2(0.037, 0.184),
      new THREE.Vector2(0.0385, 0.19),
      new THREE.Vector2(0.036, 0.2),
      new THREE.Vector2(0.028, 0.21),
      new THREE.Vector2(0.024, 0.228),
      new THREE.Vector2(0.0, 0.228),
    ];
    const bellGeo = new THREE.LatheGeometry(bellPts, 64);
    const bell = new THREE.Mesh(bellGeo, chrome);
    bell.castShadow = true;
    bell.receiveShadow = true;
    group.add(bell);

    // Group head mounting flange back to machine splashback
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.062, 0.075), chrome);
    neck.position.set(0, 0.178, -0.045);
    neck.castShadow = true;
    group.add(neck);

    // Subtle dark rubber group gasket ring peeking at the collar seam
    const gasket = new THREE.Mesh(new THREE.TorusGeometry(0.0355, 0.0022, 12, 48), darkMetal);
    gasket.rotation.x = Math.PI / 2;
    gasket.position.y = 0.137;
    group.add(gasket);

    // Classic E61 brew lever on the right side of the group head
    const leverCam = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.022, 20), chrome);
    leverCam.rotation.z = Math.PI / 2;
    leverCam.position.set(0.044, 0.172, -0.008);
    const leverRod = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.055, 12), chrome);
    leverRod.rotation.x = Math.PI / 2 - 0.35;
    leverRod.position.set(0.052, 0.178, 0.016);
    const leverGrip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.007, 0.032, 20),
      createWalnutMaterial(),
    );
    leverGrip.rotation.x = Math.PI / 2 - 0.35;
    leverGrip.position.set(0.052, 0.19, 0.048);
    group.add(leverCam, leverRod, leverGrip);

    // Dual analog pressure gauges embedded in upper splashback (Brew 0–16 bar left, Steam 0–2.5 bar right)
    const brewTex = this.createGaugeTexture('BREW BAR', 16, 0.56, [8, 10]);
    const steamTex = this.createGaugeTexture('STEAM', 2.5, 0.52, [1.0, 1.5]);

    for (const [gx, tex] of [
      [-0.072, brewTex],
      [0.072, steamTex],
    ] as Array<[number, THREE.CanvasTexture]>) {
      const gaugeRim = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 36), chrome);
      gaugeRim.rotation.x = Math.PI / 2;
      gaugeRim.position.set(gx, 0.258, 0.012);
      group.add(gaugeRim);

      const gaugeFace = new THREE.Mesh(
        new THREE.CircleGeometry(0.021, 32),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.28 }),
      );
      gaugeFace.position.set(gx, 0.258, 0.0176);
      group.add(gaugeFace);
    }

    this.scene.add(group);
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
    const { material: basketBottomMat, wetness } = createPerforatedBasketMaterial();
    this.basketWetnessUniform = wetness;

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

    // Bayonet locking ears (two opposing tabs on the top rim)
    const earGeo = new THREE.BoxGeometry(0.016, 0.0055, 0.012);
    const earLeft = new THREE.Mesh(earGeo, chrome);
    earLeft.position.set(-0.04, bY + 0.017, 0);
    const earRight = earLeft.clone();
    earRight.position.x = 0.04;
    this.portafilterGroup.add(earLeft, earRight);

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
    basketWall.castShadow = true;
    this.portafilterGroup.add(basketWall);

    // Perforated bottom filter floor (visible from below in the 3/4 view!)
    const basketFloor = new THREE.Mesh(new THREE.CircleGeometry(0.0268, 64), basketBottomMat);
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
    bolster.castShadow = true;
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

    // Minimalist Acaia-style digital espresso scale with rounded chamfered chassis
    const scaleBody = new THREE.Mesh(new RoundedBoxGeometry(0.108, 0.015, 0.108, 3, 0.003), scaleMat);
    scaleBody.position.set(0, 0.0075, 0.008);
    scaleBody.castShadow = true;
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

  updateScaleDisplay(weightGrams: number, seconds: number): void {
    const secs = Math.min(99.9, Math.max(0, seconds)).toFixed(1).padStart(4, '0');
    const wt = Math.min(99.9, Math.max(0, weightGrams)).toFixed(1).padStart(4, '0');
    const key = `${secs}|${wt}`;
    if (key === this.lastScaleText) return;
    this.lastScaleText = key;

    const ctx = this.scaleDisplayCtx;
    ctx.fillStyle = '#08080a';
    ctx.fillRect(0, 0, 256, 64);

    ctx.font = '600 28px "SF Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';

    // Left: timer in dim warm amber
    ctx.fillStyle = '#c89b6e';
    ctx.textAlign = 'left';
    ctx.fillText(`${secs}s`, 14, 34);

    // Right: weight in crisp warm white LED
    ctx.fillStyle = '#fff3e2';
    ctx.textAlign = 'right';
    ctx.fillText(`${wt}g`, 242, 34);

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
      this.requestRender(1.2);
    }
  }

  getCameraPreset(): CameraPresetName {
    return this.cameraPreset;
  }

  setResultInspectMode(inspecting: boolean): void {
    this.resultInspecting = inspecting;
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
      // Orbit smoothly around the freshly poured espresso glass to inspect crema & layers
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
    const p = CAMERA_PRESETS[preset];
    this.camera.position.copy(p.position);
    this.currentTarget.copy(p.target);
    this.camera.fov = p.fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.currentTarget);
    this.requestRender(0.4);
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

      // Frame-rate governor: 60 FPS max during active interaction; 24 FPS on gently orbiting result card
      const isActiveSim = this.activityCheck ? this.activityCheck() : false;
      const isSettledResult =
        this.cameraPreset === 'result' && !isActiveSim && now > this.activeUntil;
      const minIntervalMs = isSettledResult ? 1000 / 24 : 1000 / 60;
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
        const orbitAngle =
          this.scanYaw + (this.dollyEnabled ? Math.sin(this.elapsed * 0.35) * 0.14 : 0);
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

      const lerpAlpha = 1 - Math.exp(-dt * 5.8);
      this.camera.position.lerp(desiredPos, lerpAlpha);
      this.currentTarget.lerp(desiredTarget, lerpAlpha);
      if (Math.abs(this.camera.fov - desiredFov) > 0.04) {
        this.camera.fov += (desiredFov - this.camera.fov) * lerpAlpha;
        this.camera.updateProjectionMatrix();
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
      const needsContinuousOrbit = this.cameraPreset === 'result' && this.dollyEnabled;
      const stillActive = isActiveSim || now < this.activeUntil || !cameraSettled || needsContinuousOrbit;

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
    this.disposePostProcessing();
    this.renderer.dispose();
  }
}
