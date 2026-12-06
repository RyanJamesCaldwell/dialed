import * as THREE from 'three';
import { WebGPURenderer, PostProcessing } from 'three/webgpu';
import { pass, float } from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import {
  createAnodizedBlackMaterial,
  createBrushedSteelMaterial,
  createChromeMaterial,
  createContactShadowMaterial,
  createEspressoGlassMaterial,
  createPerforatedBasketMaterial,
  createSiliconeMatMaterial,
  createWalnutMaterial,
  createWarmWoodCounterMaterial,
} from './materials';

export type QualityTier = 'high' | 'low';
export type CameraPresetName = 'dose' | 'grind' | 'prep' | 'pull';

export interface CameraPreset {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

export const CAMERA_PRESETS: Record<CameraPresetName, CameraPreset> = {
  // Left bar station: full airtight bean canister, animated scoop, and dosing cup + full prep scale LED above UI
  dose: {
    position: new THREE.Vector3(-0.27, 0.195, 0.56),
    target: new THREE.Vector3(-0.27, 0.022, 0.035),
    fov: 38,
  },
  // Center-left station: single-dose grinder collar + chute + empty/filling portafilter on fork
  grind: {
    position: new THREE.Vector3(-0.255, 0.165, 0.315),
    target: new THREE.Vector3(-0.15, 0.068, 0.018),
    fov: 36,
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
};

export function detectDefaultQuality(): QualityTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  const isSmallLowEnd = /Android/i.test(nav.userAgent) && (cores <= 4 || mem <= 4);
  return isSmallLowEnd ? 'low' : 'high';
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
  private elapsed = 0;
  private lastTime = 0;
  private rafId = 0;
  private onFrameCallbacks: Array<(dt: number, elapsed: number) => void> = [];
  private disposed = false;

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

    this.renderer = new WebGPURenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.84;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    await this.renderer.init();
    this.resize();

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

    window.addEventListener('resize', this.handleResize);
    this.lastTime = performance.now();
    this.startLoop();
    onProgress?.(100, 'Ready');
  }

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
    // Soft warm café key light from upper front-left covering the entire barista bench
    const keyLight = new THREE.DirectionalLight(0xffe1bd, 2.05);
    keyLight.position.set(-0.42, 0.44, 0.32);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.05;
    keyLight.shadow.camera.far = 1.6;
    const d = 0.42;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.radius = 3.0;
    this.scene.add(keyLight);

    // Warm barista under-group LED illuminating the naked basket, stream, and crema
    const groupSpot = new THREE.SpotLight(0xffc985, 0.72, 0.42, Math.PI * 0.36, 0.72, 1.4);
    groupSpot.position.set(0.0, 0.175, -0.045);
    groupSpot.target.position.set(0.0, 0.05, 0.0);
    this.scene.add(groupSpot);
    this.scene.add(groupSpot.target);

    // Warm copper/amber rim light from right-back to carve metallic silhouettes
    const rimLight = new THREE.DirectionalLight(0xffcf9a, 0.65);
    rimLight.position.set(0.28, 0.18, -0.22);
    this.scene.add(rimLight);
  }

  private buildMachineAndTray(): void {
    const darkBrushed = createBrushedSteelMaterial({ tint: 0x3b3835, baseRoughness: 0.34 });
    const brushed = createBrushedSteelMaterial({ tint: 0xa8a49e, baseRoughness: 0.24 });
    const chrome = createChromeMaterial();
    const darkMetal = createAnodizedBlackMaterial();
    const wood = createWarmWoodCounterMaterial();
    const silicone = createSiliconeMatMaterial();

    // Wide walnut café bar counter spanning canister, grinder, tamping mat, and espresso machine
    const counter = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.04, 0.72), wood);
    counter.position.set(-0.18, -0.045, 0.08);
    counter.receiveShadow = true;
    this.scene.add(counter);

    // Matte charcoal silicone barista tamping mat in front of the drip tray
    const tampMat = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.005, 0.12), silicone);
    tampMat.position.set(0.0, -0.0225, 0.142);
    tampMat.receiveShadow = true;
    this.scene.add(tampMat);

    // Raised lip around tamping mat
    const matRim = new THREE.Mesh(new THREE.BoxGeometry(0.169, 0.003, 0.005), silicone);
    matRim.position.set(0.0, -0.0195, 0.201);
    this.scene.add(matRim);

    // Espresso machine dark brushed stainless splashback behind group head (high contrast for glass & amber stream)
    const splashback = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.08), darkBrushed);
    splashback.position.set(0, 0.15, -0.108);
    splashback.receiveShadow = true;
    this.scene.add(splashback);

    // Subtle vertical chrome side trim strips on machine chassis
    const trimGeo = new THREE.BoxGeometry(0.007, 0.34, 0.084);
    const leftTrim = new THREE.Mesh(trimGeo, chrome);
    leftTrim.position.set(-0.158, 0.15, -0.106);
    const rightTrim = leftTrim.clone();
    rightTrim.position.x = 0.158;
    this.scene.add(leftTrim, rightTrim);

    // Upper machine overhang housing
    const upperBox = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.1, 0.155), darkBrushed);
    upperBox.position.set(0, 0.255, -0.062);
    upperBox.castShadow = true;
    this.scene.add(upperBox);

    // Subtle warm barista LED light bar recessed under the overhang
    const ledStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.003, 0.006),
      new THREE.MeshBasicMaterial({ color: 0xffe0b2 }),
    );
    ledStrip.position.set(0, 0.204, -0.048);
    this.scene.add(ledStrip);

    // Dark recessed drip tray basin
    const basin = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.025, 0.18), darkMetal);
    basin.position.set(0, -0.014, 0.016);
    basin.receiveShadow = true;
    this.scene.add(basin);

    // Front lip of stainless drip tray
    const frontLip = new THREE.Mesh(new THREE.BoxGeometry(0.335, 0.027, 0.008), brushed);
    frontLip.position.set(0, -0.013, 0.108);
    this.scene.add(frontLip);

    // Slotted stainless drip tray grate bars
    const grateGroup = new THREE.Group();
    const barGeo = new THREE.BoxGeometry(0.31, 0.0025, 0.0065);
    for (let i = -7; i <= 7; i++) {
      const bar = new THREE.Mesh(barGeo, brushed);
      bar.position.set(0, -0.001, 0.012 + i * 0.0115);
      bar.receiveShadow = true;
      grateGroup.add(bar);
    }
    const sideRailGeo = new THREE.BoxGeometry(0.012, 0.003, 0.17);
    const leftRail = new THREE.Mesh(sideRailGeo, brushed);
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

    // Pressure gauge bezel embedded in splashback upper-left (nice blurred café detail)
    const gaugeRim = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.008, 36), chrome);
    gaugeRim.rotation.x = Math.PI / 2;
    gaugeRim.position.set(-0.088, 0.195, -0.063);
    group.add(gaugeRim);

    const gaugeFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.0195, 32),
      new THREE.MeshStandardMaterial({ color: 0xf4ece0, roughness: 0.35 }),
    );
    gaugeFace.position.set(-0.088, 0.195, -0.0585);
    group.add(gaugeFace);

    this.scene.add(group);
  }

  private buildPortafilter(): void {
    const brushed = createBrushedSteelMaterial({ tint: 0xd8d6d2, baseRoughness: 0.2 });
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
    const basketWall = new THREE.Mesh(new THREE.LatheGeometry(basketPts, 64), brushed);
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

    // Minimalist Acaia-style digital espresso scale sitting on drip tray
    const scaleBody = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.015, 0.108), scaleMat);
    scaleBody.position.set(0, 0.0075, 0.008);
    scaleBody.castShadow = true;
    scaleBody.receiveShadow = true;
    this.scene.add(scaleBody);

    // Matte rubber heat pad on top of scale
    const heatPad = new THREE.Mesh(
      new THREE.BoxGeometry(0.094, 0.002, 0.094),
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

    // Glowing recessed LED display strip on the front bezel of the scale
    const displayPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.074, 0.012),
      new THREE.MeshBasicMaterial({ map: this.scaleDisplayTex, transparent: true }),
    );
    displayPlane.position.set(0, 0.008, 0.0626);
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
    cupMesh.castShadow = true;
    cupMesh.receiveShadow = true;

    this.cupGroup.position.set(0, EspressoScene.CUP_BASE_Y, 0);
    this.cupGroup.add(cupMesh);
    this.scene.add(this.cupGroup);
  }

  updateScaleDisplay(weightGrams: number, seconds: number): void {
    const ctx = this.scaleDisplayCtx;
    ctx.fillStyle = '#08080a';
    ctx.fillRect(0, 0, 256, 64);

    ctx.font = '600 28px "SF Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';

    // Left: timer in dim warm amber
    ctx.fillStyle = '#c89b6e';
    ctx.textAlign = 'left';
    const secs = Math.min(99.9, Math.max(0, seconds)).toFixed(1).padStart(4, '0');
    ctx.fillText(`${secs}s`, 14, 34);

    // Right: weight in crisp warm white LED
    ctx.fillStyle = '#fff3e2';
    ctx.textAlign = 'right';
    const wt = Math.min(99.9, Math.max(0, weightGrams)).toFixed(1).padStart(4, '0');
    ctx.fillText(`${wt}g`, 242, 34);

    this.scaleDisplayTex.needsUpdate = true;
  }

  setQuality(tier: QualityTier): void {
    if (this.quality === tier) return;
    this.quality = tier;
    this.resize();
    this.rebuildPostProcessing();
  }

  setCameraPreset(preset: CameraPresetName): void {
    this.cameraPreset = preset;
  }

  snapCameraToPreset(preset: CameraPresetName): void {
    this.cameraPreset = preset;
    const p = CAMERA_PRESETS[preset];
    this.camera.position.copy(p.position);
    this.currentTarget.copy(p.target);
    this.camera.fov = p.fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.currentTarget);
  }

  setDollyEnabled(enabled: boolean): void {
    this.dollyEnabled = enabled;
  }

  onFrame(cb: (dt: number, elapsed: number) => void): void {
    this.onFrameCallbacks.push(cb);
  }

  private rebuildPostProcessing(): void {
    if (this.quality === 'low') {
      this.postProcessing = null;
      return;
    }

    try {
      const pp = new PostProcessing(this.renderer);
      const scenePass = pass(this.scene, this.camera);
      const sceneColor = scenePass.getTextureNode('output');
      // Subtle specular bloom ONLY on true specular pinpoints (never blows out rims or crema)
      const bloomNode = bloom(sceneColor, 0.08, 0.28, 1.35);
      pp.outputNode = sceneColor.add(bloomNode.mul(float(1.0)));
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
    const w = Math.max(this.canvas.clientWidth || window.innerWidth, 1);
    const h = Math.max(this.canvas.clientHeight || window.innerHeight, 1);
    const maxDpr = this.quality === 'high' ? 2.0 : 1.35;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
    });
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      if (!this.tangentsPrepared) {
        this.ensureAnisotropyTangents();
        this.tangentsPrepared = true;
      }

      const dt = Math.min((now - this.lastTime) / 1000, 0.05);
      this.lastTime = now;
      this.elapsed += dt;

      // Smoothly interpolate camera toward active preset + subtle breathing dolly
      const preset = CAMERA_PRESETS[this.cameraPreset];
      const desiredPos = preset.position.clone();
      if (this.dollyEnabled && this.cameraPreset === 'pull') {
        desiredPos.x += Math.sin(this.elapsed * 0.28) * 0.008;
        desiredPos.y += Math.cos(this.elapsed * 0.21) * 0.003;
      }

      const lerpAlpha = 1 - Math.exp(-dt * 4.5);
      this.camera.position.lerp(desiredPos, lerpAlpha);
      this.currentTarget.lerp(preset.target, lerpAlpha);
      if (Math.abs(this.camera.fov - preset.fov) > 0.05) {
        this.camera.fov += (preset.fov - this.camera.fov) * lerpAlpha;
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
          this.postProcessing = null;
          this.renderer.render(this.scene, this.camera);
        }
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }
}
