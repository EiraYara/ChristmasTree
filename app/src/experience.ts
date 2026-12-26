import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { AudioFx, AudioMood } from './audio';
import {
  MAX_YEAR,
  POST_YEAR10_PAUSE,
  QUALITY,
  QualityKey,
  QualityPreset,
  SEED_INTERACTION_PLANE_Z,
  SEED_SPAWN_NDC,
  SKIP_YEAR_DURATION,
  TIMING,
  YEAR_DURATION,
  YEAR_HEIGHT_M,
} from './config';
import { CALM_WEATHER, Environment, EnvParams, envBlend, envClone, palettes, WeatherState } from './environment';
import { FrameData, GestureEngine, GestureOutput, HandTracker } from './hands';
import { FinaleParticles, growthProgressInYear } from './particles';
import { FinaleDecor } from './finaleDecor';
import { PhotoGallery } from './photoGallery';
import { FinaleAction } from './hands';
import { SpruceTree } from './tree';
import { UI } from './ui';
import { clamp, damp, easeOutBack, formatHeight, lerp, mulberry32, smoothstep } from './utils';
import { FIXED_SEED } from './config';

type State = 'title' | 'pickup' | 'holding' | 'landing' | 'growth' | 'sublimation' | 'finale';
type FinaleMode = 'gather' | 'spread' | 'gallery' | 'victory' | 'firework';
type SeedMode = 'none' | 'gesture' | 'mouse' | 'keyboard';

interface GrowthAnim {
  year: number;
  from: number;
  to: number;
  t: number;
  dur: number;
  fast: boolean;
}

const SUBLI_DURATION = 5.9;
const ORB_START = 0.75;
const ORB_REACH_TOP = 4.55;
const DISSOLVE_START = 2.3;
const DISSOLVE_END = 3.95;

const SEASON_KEYS: { u: number; base: 'winter' | 'spring' | 'summer' | 'autumn' }[] = [
  { u: 0.0, base: 'winter' },
  { u: 0.14, base: 'spring' },
  { u: 0.44, base: 'summer' },
  { u: 0.7, base: 'autumn' },
  { u: 0.93, base: 'winter' },
  { u: 1.0, base: 'winter' },
];

function heightAtAge(age: number) {
  const a = clamp(age, 0, MAX_YEAR);
  const i = Math.min(MAX_YEAR - 1, Math.floor(a));
  return lerp(YEAR_HEIGHT_M[i], YEAR_HEIGHT_M[i + 1], a - i);
}

export class Experience {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly env = new Environment();
  private readonly tree = new SpruceTree();
  private readonly ui = new UI();
  private readonly audio = new AudioFx();
  private readonly tracker: HandTracker;
  private readonly gestures = new GestureEngine();

  private composer!: EffectComposer;
  private bloomPass!: UnrealBloomPass;

  private qualityKey: QualityKey = 'medium';
  private quality: QualityPreset = QUALITY.medium;

  private state: State = 'title';
  private currentYear = 0;
  private planTarget = 0;
  private growthBusy = false;
  private growthAnim: GrowthAnim | null = null;
  private preDelay: { t: number; dur: number; target: number } | null = null;
  private subliDelay = -1;
  private subT = 0;
  private finale: FinaleParticles | null = null;

  private seed: THREE.Group;
  private seedMesh: THREE.Mesh;
  private seedGlow: THREE.Sprite;
  private seedLight: THREE.PointLight;
  private seedMode: SeedMode = 'none';
  private seedTargetWorld = new THREE.Vector3();
  private seedHoverNdc = { x: SEED_SPAWN_NDC.x, y: SEED_SPAWN_NDC.y };

  private landing: { t: number; dur: number; from: THREE.Vector3; to: THREE.Vector3; arc: number } | null = null;
  private landingHold = -1;

  private cam = { az: 0.46, elev: 0.2, dist: 1.32, lookY: 0.2 };
  private orbit = { az: 0, elev: 0, zoom: 0 };

  private mouseNdc = { x: 0, y: 0 };
  private mouseDown = false;
  private mouseHist: { t: number; x: number; y: number }[] = [];
  private drag: { x: number; y: number } | null = null;
  private mouseActiveAt = 0;
  private lastActivityAt = 0;
  private finaleBarIdle = false;

  private latestFrame: FrameData | null = null;
  private gOut!: GestureOutput;
  private frameTick = 0;

  private paused = false;
  private lastNow = 0;
  private time = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private fpsWindowT = 0;
  private fpsValue = 0;
  private lowFpsStreak = 0;
  private autoDowngraded = false;
  /** 帧率自适应：平滑调节像素比上限与粒子渲染密度（保护 Retina 高分屏流畅度） */
  private adaptivePixelRatioCap = 2;
  private adaptiveDensity = 1;

  private cameraBusy = false;
  private previewOn = false;
  private calibDone = false;
  private calib: {
    phase: 'open' | 'pinch';
    t: number;
    openSamples: number[];
    openRatio: number;
    minPinch: number;
  } | null = null;
  private lastThrowToastAt = -1e9;
  private lastDeniedToastAt = -1e9;

  private envCur: EnvParams = envClone(palettes.cold);
  private envTmp: EnvParams = envClone(palettes.cold);
  private crownWarm = 0;
  private moundGlow = 0;
  private envNightK = 0;
  private finaleSpreadTarget = 0;
  private finaleSpread = 0;
  private pointerStrength = 0;
  private finalePointer = { x: 0, y: 0 };
  private finaleDecor: FinaleDecor | null = null;
  private readonly gallery = new PhotoGallery();
  private finaleMode: FinaleMode = 'gather';
  private finaleDemo = false;
  private demoIndex = 0;
  private demoTimer = 0;
  private lastLogState = '';

  // 临时对象
  private readonly v3 = new THREE.Vector3();
  private readonly v3b = new THREE.Vector3();
  private readonly ray = new THREE.Raycaster();

  constructor(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    this.renderer = renderer;
    this.camera = camera;
    this.tracker = new HandTracker(document.getElementById('camVideo') as HTMLVideoElement);

    this.env.scene.add(this.tree.group);
    this.env.scene.add(this.gallery.group);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // ---- 种子
    this.seed = new THREE.Group();
    const seedGeo = new THREE.SphereGeometry(0.0105, 20, 14);
    seedGeo.scale(0.82, 1.32, 0.82);
    const seedMat = new THREE.MeshStandardMaterial({
      color: 0x6f4726,
      emissive: 0xffa64a,
      emissiveIntensity: 0.5,
      roughness: 0.5,
      metalness: 0.05,
    });
    this.seedMesh = new THREE.Mesh(seedGeo, seedMat);
    this.seedMesh.castShadow = false;
    const glowTex = makeGlowTexture();
    const glowMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffc27a,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.seedGlow = new THREE.Sprite(glowMat);
    this.seedGlow.scale.set(0.06, 0.06, 1);
    this.seedLight = new THREE.PointLight(0xffb266, 0.16, 0.9, 1.6);
    this.seed.add(this.seedMesh, this.seedGlow, this.seedLight);
    this.seed.visible = false;
    this.env.scene.add(this.seed);

    this.setupComposer();
    this.bindUi();
    try {
      const saved = localStorage.getItem('xg_pinch_v1');
      if (saved) {
        const v = JSON.parse(saved) as { down?: number; up?: number };
        if (typeof v.down === 'number' && typeof v.up === 'number') {
          this.gestures.setPinchThresholds(v.down, v.up);
        }
      }
    } catch {
      /* 本地存储不可用时使用默认阈值 */
    }
    this.applyQuality(this.qualityKey, true);
    this.initTitleLook();
    this.gOut = this.gestures.update(0, null, 0);
  }

  // ================================================================ 初始化
  private setupComposer() {
    const size = new THREE.Vector2(window.innerWidth, window.innerHeight);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.env.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(size, 0.46, 0.62, 0.8);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  private bindUi() {
    const on = (id: string, fn: (e: Event) => void) => {
      const el = document.getElementById(id);
      el?.addEventListener('click', fn);
    };
    on('btnStart', () => this.startExperience(true));
    on('btnStartMouse', () => this.startExperience(false));
    on('btnCalibOk', () => this.ui.showCalib(false));
    on('btnCam', () => {
      if (this.tracker.cameraOn) this.disableCamera();
      else void this.enableCamera();
    });
    on('btnPreview', () => void this.togglePreview());
    on('btnCalib', () => this.startCalibration());
    on('btnCalibCancel', () => this.stopCalibration());
    const toggleSound = () => {
      this.audio.setMuted(!this.audio.muted);
      this.ui.setSoundLabel(!this.audio.muted);
    };
    on('btnSound', toggleSound);
    on('btnImmersiveSound', toggleSound);
    on('btnImmersiveMenu', () => {
      const app = document.getElementById('app');
      const open = app?.classList.toggle('controls-open') ?? false;
      this.ui.btnImmersiveMenu.classList.toggle('active', open);
      this.wakeFinaleBar();
    });
    on('edgePrev', () => {
      if (this.gallery.getMode() === 'gallery') this.gallery.prev();
      this.wakeFinaleBar();
    });
    on('edgeNext', () => {
      if (this.gallery.getMode() === 'gallery') this.gallery.next();
      this.wakeFinaleBar();
    });
    on('btnRestart', () => this.restart());
    on('btnFinaleRestart', () => this.restart());
    document.querySelectorAll<HTMLButtonElement>('#finaleBar [data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        if (act === 'demo') this.setFinaleDemo(!this.finaleDemo);
        else if (act) this.setFinaleMode(act as FinaleMode);
      });
    });
    const photoInput = document.getElementById('photoInput') as HTMLInputElement | null;
    on('btnUploadPhotos', () => photoInput?.click());
    photoInput?.addEventListener('change', () => {
      const files = photoInput.files;
      if (files && files.length) {
        const n = this.gallery.uploadFiles(files);
        this.ui.toast(`已载入 ${n} 张记忆照片`, 1800);
      }
      photoInput.value = '';
    });

    const qSel = document.getElementById('qualitySelect') as HTMLSelectElement | null;
    qSel?.addEventListener('change', () => {
      this.applyQuality(qSel.value as QualityKey);
      this.ui.toast(`画质已切换为「${this.quality.label}」`);
    });

    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    window.addEventListener('pointercancel', () => {
      if (this.mouseDown && this.state === 'holding' && this.seedMode === 'mouse') this.onPointerUp(null);
      this.mouseDown = false;
      this.drag = null;
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.state !== 'finale') return;
        e.preventDefault();
        if (this.gallery.getMode() === 'gallery') {
          if (e.deltaY > 0) this.gallery.next();
          else this.gallery.prev();
        } else {
          this.orbit.zoom = clamp(this.orbit.zoom + e.deltaY * 0.0016, -2.0, 2.6);
        }
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => this.onVisibility());
    window.addEventListener('blur', () => {
      this.mouseDown = false;
      this.drag = null;
    });
  }

  start() {
    this.onResize();
    this.lastNow = 0;
    requestAnimationFrame((t) => this.tick(t));
  }

  /** 当前生效的像素比：受画质档位与自适应上限共同约束 */
  private effectivePixelRatio() {
    const cap = Math.min(this.quality.maxPixelRatio, this.adaptivePixelRatioCap);
    return Math.min(window.devicePixelRatio || 1, cap);
  }

  private onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    const pr = this.effectivePixelRatio();
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w, h);
    this.ui.resize();
    this.updatePointScale();
  }

  private pointScale() {
    const bufferH = window.innerHeight * this.effectivePixelRatio();
    return bufferH / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
  }

  private updatePointScale() {
    if (!this.finale) return;
    this.finale.setPointScale(this.pointScale(), this.camera.aspect);
    this.finaleDecor?.setPointScale(this.pointScale());
  }

  private applyQuality(key: QualityKey, first = false) {
    const q = QUALITY[key] ?? QUALITY.medium;
    this.qualityKey = key;
    this.quality = q;
    this.env.setSnowCount(q.snowCount);
    this.env.setShadowQuality(q.shadows, q.shadowMapSize);
    this.tree.setShadows(q.shadows, q.needleShadow);
    this.bloomPass.enabled = q.bloom;
    this.bloomPass.strength = q.bloomStrength;
    this.adaptivePixelRatioCap = q.maxPixelRatio;
    this.adaptiveDensity = 1;
    this.finale?.setDensity(this.adaptiveDensity);
    if (!first) this.onResize();
    else {
      const pr = this.effectivePixelRatio();
      this.renderer.setPixelRatio(pr);
      this.composer.setPixelRatio(pr);
    }
    const sel = document.getElementById('qualitySelect') as HTMLSelectElement | null;
    if (sel && sel.value !== key) sel.value = key;
  }

  private initTitleLook() {
    this.state = 'title';
    this.currentYear = 0;
    this.planTarget = 0;
    this.growthBusy = false;
    this.growthAnim = null;
    this.preDelay = null;
    this.subliDelay = -1;
    this.subT = 0;
    this.tree.setOpacity(1);
    this.tree.setWarmEmissive(0);
    this.tree.setBlend(0, 0, 0);
    this.tree.group.visible = false;
    this.seed.visible = false;
    this.landing = null;
    this.landingHold = -1;
    this.crownWarm = 0;
    this.moundGlow = 0;
    this.envNightK = 0;
    this.cam = { az: 0.5, elev: 0.21, dist: 1.95, lookY: 0.3 };
    this.orbit = { az: 0, elev: 0, zoom: 0 };
    this.gestures.enterStage('idle', 0);
    document.getElementById('app')?.classList.remove('finale-mode', 'controls-open');
    this.ui.setFinaleVisible(false);
    this.ui.setFinaleCopyVisible(false);
    this.ui.setImmersiveDock(false);
    this.ui.setGalleryEdges(false);
    this.ui.finaleBar.classList.remove('idle');
    this.finaleBarIdle = false;
    this.ui.showGestureHud(false);
    this.ui.showTitle(true);
    this.ui.setHudVisible(false);
    this.ui.setPrompt('', '');
    this.calib = null;
    this.ui.showCalibPanel(false);
  }

  // ================================================================ 体验流程
  private startExperience(withCamera: boolean) {
    if (this.state !== 'title') return;
    this.audio.start();
    this.ui.setSoundLabel(!this.audio.muted);
    this.ui.showTitle(false);
    this.ui.setHudVisible(true);
    this.calibDone = false;
    this.enterPickup();
    if (withCamera) void this.enableCamera();
    else {
      this.ui.setCameraState(false, '仅键鼠模式');
    }
  }

  private enterPickup() {
    this.state = 'pickup';
    this.seedMode = 'none';
    this.seed.visible = false;
    this.gestures.enterStage('pickup', performance.now());
    this.ui.setPhase('荒芜雪原', '尚未播种');
    this.ui.showGestureHud(false);
    this.refreshPickupPrompt();
  }

  private refreshPickupPrompt() {
    const cam = this.tracker.cameraOn;
    this.ui.setPrompt(
      '轻轻捏起这一粒种子',
      cam ? '指尖靠近时会出现进度环；也可以按 空格 或按住鼠标拾取' : '未启用摄像头：按 空格 拾取，或按住鼠标拖动种子',
    );
  }

  /** 手势校准：第 1 步张开手掌测基准 → 第 2 步捏合测最小距离 → 换算个人捏合阈值（写入本地存储） */
  private startCalibration() {
    this.ui.showCalib(false);
    if (!this.tracker.cameraOn) {
      this.ui.toast('请先开启摄像头，再做一次手势校准', 2200);
      return;
    }
    this.calib = { phase: 'open', t: 0, openSamples: [], openRatio: 0, minPinch: 9 };
    this.ui.showCalibPanel(true);
    this.ui.setCalibPanel('手势校准 · 第 1 步 / 2', '把一只手自然张开，掌心朝向摄像头，保持约 1 秒', 0, '正在等待张开的手掌…');
  }

  private stopCalibration() {
    if (!this.calib) return;
    this.calib = null;
    this.ui.showCalibPanel(false);
    this.gestures.onVisibilityResume();
  }

  private updateCalibration(dt: number) {
    const c = this.calib;
    if (!c) return;
    const hands = this.latestFrame?.hands ?? [];
    c.t += dt;
    if (c.phase === 'open') {
      if (hands.length) {
        let best = hands[0];
        for (const h of hands) if (h.fingers > best.fingers) best = h;
        if (best.fingers >= 3 && best.pinchRatio > 0.5) c.openSamples.push(best.pinchRatio);
      }
      this.ui.setCalibPanel(
        '手势校准 · 第 1 步 / 2',
        '把一只手自然张开，掌心朝向摄像头，保持约 1 秒',
        c.t / 1.1,
        hands.length ? '已检测到手，继续保持张开…' : '未检测到手：请把一只手放进画面中央',
      );
      if (c.t >= 1.1) {
        if (c.openSamples.length < 6) {
          c.t = 0;
          c.openSamples = [];
          this.ui.toast('没有稳定识别到张开的手，请重试第 1 步', 2200);
          return;
        }
        c.openSamples.sort((a, b) => a - b);
        c.openRatio = c.openSamples[Math.floor(c.openSamples.length / 2)];
        c.phase = 'pinch';
        c.t = 0;
        c.minPinch = 9;
        this.ui.setCalibPanel(
          '手势校准 · 第 2 步 / 2',
          '把拇指与食指指尖贴在一起（像捏起一颗小种子），保持约 2 秒',
          0,
          `张开基准 ${c.openRatio.toFixed(2)} · 等待捏合…`,
        );
      }
      return;
    }
    if (hands.length) {
      const m = Math.min(...hands.map((h) => h.pinchRatio));
      if (m < c.minPinch) c.minPinch = m;
    }
    this.ui.setCalibPanel(
      '手势校准 · 第 2 步 / 2',
      '把拇指与食指指尖贴在一起（像捏起一颗小种子），保持约 2 秒',
      c.t / 2.0,
      `张开基准 ${c.openRatio.toFixed(2)} · 当前最小捏合值 ${c.minPinch < 8 ? c.minPinch.toFixed(2) : '--'}`,
    );
    if (c.t >= 2.0) this.finishCalibration(c);
  }

  private finishCalibration(c: {
    phase: 'open' | 'pinch';
    t: number;
    openSamples: number[];
    openRatio: number;
    minPinch: number;
  }) {
    const open = c.openRatio;
    const pin = c.minPinch;
    if (!(pin < 8) || pin > open * 0.78 || open - pin < 0.1) {
      c.phase = 'open';
      c.t = 0;
      c.openSamples = [];
      c.minPinch = 9;
      this.ui.toast('没有捕捉到明显的捏合变化，已回到第 1 步，请再试一次', 2600);
      return;
    }
    const down = Math.min(0.62, Math.max(0.3, pin + 0.35 * (open - pin)));
    const up = Math.max(down + 0.12, Math.min(0.88, down + 0.3 * (open - down)));
    this.gestures.setPinchThresholds(down, up);
    try {
      localStorage.setItem('xg_pinch_v1', JSON.stringify({ down, up }));
    } catch {
      /* 忽略存储失败 */
    }
    this.calib = null;
    this.ui.showCalibPanel(false);
    this.ui.toast(`校准完成：指尖距离低于 ${down.toFixed(2)} 捏合、高于 ${up.toFixed(2)} 松开`, 3200);
    this.gestures.onVisibilityResume();
    console.log(
      `[向光而生] 手势校准完成：张开基准=${open.toFixed(2)} 最小捏合=${pin.toFixed(2)} → down=${down.toFixed(2)} up=${up.toFixed(2)}`,
    );
  }

  private beginHolding(mode: SeedMode, ndc: { x: number; y: number }) {
    if (this.state !== 'pickup') return;
    this.state = 'holding';
    this.seedMode = mode;
    this.gestures.enterStage('holding', performance.now());
    this.seedHoverNdc = { x: ndc.x, y: ndc.y };
    const world = this.ndcToSeedPlane(ndc);
    this.seed.position.copy(world);
    this.seedTargetWorld.copy(world);
    this.seed.visible = true;
    this.ui.addStreak(ndc, this.moundNdc(), '#ffe0b0', 360, 0.05);
    this.audio.pickup();
    this.ui.setPhase('手中种子', '尚未播种');
    this.ui.setPrompt(
      '把它放进土里，从此有了等待',
      mode === 'keyboard' ? '再按 空格 投出种子' : mode === 'mouse' ? '按住并向下拖动，然后松开；或按 空格 投出' : '拇指与食指张开即松手；只松手不向下挥动不会投出',
    );
    this.ui.showGestureHud(false);
  }

  private failThrow = (msg: string) => {
    const now = performance.now();
    if (now - this.lastThrowToastAt < 1700) return;
    this.lastThrowToastAt = now;
    this.ui.toast(msg, 1900);
  };

  private doThrow(mode: SeedMode, fromNdc?: { x: number; y: number }) {
    if (this.state !== 'holding') return;
    const from = this.seed.position.clone();
    let to = new THREE.Vector3(0.0, 0.032, 0.0);
    if (fromNdc) {
      const ground = this.ndcToGround(fromNdc, 0.032);
      const r = Math.hypot(ground.x, ground.z);
      if (r > 0.11) {
        ground.x *= 0.11 / r;
        ground.z *= 0.11 / r;
      }
      ground.y = 0.032;
      to = ground;
    }
    const dist = from.distanceTo(to);
    const arc = 0.22 + dist * 0.16;
    this.landing = { t: 0, dur: 0.62, from, to, arc };
    this.state = 'landing';
    this.seedMode = 'none';
    this.gestures.enterStage('idle', performance.now());
    this.ui.setPhase('种子落地', '尚未播种');
    this.ui.setPrompt('种子落向土地…', '');
    this.ui.showGestureHud(false);
    void mode;
  }

  private enterGrowth() {
    this.state = 'growth';
    this.currentYear = 0;
    this.planTarget = 0;
    this.growthBusy = false;
    this.growthAnim = null;
    this.preDelay = null;
    this.subliDelay = -1;
    this.gestures.enterStage('growth', performance.now());
    this.tree.setBlend(0, 0, 0);
    this.tree.group.visible = false;
    this.tree.setOpacity(1);
    this.tree.setWarmEmissive(0);
    this.crownWarm = 0;
    this.ui.setPhase('成长中', '第 0 年');
    this.ui.setPrompt(
      '用手势选择目标树龄：单手 1–5 指，双手合计 6–10 指',
      '数字键 1–9 对应第 1–9 年，0 对应第 10 年',
    );
    this.ui.showGestureHud(false);
  }

  private handleYearRequest(target: number, sourceNdc?: { x: number; y: number } | null) {
    if (this.state !== 'growth') return;
    if (this.growthBusy || this.subliDelay >= 0) {
      this.ui.toast(`正在经历第 ${this.growthAnim?.year ?? this.planTarget} 年，暂不接收新的树龄`, 1500);
      return;
    }
    if (target < this.currentYear) {
      this.ui.toast(`第 ${target} 年已经走过，树不会倒退`, 1800);
      return;
    }
    if (target === this.currentYear) {
      this.ui.toast(`现在正是第 ${this.currentYear} 年`, 1600);
      return;
    }
    if (target > MAX_YEAR) return;
    this.planTarget = target;
    this.growthBusy = true;
    this.preDelay = { t: 0, dur: 0.46, target };
    const from = sourceNdc ?? { x: 0, y: -0.55 };
    this.ui.addStreak(from, this.moundNdc(), '#ffd08a', 470, 0.1);
    this.audio.yearWarm();
    this.moundGlow = Math.max(this.moundGlow, 1.0);
    this.ui.setPrompt(`第 ${target} 年的暖光正落入土地…`, this.currentYear > 0 ? `从第 ${this.currentYear} 年出发` : '');
    console.log(`[向光而生] 目标树龄=${target} 当前=${this.currentYear} plan=${this.planTarget}`);
  }

  private startYearAnim(year: number, fast: boolean) {
    const dur = fast ? SKIP_YEAR_DURATION : YEAR_DURATION;
    this.growthAnim = { year, from: year - 1, to: year, t: 0, dur, fast };
    this.ui.setPhase(fast ? '四季蒙太奇' : '四季流转', `第 ${year} 年`);
  }

  private completeYear() {
    const anim = this.growthAnim;
    if (!anim) return;
    const year = anim.year;
    this.growthAnim = null;
    this.currentYear = year;
    this.tree.setBlend(year, year, 0);
    this.audio.yearDone();
    const plan = this.planTarget;
    console.log(`[向光而生] 第 ${year} 年完成，高度 ${formatHeight(YEAR_HEIGHT_M[year])}`);
    if (year < plan) {
      // 中间年份用加速四季蒙太奇补过，目标年份完整播放
      const next = year + 1;
      const fast = next < plan;
      this.startYearAnim(next, fast);
      return;
    }
    this.growthBusy = false;
    if (year === MAX_YEAR) {
      this.subliDelay = POST_YEAR10_PAUSE;
      this.ui.setPrompt('第十年停驻。最初埋下种子的地方，有光正在醒来…', '');
      this.ui.setPhase('停驻', '第 10 年 · 约 2.02 m');
    } else {
      this.ui.setPrompt(
        `第 ${year} 年已长成，约 ${formatHeight(YEAR_HEIGHT_M[year])}`,
        '继续做数字手势选择下一年，或按数字键；没有输入时树会停在这一年',
      );
    }
  }

  private beginSublimation() {
    this.subliDelay = -1;
    this.state = 'sublimation';
    this.subT = 0;
    this.tree.group.rotation.set(0, 0, 0);
    this.gestures.enterStage('idle', performance.now());
    this.ui.showGestureHud(false);
    this.ui.setFinaleVisible(false);
    this.ui.setPhase('原位升华', '第 10 年 · 约 2.02 m');
    this.ui.setPrompt('十年之后，同一棵树在原地化作金色星光…', '');

    const rand = mulberry32(FIXED_SEED);
    const sample = this.tree.sampleSurface(this.quality.particleCount, rand);
    this.finale?.dispose();
    this.finale = new FinaleParticles(sample, FIXED_SEED);
    this.finale.setDensity(this.adaptiveDensity);
    this.finale.setPointScale(this.pointScale(), this.camera.aspect);
    this.finale.showParticles(false);
    this.finale.showStar(false, 0.001, 0);
    this.finale.showRibbons(false, 0);
    this.finale.setOrb(0, 0.05, 0.1, 0.2, 0);
    this.env.scene.add(this.finale.group);
    this.finaleDecor?.dispose();
    this.finaleDecor = new FinaleDecor(sample, FIXED_SEED);
    this.finaleDecor.setPointScale(this.pointScale());
    this.env.scene.add(this.finaleDecor.group);
    this.finaleDecor.setVisible(false);
    this.gallery.setMode('hidden');
    this.audio.chime([261.63, 392.0], 2.6, 0.035, 0.2);
    console.log(`[向光而生] 升华开始：粒子数=${this.finale.particleCount}（采样自第 10 年实体树表面）`);
  }

  private enterFinale() {
    this.state = 'finale';
    this.gestures.enterStage('finale', performance.now());
    this.finaleSpreadTarget = 0;
    this.finaleSpread = 0;
    this.pointerStrength = 0;
    this.ui.setPhase('星光圣诞树', '第 10 年 · 金色星光');
    document.getElementById('app')?.classList.add('finale-mode');
    this.ui.setFinaleVisible(true);
    this.ui.setFinaleCopyVisible(true);
    this.ui.setImmersiveDock(true);
    this.wakeFinaleBar();
    this.ui.setSoundLabel(!this.audio.muted);
    this.ui.setPrompt(
      '✊ 汇聚 · 🖐 星海照片 · 👌 画廊 · ✌️ 飘雪流星 · ☝️ 烟花',
      '数字键 1–6 切换特效 / 空格循环演示 · 拖拽 360° 旋转 · 滚轮切图 · R 重开',
    );
    this.audio.finale();
    if (this.finale) {
      this.finale.showParticles(true);
      this.finale.setReveal(1);
      this.finale.setExpand(0);
      this.finale.setSpread(0);
      this.finale.setOpacity(1);
      this.finale.setOrb(0, 0, 0, 0.1, 0);
      this.finale.showStar(true, 1, 1);
      this.finale.showRibbons(true, 1);
    }
    this.finaleDecor?.setVisible(true);
    this.setFinaleMode('gather');
    console.log('[向光而生] 进入最终互动：树龄固定为第 10 年，粒子手势不再改变树龄');
  }

  private setFinaleDemo(on: boolean) {
    this.finaleDemo = on;
    if (on) {
      this.demoTimer = 4.2;
      this.ui.toast('自动循环演示已开启：按 1–5 或空格可随时接管', 1800);
    }
    this.syncFinaleButtons();
  }

  private syncFinaleButtons() {
    document.querySelectorAll<HTMLButtonElement>('#finaleBar [data-act]').forEach((btn) => {
      const act = btn.dataset.act;
      btn.classList.toggle('active', act === 'demo' ? this.finaleDemo : act === this.finaleMode && !this.finaleDemo);
    });
  }

  /** 切换终章 5 种动作（含放大金色树与新增特效） */
  private setFinaleMode(mode: FinaleMode) {
    if (this.state !== 'finale' || !this.finale || !this.finaleDecor) return;
    this.finaleMode = mode;
    const fin = this.finale;
    const decor = this.finaleDecor;
    const treeLike = mode === 'gather' || mode === 'victory' || mode === 'firework';
    const spreadVal = mode === 'spread' ? 1 : mode === 'gallery' ? 0.28 : 0;
    this.finaleSpreadTarget = spreadVal;
    fin.setHeart(0);
    decor.setTreeDecor(treeLike);
    decor.setVictory(mode === 'victory');
    decor.setFirework(mode === 'firework');
    fin.showRibbons(true, 1);
    fin.showStar(true, 1, 1);
    this.gallery.setMode(mode === 'spread' ? 'float' : mode === 'gallery' ? 'gallery' : 'hidden');
    this.ui.setGalleryEdges(mode === 'gallery');
    // 手势 / 动作切换的星光音效与确认光环
    this.audio.starlight();
    this.ui.pulseConfirmRing();
    this.wakeFinaleBar();

    const prompts: Record<FinaleMode, [string, string]> = {
      gather: ['✊ 粒子汇聚成金色圣诞树', '握拳(键1)汇聚 · 拖拽 360° 旋转 · 滚轮缩放'],
      spread: ['🖐 星海炸裂 · 拍立得记忆照片悬浮', '张掌(键2) · 上传照片可替换 · 拖拽旋转视角'],
      gallery: ['👌 3D 拍立得聚焦画廊', '点击/滚轮/左右键切图 · 照片始终正面朝向你'],
      victory: ['✌️ 漫天飘雪 · 暖金极光幕 · 金色流星雨', '比耶(键4) · 拖拽 360° 旋转 · 滚轮缩放'],
      firework: ['☝️ 升空拖尾烟花 · 惊喜爱心礼花 · 指尖流光', '食指(键5) · 手部/鼠标移动带动指尖金色流光'],
    };
    this.ui.setPrompt(prompts[mode][0], prompts[mode][1]);
    if (mode === 'spread' || mode === 'gallery') this.audio.spread();
    else if (mode === 'gather') this.audio.gather();
    else this.audio.chime([523.25, 659.25, 783.99], 1.2, 0.03, 0.09);
    this.syncFinaleButtons();
  }

  private restart() {
    console.log('[向光而生] 重新开始：清理粒子、年度动画与手势锁存');
    this.finale?.dispose();
    this.finale = null;
    this.finaleDecor?.dispose();
    this.finaleDecor = null;
    this.gallery.setMode('hidden');
    this.finaleDemo = false;
    this.landing = null;
    this.growthAnim = null;
    this.preDelay = null;
    this.mouseDown = false;
    this.drag = null;
    this.mouseHist = [];
    this.ui.showCalib(false);
    this.initTitleLook();
  }

  // ================================================================ 摄像头
  private async enableCamera() {
    if (this.cameraBusy || this.tracker.cameraOn) return;
    this.cameraBusy = true;
    this.ui.setCameraState(false, '正在启动…');
    try {
      this.ui.showLoading('正在加载本地手势模型…');
      await this.tracker.initModel();
      this.ui.showLoading('正在请求摄像头权限…');
      await this.tracker.startCamera();
      this.ui.hideLoading();
      this.ui.setCameraState(true, '已开启 · 本地处理');
      this.ui.toast('摄像头已开启：画面只在本地识别，不上传、不录像', 2600);
      if (!this.calibDone) {
        this.ui.showCalib(true);
        this.calibDone = true;
        window.setTimeout(() => this.ui.showCalib(false), 11000);
      }
      if (this.state === 'pickup') this.refreshPickupPrompt();
      this.frameTick = 0;
    } catch (err) {
      this.ui.hideLoading();
      const name = (err as { name?: string })?.name ?? '';
      const denied = name === 'NotAllowedError' || name === 'SecurityError';
      this.ui.setCameraState(false, denied ? '权限被拒绝 · 键鼠模式' : '不可用 · 键鼠模式');
      const msg = denied
        ? '摄像头权限被拒绝：已进入键鼠模式，空格 / 鼠标 / 数字键仍可完整体验'
        : '未能开启摄像头：已进入键鼠模式，空格 / 鼠标 / 数字键仍可完整体验';
      this.ui.toast(msg, 3600);
      console.warn('[向光而生] 摄像头不可用：', err);
      if (this.previewOn) {
        this.previewOn = false;
        this.ui.setPreviewVisible(false);
      }
      if (this.state === 'pickup') this.refreshPickupPrompt();
    } finally {
      this.cameraBusy = false;
    }
  }

  private disableCamera() {
    this.tracker.stopCamera();
    this.latestFrame = null;
    if (this.calib) {
      this.calib = null;
      this.ui.showCalibPanel(false);
    }
    this.ui.setCameraState(false, '已停止');
    this.ui.toast('摄像头已停止，继续使用键鼠体验', 2000);
    if (this.previewOn) {
      this.previewOn = false;
      this.ui.setPreviewVisible(false);
    }
    if (this.state === 'pickup') this.refreshPickupPrompt();
    if (this.state === 'holding' && this.seedMode === 'gesture') {
      this.seedMode = 'keyboard';
      this.ui.setPrompt('摄像头已停止，种子仍在你手中', '再按 空格 投出种子');
    }
  }

  private async togglePreview() {
    if (this.previewOn) {
      this.previewOn = false;
      this.ui.setPreviewVisible(false);
      return;
    }
    if (!this.tracker.cameraOn) {
      await this.enableCamera();
      if (!this.tracker.cameraOn) return;
    }
    this.previewOn = true;
    this.ui.setPreviewVisible(true);
  }

  // ================================================================ 输入事件
  private updateMouseNdc(e: PointerEvent) {
    this.mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
    this.mouseNdc.y = -((e.clientY / window.innerHeight) * 2 - 1);
    this.mouseActiveAt = performance.now();
  }

  private onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    this.updateMouseNdc(e);
    if (this.state === 'pickup') {
      this.mouseDown = true;
      this.beginHolding('mouse', this.mouseNdc);
      this.mouseHist = [];
    } else if (this.state === 'holding') {
      this.mouseDown = true;
      if (this.seedMode === 'mouse' || this.seedMode === 'keyboard') {
        this.seedMode = 'mouse';
        this.seedHoverNdc = { x: this.mouseNdc.x, y: this.mouseNdc.y };
        this.mouseHist = [];
      }
    } else if (this.state === 'finale') {
      if (this.gallery.getMode() === 'gallery' && this.gallery.pick(this.mouseNdc.x, this.mouseNdc.y, this.camera)) {
        return;
      }
      this.drag = { x: e.clientX, y: e.clientY };
    }
  }

  private onPointerMove(e: PointerEvent) {
    this.updateMouseNdc(e);
    this.lastActivityAt = performance.now();
    this.wakeFinaleBar();
    if (this.drag && this.state === 'finale') {
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      this.drag = { x: e.clientX, y: e.clientY };
      this.orbit.az = this.orbit.az - dx * 0.0052;
      this.orbit.elev = clamp(this.orbit.elev + dy * 0.0032, -0.1, 0.42);
    }
    if (this.state === 'holding' && this.mouseDown && this.seedMode === 'mouse') {
      const now = performance.now();
      this.mouseHist.push({ t: now, x: this.mouseNdc.x, y: this.mouseNdc.y });
      while (this.mouseHist.length && now - this.mouseHist[0].t > 600) this.mouseHist.shift();
    }
  }

  private onPointerUp(_e: PointerEvent | null) {
    if (this.state === 'finale') this.drag = null;
    if (this.state === 'holding' && this.seedMode === 'mouse' && this.mouseDown) {
      this.mouseDown = false;
      const now = performance.now();
      const hist = this.mouseHist.filter((h) => now - h.t <= 320);
      if (hist.length >= 2) {
        const first = hist[0];
        const last = hist[hist.length - 1];
        const dt = Math.max(0.03, (last.t - first.t) / 1000);
        const vy = (last.y - first.y) / dt;
        const drop = last.y - first.y;
        if ((vy <= -TIMING.throwDownSpeed && drop <= -0.08) || drop <= -0.2) {
          this.doThrow('mouse', { x: last.x, y: last.y });
          this.mouseHist = [];
          return;
        }
      }
      this.failThrow('投掷未完成：按住种子向下拖动后再松手，或直接按 空格 投出');
    }
    this.mouseDown = false;
  }

  private onKeyDown(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'SELECT' || tag === 'INPUT') return;
    if (this.state === 'finale') this.wakeFinaleBar();
    const k = e.key;
    if (k === ' ' || e.code === 'Space') {
      e.preventDefault();
      if (this.state === 'title') {
        // 空格在标题页不做隐式开始，避免绕过“开始”按钮
        this.ui.toast('先点击「开始」或「仅用键盘鼠标体验」', 1600);
        return;
      }
      if (this.state === 'pickup') {
        this.beginHolding('keyboard', { x: SEED_SPAWN_NDC.x, y: SEED_SPAWN_NDC.y });
      } else if (this.state === 'holding') {
        this.doThrow('keyboard');
      } else if (this.state === 'finale') {
        const order: FinaleMode[] = ['gather', 'spread', 'gallery', 'victory', 'firework'];
        const idx = order.indexOf(this.finaleMode);
        this.setFinaleDemo(false);
        this.setFinaleMode(order[(idx + 1) % order.length]);
      }
      return;
    }
    if (k === 'r' || k === 'R') {
      if (this.state !== 'title') this.restart();
      return;
    }
    if (k === 'c' || k === 'C') {
      if (this.state !== 'title') void this.togglePreview();
      return;
    }
    if (this.state === 'finale' && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      if (this.gallery.getMode() === 'gallery') {
        if (k === 'ArrowLeft') this.gallery.prev();
        else this.gallery.next();
      }
      return;
    }
    if (k >= '0' && k <= '9') {
      const year = k === '0' ? 10 : Number(k);
      if (this.state === 'growth') {
        this.handleYearRequest(year, { x: 0, y: -0.55 });
      } else if (this.state === 'finale' && k >= '1' && k <= '6') {
        if (k === '6') this.setFinaleDemo(!this.finaleDemo);
        else {
          const map: FinaleMode[] = ['gather', 'spread', 'gallery', 'victory', 'firework'];
          this.setFinaleDemo(false);
          this.setFinaleMode(map[Number(k) - 1]);
        }
      } else if (this.state === 'finale') {
        this.ui.toast('最终星光形态下，数字键 1–6 切换特效，不再修改树龄', 1700);
      } else if (this.state === 'pickup' || this.state === 'holding' || this.state === 'landing') {
        this.ui.toast('先把种子种进土地，再选择树龄', 1700);
      }
    }
  }

  // ================================================================ 主循环
  private onVisibility() {
    if (document.hidden) {
      this.paused = true;
      this.mouseDown = false;
      this.drag = null;
      this.mouseHist = [];
      this.gestures.onVisibilityResume();
      if (this.calib) {
        this.calib = null;
        this.ui.showCalibPanel(false);
      }
      this.lastNow = 0;
      console.log('[向光而生] 页面隐藏：暂停时间线、动画与视频推理');
    } else {
      this.paused = false;
      this.lastNow = 0;
      this.frameTick = 0;
      this.gestures.onVisibilityResume();
      this.ui.showCalib(false);
      console.log('[向光而生] 页面恢复：重置时间戳与手势状态，等待重新布防');
    }
  }

  private tick(now: number) {
    requestAnimationFrame((t) => this.tick(t));
    if (document.hidden || this.paused) {
      this.lastNow = 0;
      return;
    }
    if (!this.lastNow) this.lastNow = now;
    let dt = (now - this.lastNow) / 1000;
    this.lastNow = now;
    if (dt <= 0) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;

    // ---- 手部推理（与渲染帧率解耦，按画质间隔抽帧）
    if (this.tracker.cameraOn) {
      if (this.frameTick % this.quality.detectIntervalFrames === 0) {
        const f = this.tracker.detect();
        if (f) this.latestFrame = f;
      }
      this.frameTick++;
    } else {
      this.latestFrame = null;
    }
    if (this.calib) {
      this.updateCalibration(dt);
      this.gOut = this.gestures.update(dt * 1000, null, now);
    } else {
      this.gOut = this.gestures.update(dt * 1000, this.latestFrame, now);
    }

    // ---- 状态更新
    switch (this.state) {
      case 'title':
        this.gOut = { ...this.gOut, pointer: this.gOut.pointer };
        break;
      case 'pickup':
        this.updatePickup(dt);
        break;
      case 'holding':
        this.updateHolding(dt);
        break;
      case 'landing':
        this.updateLanding(dt);
        break;
      case 'growth':
        this.updateGrowth(dt);
        break;
      case 'sublimation':
        this.updateSublimation(dt);
        break;
      case 'finale':
        this.updateFinale(dt);
        break;
    }

    // ---- 环境、灯光、树体外观
    this.updateEnvironment(dt);
    // ---- 氛围配乐：八音盒旋律与主题动机随主循环推进（页面隐藏时体验层暂停）
    this.audio.tick(dt);
    this.updateImmersive();

    // ---- 相机
    this.updateCamera(dt);

    // ---- 叠加层
    this.updateOverlay(dt);

    // ---- FPS 与自动降级
    this.updatePerf(dt);

    // ---- 渲染
    this.composer.render();

    // ---- 简短状态日志（状态变化时）
    if (this.state !== this.lastLogState) {
      this.lastLogState = this.state;
      console.log(`[向光而生] 阶段=${this.state} 树龄=${this.currentYear}`);
    }
  }

  private updatePickup(_dt: number) {
    const g = this.gOut;
    if (this.tracker.cameraOn) {
      let sub: string;
      if (!g.present) {
        sub = '把一只手放进画面；也可以用 空格 / 鼠标拾取';
      } else if (g.pinchStable) {
        sub = '已捏住种子';
      } else if (g.pinchRatio !== null && g.pinchCandidate && g.pinchRatio < this.gestures.pinchUp) {
        sub =
          g.pinchRatio < this.gestures.pinchDown
            ? '保持一下，种子马上出现…'
            : '再靠近一点：让拇指尖与食指尖贴在一起';
      } else {
        sub = '让拇指与食指指尖轻轻相贴；也可以用 空格 拾取';
      }
      this.ui.setPrompt('轻轻捏起这一粒种子', sub);
    }
    if (this.tracker.cameraOn && g.pinchStable) {
      this.beginHolding('gesture', g.pointer ?? { x: SEED_SPAWN_NDC.x, y: SEED_SPAWN_NDC.y });
    }
  }

  private updateHolding(dt: number) {
    const g = this.gOut;
    // 手势释放事件
    if (this.seedMode === 'gesture' && g.release) {
      if (g.release.valid) {
        this.doThrow('gesture', g.release.point);
        return;
      }
      this.failThrow('投掷未完成：先向下挥动，再松开捏合，种子仍在你手中');
    }
    // 目标位置
    let targetNdc: { x: number; y: number } | null = null;
    if (this.seedMode === 'gesture') {
      if (g.present && g.pinchStable && g.pointer) targetNdc = g.pointer;
    } else if (this.seedMode === 'mouse') {
      if (this.mouseDown) targetNdc = this.mouseNdc;
    } else if (this.seedMode === 'keyboard') {
      // 悬浮展示：轻微上下浮动
      targetNdc = { x: SEED_SPAWN_NDC.x, y: SEED_SPAWN_NDC.y + Math.sin(this.time * 1.8) * 0.025 };
    }
    if (targetNdc) {
      this.seedHoverNdc = { x: targetNdc.x, y: targetNdc.y };
      this.seedTargetWorld.copy(this.ndcToSeedPlane(targetNdc));
    }
    const lambda = this.seedMode === 'gesture' ? 16 : 20;
    this.seed.position.x = damp(this.seed.position.x, this.seedTargetWorld.x, lambda, dt);
    this.seed.position.y = damp(this.seed.position.y, this.seedTargetWorld.y, lambda, dt);
    this.seed.position.z = damp(this.seed.position.z, this.seedTargetWorld.z, lambda, dt);
    this.seedMesh.rotation.y += dt * 1.1;
    this.seedMesh.rotation.z = Math.sin(this.time * 1.6) * 0.18;
    const bob = 1 + Math.sin(this.time * 3.2) * 0.06;
    this.seedGlow.scale.setScalar(0.06 * bob);
    this.seedLight.intensity = 0.16 + Math.sin(this.time * 4.1) * 0.04;

    // 手部丢失时的非阻断提示
    if (this.seedMode === 'gesture') {
      const sub = g.present
        ? g.pinchStable
          ? '向下挥动，再松开手指'
          : '把手放回画面，重新捏住种子；或按 空格 投出'
        : '未检测到手：种子停在原地；把手放回画面重新捏合，或按 空格 投出';
      this.ui.setPrompt('把它放进土里，从此有了等待', sub);
    }
  }

  private updateLanding(dt: number) {
    if (this.landing) {
      const L = this.landing;
      L.t += dt;
      const k = clamp(L.t / L.dur, 0, 1);
      const pos = this.v3.copy(L.from).lerp(L.to, k);
      pos.y += Math.sin(Math.PI * k) * L.arc;
      this.seed.position.copy(pos);
      this.seedMesh.rotation.x += dt * 7;
      this.seedMesh.rotation.z += dt * 4;
      if (k >= 1) {
        this.seed.visible = false;
        this.env.spawnLandingEffect(L.to.x, L.to.z);
        this.audio.land();
        this.moundGlow = Math.max(this.moundGlow, 1.0);
        this.landing = null;
        this.landingHold = 0.95;
        this.ui.setPrompt('种子落入土地，雪尘轻轻扬起…', '');
      }
      return;
    }
    if (this.landingHold >= 0) {
      this.landingHold -= dt;
      if (this.landingHold <= 0) {
        this.landingHold = -1;
        this.enterGrowth();
      }
    }
  }

  private updateGrowth(dt: number) {
    const g = this.gOut;

    // 年度切换前的暖光延迟
    if (this.preDelay) {
      this.preDelay.t += dt;
      this.moundGlow = Math.max(this.moundGlow, 0.9 * (1 - this.preDelay.t / this.preDelay.dur));
      if (this.preDelay.t >= this.preDelay.dur) {
        const target = this.preDelay.target;
        this.preDelay = null;
        const nextYear = this.currentYear + 1;
        this.startYearAnim(nextYear, nextYear < target);
      }
    }

    // 年度动画推进
    if (this.growthAnim) {
      const a = this.growthAnim;
      a.t += dt;
      const u = clamp(a.t / a.dur, 0, 1);
      const prog = growthProgressInYear(u);
      this.tree.setBlend(a.from, a.to, prog);
      const season = this.seasonName(u);
      if (!a.fast) {
        this.ui.setPrompt(
          `正在经历第 ${a.year} 年 · ${season} · 约 ${formatHeight(lerp(YEAR_HEIGHT_M[a.from], YEAR_HEIGHT_M[a.to], prog))}`,
          `年末目标 ${formatHeight(YEAR_HEIGHT_M[a.to])}　·　这一年播放期间不接收新的树龄手势`,
        );
      } else {
        this.ui.setPrompt(`四季蒙太奇 · 第 ${a.year} 年 · ${season}`, `正在补过第 ${a.year} 年`);
      }
      if (u >= 1) this.completeYear();
    } else if (!this.growthBusy && this.subliDelay < 0) {
      // 静置：没有手势输入时停在这一年
      const year = this.currentYear;
      const seasonSub = this.buildGrowthSub(g);
      let main: string;
      if (year === 0) {
        main = '用手势选择目标树龄：单手 1–5 指，双手合计 6–10 指';
      } else {
        main = `第 ${year} 年 · 约 ${formatHeight(YEAR_HEIGHT_M[year])}　静候你的下一个树龄手势`;
      }
      this.ui.setPrompt(main, seasonSub);
    }

    // 第 10 年完成后的停顿 → 升华
    if (this.subliDelay >= 0) {
      this.subliDelay -= dt;
      if (this.subliDelay <= 0) {
        this.beginSublimation();
        return;
      }
    }

    // 手势 → 树龄
    if (g.yearEvent !== null) {
      if (this.growthBusy || this.preDelay || this.subliDelay >= 0) {
        console.log(`[向光而生] 忽略动画期间的手势树龄事件：${g.yearEvent}`);
      } else {
        const src = g.pointer ?? { x: 0, y: 0.2 };
        this.handleYearRequest(g.yearEvent, src);
      }
    }

    // 手势 HUD
    this.updateGrowthGestureHud(g);

    // 树冠累积暖光
    this.crownWarm = this.currentYear > 0 ? 0.12 + this.currentYear * 0.04 : 0.0;
    if (this.growthAnim && !this.growthAnim.fast) this.crownWarm += 0.06;
  }

  private buildGrowthSub(g: GestureOutput): string {
    if (!this.tracker.cameraOn) return '未启用摄像头：用数字键 1–9、0 选择树龄';
    if (!g.armed) {
      return g.present ? '请先把双手暂时移出画面约半秒，再重新做手势' : '手势重新布防中…';
    }
    if (g.present) {
      if (g.hands.length === 1) {
        return `识别到单手 ${g.fingersTotal} 指${g.fingersTotal === 0 ? '（握拳不选树龄）' : '（只计伸直竖起的手指）'}`;
      }
      return `识别到双手合计 ${g.fingersTotal} 指（6–10 指选择第 6–10 年）`;
    }
    return '没有检测到手：树会停在这一年，不会自动生长';
  }

  private updateGrowthGestureHud(g: GestureOutput) {
    if (!this.tracker.cameraOn || this.state !== 'growth') {
      this.ui.showGestureHud(false);
      return;
    }
    if (!g.armed) {
      this.ui.showGestureHud(false);
      return;
    }
    if (g.candidateYear !== null) {
      const y = g.candidateYear;
      this.ui.showGestureHud(true);
      this.ui.setGestureHud(
        String(y),
        `第 ${y} 年 · 约 ${formatHeight(YEAR_HEIGHT_M[y])}`,
        y === this.currentYear ? '保持中…（已是当前年份）' : '保持手势以确认',
        g.candidateProgress,
      );
    } else {
      this.ui.showGestureHud(false);
    }
  }

  private seasonName(u: number) {
    if (u < 0.22) return '春 · 雪融';
    if (u < 0.62) return '夏 · 拔节';
    if (u < 0.8) return '秋 · 针叶常绿';
    return '冬 · 休眠';
  }

  /** 音乐情绪随阶段与季节切换（P2） */
  private audioMood(): AudioMood {
    switch (this.state) {
      case 'sublimation':
        return 'sublimation';
      case 'finale':
        return 'finale';
      case 'growth':
        if (this.growthAnim) {
          const u = clamp(this.growthAnim.t / this.growthAnim.dur, 0, 1);
          if (u < 0.22) return 'spring';
          if (u < 0.62) return 'summer';
          if (u < 0.8) return 'autumn';
          return 'winter';
        }
        return 'winter';
      default:
        return 'barren';
    }
  }

  private updateSublimation(dt: number) {
    this.subT += dt;
    const t = this.subT;
    const H = YEAR_HEIGHT_M[MAX_YEAR];
    const fin = this.finale;
    if (!fin) return;

    // 环境夜色
    this.envNightK = smoothstep(1.5, 5.2, t);

    // 埋点暖光
    const seedWake = smoothstep(0.0, 0.8, t) * (1 - smoothstep(0.9, 2.2, t) * 0.55);
    this.moundGlow = 0.35 + seedWake * 1.2;

    // 种子之光沿树干上升
    const orbShow = smoothstep(ORB_START, ORB_START + 0.35, t) * (1 - smoothstep(ORB_REACH_TOP - 0.05, ORB_REACH_TOP + 0.25, t));
    if (orbShow > 0.001) {
      const u = clamp((t - ORB_START) / (ORB_REACH_TOP - ORB_START), 0, 1);
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      const y = lerp(0.07, H + 0.16, e);
      const x = Math.sin(e * Math.PI * 3.0) * 0.05 * (1 - e * 0.7);
      const z = 0.1 + Math.sin(e * Math.PI) * 0.16;
      const scale = 0.22 + 0.16 * smoothstep(0.0, 0.25, e) + 0.05 * Math.sin(t * 9);
      fin.setOrb(x, y, z, scale, orbShow);
    } else {
      fin.setOrb(0, 0, 0, 0.1, 0);
    }

    // 光沿树干点亮（树体自发光）
    const glow = smoothstep(0.75, 2.35, t) * 0.24 * (1 - 0.25 * smoothstep(2.4, 3.9, t));
    this.tree.setWarmEmissive(glow);

    // 树体消解
    const op = 1 - smoothstep(DISSOLVE_START, DISSOLVE_END, t);
    this.tree.setOpacity(op);
    if (op <= 0.002) {
      this.tree.group.visible = false;
    }

    // 粒子显形与扩散/汇聚
    const reveal = smoothstep(2.05, 3.75, t);
    fin.showParticles(t > 1.95);
    fin.setReveal(reveal);
    const expand = t < 3.35 ? smoothstep(2.15, 3.35, t) * 0.92 : 0.92 * (1 - smoothstep(3.35, 5.05, t));
    fin.setExpand(expand);

    // 树顶星与流光丝带
    const starK = clamp((t - ORB_REACH_TOP) / 0.55, 0, 1);
    if (t >= ORB_REACH_TOP) {
      fin.showStar(true, Math.max(0.001, easeOutBack(starK)), smoothstep(0, 0.4, starK));
    } else {
      fin.showStar(false, 0.001, 0);
    }
    const ribK = clamp((t - (ORB_REACH_TOP - 0.15)) / 1.5, 0, 1);
    fin.showRibbons(t > ORB_REACH_TOP - 0.15, ribK);

    // 文案
    if (t >= 5.0) this.ui.setFinaleCopyVisible(true);

    this.ui.setPrompt('十年之后，同一棵树在原地化作金色星光…', '暖光沿树干向上，枝梢从末梢松解为细小金粒');

    // 相机、粒子更新统一放到每帧末尾
    if (t >= SUBLI_DURATION) {
      this.enterFinale();
    }
  }

  private updateFinale(dt: number) {
    const fin = this.finale;
    if (!fin) return;
    const g = this.gOut;

    // 手势动作事件（6 种）
    if (g.actionEvent) {
      this.setFinaleDemo(false);
      this.setFinaleMode(g.actionEvent as FinaleMode);
    }
    // 竖掌左右挥手切图（OK 画廊）
    if (this.gallery.getMode() === 'gallery' && g.swipe) {
      if (g.swipe === 'right') this.gallery.next();
      else this.gallery.prev();
    }

    // 自动循环演示（键 7）
    if (this.finaleDemo) {
      this.demoTimer -= dt;
      if (this.demoTimer <= 0) {
        const order: FinaleMode[] = ['gather', 'spread', 'gallery', 'victory', 'firework'];
        this.demoIndex = (this.demoIndex + 1) % order.length;
        this.setFinaleMode(order[this.demoIndex]);
        this.demoTimer = 5.0;
      }
    }

    this.finaleSpread = damp(this.finaleSpread, this.finaleSpreadTarget, 2.6, dt);
    fin.setSpread(this.finaleSpread);

    // 指针：手部优先，其次鼠标
    const hasHand = g.present && g.pointer !== null;
    let px = this.finalePointer.x;
    let py = this.finalePointer.y;
    if (hasHand) {
      px = g.pointer!.x;
      py = g.pointer!.y;
      this.finalePointer.x = px;
      this.finalePointer.y = py;
    } else if (performance.now() - this.mouseActiveAt < 2200) {
      px = this.mouseNdc.x;
      py = this.mouseNdc.y;
      this.finalePointer.x = px;
      this.finalePointer.y = py;
    }
    const targetStrength = hasHand ? 1 : performance.now() - this.mouseActiveAt < 2200 ? 0.72 : 0;
    this.pointerStrength = damp(this.pointerStrength, targetStrength, 5, dt);
    fin.setPointer(px, py, this.pointerStrength, this.camera.aspect);
    this.finaleDecor?.emitFingertip(px, py, this.pointerStrength, this.camera);

    // 提示与手势 HUD
    if (this.tracker.cameraOn) {
      if (!g.armed) {
        this.ui.setPrompt(
          '✊ 握拳 · 🖐 张掌 · 👌 OK · ✌️ 比耶 · ☝️ 食指',
          g.present ? '请先把双手移出画面约半秒，再比手势（避免沿用第十年的手势）' : '手势重新布防中…',
        );
        this.ui.showGestureHud(false);
      } else if (g.candidateAction) {
        const names: Record<FinaleMode, string> = {
          gather: '汇聚成树', spread: '星海照片', gallery: '照片画廊',
          victory: '飘雪流星', firework: '烟花礼花',
        };
        this.ui.setPrompt('✊ 握拳 · 🖐 张掌 · 👌 OK · ✌️ 比耶 · ☝️ 食指', '保持手势以确认');
        this.ui.showGestureHud(true);
        this.ui.setGestureHud(g.candidateAction === 'spread' ? '掌' : '✦', names[g.candidateAction], '保持手势以确认', g.actionProgress);
      } else {
        this.ui.setPrompt(
          '✊ 握拳 · 🖐 张掌 · 👌 OK · ✌️ 比耶 · ☝️ 食指',
          '也可点击下方按钮 · 拖拽 360° 旋转 · 滚轮切图 / 缩放 · R 重开',
        );
        this.ui.showGestureHud(false);
      }
    }

    this.crownWarm = 0;
    this.moundGlow = 0.25;
  }

  // ================================================================ 环境 / 相机 / 叠加层
  /** 按年份与年内季节进度计算当年的天气小事件（P1） */
  private computeWeather(): WeatherState {
    const w: WeatherState = { ...CALM_WEATHER };
    if (this.state !== 'growth' || !this.growthAnim) return w;
    const year = this.growthAnim.year;
    const u = clamp(this.growthAnim.t / this.growthAnim.dur, 0, 1);
    const win = (a: number, b: number, ramp: number) =>
      smoothstep(a, a + ramp, u) * (1 - smoothstep(b - ramp, b, u));
    // 加速蒙太奇时压低天气强度，避免快速切换时闪烁
    const k = this.growthAnim.fast ? 0.45 : 1;

    switch (year) {
      case 1: // 融雪水洼：春季雪融，树旁出现浅水洼
        w.puddle = win(0.08, 0.62, 0.12) * k;
        break;
      case 3: // 风让幼苗弯曲再恢复
        w.wind = win(0.12, 0.74, 0.12) * 0.9 * k;
        break;
      case 5: // 薄霜与初雪（秋末入冬）
        w.frostBoost = win(0.62, 1.02, 0.14) * 0.55 * k;
        w.snowBoost = win(0.66, 1.02, 0.14) * 0.5 * k;
        break;
      case 7: // 冰晶、雾气与低角度冬阳
        w.iceGlint = win(0.56, 1.02, 0.14) * 0.9 * k;
        w.frostBoost = w.iceGlint * 0.4;
        w.snowBoost = win(0.62, 1.02, 0.14) * 0.3 * k;
        w.sunElevBias = -win(0.52, 1.02, 0.16) * 0.24 * k;
        break;
      case 8: // 风雪考验（主干不断，偏冬段起风雪）
        w.squall = win(0.62, 1.02, 0.14) * 0.9 * k;
        w.wind = w.squall * 1.05;
        w.snowBoost = w.squall * 0.9;
        break;
      case 9: // 雪后黎明，天光转暖
        w.dawn = win(0.58, 1.02, 0.16) * 0.85 * k;
        w.sunElevBias = -w.dawn * 0.14;
        break;
      case 10: // 安静停驻（雪缓、风轻），随后进入升华
        w.wind = -0.4 * k; // 抑制摆动
        break;
    }
    return w;
  }

  private updateEnvironment(dt: number) {
    const e = this.envCur;
    const weather = this.computeWeather();
    this.env.setWeather(weather);
    let nightK = 0;

    switch (this.state) {
      case 'title':
      case 'pickup':
      case 'holding': {
        copyEnv(e, palettes.cold);
        this.tree.setSeasonLook(e.foliageTint, e.frost, e.springFresh);
        break;
      }
      case 'landing': {
        copyEnv(e, palettes.cold);
        this.tree.setSeasonLook(e.foliageTint, e.frost, e.springFresh);
        break;
      }
      case 'growth': {
        if (this.growthAnim) {
          this.seasonEnv(this.growthAnim.t / this.growthAnim.dur, e);
          if (this.growthAnim.fast) {
            // 加速蒙太奇时压低季节色差，避免快速闪色显得机械
            envBlend(this.envTmp, [
              { env: e, w: 0.7 },
              { env: palettes.winter, w: 0.3 },
            ]);
            copyEnv(e, this.envTmp);
          }
        } else if (this.preDelay) {
          copyEnv(e, palettes.winter);
          envBlend(e, [
            { env: palettes.winter, w: 0.7 },
            { env: palettes.spring, w: 0.3 * clamp(this.preDelay.t / this.preDelay.dur, 0, 1) },
          ]);
        } else {
          copyEnv(e, palettes.winter);
        }
        this.tree.setSeasonLook(e.foliageTint, clamp(e.frost + weather.frostBoost, 0, 1.2), e.springFresh);
        break;
      }
      case 'sublimation': {
        nightK = this.envNightK;
        envBlend(e, [
          { env: palettes.winter, w: 1 - nightK },
          { env: palettes.night, w: nightK },
        ]);
        break;
      }
      case 'finale': {
        copyEnv(e, palettes.night);
        nightK = 1;
        break;
      }
    }

    this.moundGlow = Math.max(0, this.moundGlow - dt * 1.05);
    this.env.apply(e);

    // 树体微风摆动：生长阶段轻微摇曳，天气事件（风/风雪）加大摆幅，升华前收束回原位
    if (this.state === 'growth') {
      const wind = clamp(
        0.55 + e.snow * 0.65 + (this.growthAnim && !this.growthAnim.fast ? 0.15 : 0) + weather.wind * 2.1,
        0.15,
        3.2,
      );
      const g1 = Math.sin(this.time * 0.75) * 0.65 + Math.sin(this.time * 1.63 + 0.8) * 0.35;
      const g2 = Math.sin(this.time * 0.58 + 1.1);
      const amp = 0.011 * wind;
      this.tree.group.rotation.z = g1 * amp;
      this.tree.group.rotation.x = g2 * amp * 0.6;
    } else if (this.state === 'sublimation' || this.state === 'finale') {
      this.tree.group.rotation.z = damp(this.tree.group.rotation.z, 0, 5, dt);
      this.tree.group.rotation.x = damp(this.tree.group.rotation.x, 0, 5, dt);
    } else {
      this.tree.group.rotation.set(0, 0, 0);
    }
    this.renderer.toneMappingExposure = e.exposure;
    this.env.setMoundLight(this.state === 'title' ? 0 : this.moundGlow);

    // 树冠暖光
    if (this.state === 'sublimation' || this.state === 'finale') {
      this.env.setCrownGlow(0.2, YEAR_HEIGHT_M[MAX_YEAR] * 0.72, 2.4);
    } else if (this.state === 'growth' && this.currentYear > 0) {
      const h = this.tree.age > 0 ? heightAtAge(this.tree.age) : YEAR_HEIGHT_M[Math.max(1, this.currentYear)];
      this.env.setCrownGlow(this.crownWarm, h * 0.74, 0.5 + h * 0.85);
    } else {
      this.env.setCrownGlow(0, 0.3, 0.3);
    }

    // 粒子与末段更新
    if (this.finale && (this.state === 'sublimation' || this.state === 'finale')) {
      this.finale.update(dt, this.time, this.camera, 1, 1);
    }
    this.finaleDecor?.update(dt, this.time);
    if (this.state === 'finale') this.gallery.update(dt, this.time, this.camera);
    this.env.update(dt, this.time);

    // 种子发光呼吸
    if (this.seed.visible) {
      (this.seedGlow.material as THREE.SpriteMaterial).opacity = 0.3 + Math.sin(this.time * 3.4) * 0.06;
    }
    // 风声随季节和夜晚变化，音乐情绪随阶段/季节过渡
    this.audio.setWind(this.state === 'sublimation' || this.state === 'finale' ? 0.75 : e.snow * 0.6 + (this.state === 'growth' ? 0.25 : 0.15));
    this.audio.setMood(this.audioMood());
  }

  private seasonEnv(u: number, out: EnvParams) {
    const c = clamp(u, 0, 1);
    let a = SEASON_KEYS[0];
    let b = SEASON_KEYS[SEASON_KEYS.length - 1];
    for (let i = 0; i < SEASON_KEYS.length - 1; i++) {
      if (c >= SEASON_KEYS[i].u && c <= SEASON_KEYS[i + 1].u) {
        a = SEASON_KEYS[i];
        b = SEASON_KEYS[i + 1];
        break;
      }
    }
    const span = Math.max(1e-5, b.u - a.u);
    const t = smoothstep(0, 1, clamp((c - a.u) / span, 0, 1));
    envBlend(out, [
      { env: palettes[a.base], w: 1 - t },
      { env: palettes[b.base], w: t },
    ]);
  }

  private desiredCamera() {
    if (this.state === 'growth') {
      // 固定机位（不再随树高推拉）：小苗只有很小一点，随年龄慢慢长大占满画面；
      // 避免“先把小苗放大占满屏、后面长高时镜头拉远导致早先生长的部分看起来在缩小”。
      return {
        az: 0.36 + Math.sin(this.time * 0.18) * 0.022,
        elev: 0.09 + Math.sin(this.time * 0.13 + 0.5) * 0.006,
        dist: 3.5,
        lookY: 0.82,
      };
    }
    if (this.state === 'sublimation') {
      return { az: 0.34, elev: 0.13, dist: 5.15, lookY: 1.12 };
    }
    if (this.state === 'finale') {
      return {
        az: 0.34 + this.orbit.az,
        elev: clamp(0.13 + this.orbit.elev, 0.03, 0.6),
        dist: clamp(5.1 + this.orbit.zoom, 3.0, 8.8),
        lookY: 1.12,
      };
    }
    if (this.state === 'pickup' || this.state === 'holding') {
      return { az: 0.46, elev: 0.2, dist: 0.98, lookY: 0.105 };
    }
    if (this.state === 'landing') {
      return { az: 0.46, elev: 0.2, dist: 0.9, lookY: 0.085 };
    }
    return { az: 0.5, elev: 0.21, dist: 1.95, lookY: 0.3 };
  }

  private updateCamera(dt: number) {
    const d = this.desiredCamera();
    const lambda = this.state === 'title' ? 1.8 : 2.4;
    this.cam.az = damp(this.cam.az, d.az, lambda, dt);
    this.cam.elev = damp(this.cam.elev, d.elev, lambda, dt);
    this.cam.dist = damp(this.cam.dist, d.dist, lambda, dt);
    this.cam.lookY = damp(this.cam.lookY, d.lookY, lambda, dt);

    const ce = Math.cos(this.cam.elev);
    this.camera.position.set(
      Math.sin(this.cam.az) * ce * this.cam.dist,
      this.cam.lookY + Math.sin(this.cam.elev) * this.cam.dist,
      Math.cos(this.cam.az) * ce * this.cam.dist,
    );
    this.camera.lookAt(0, this.cam.lookY, 0);
    this.camera.updateMatrixWorld();
  }

  private updateOverlay(_dt: number) {
    const ui = this.ui;
    const g = this.gOut;
    ui.updateOverlay(_dt * 1000);
    const camOn = this.tracker.cameraOn;
    const hands = camOn ? g.hands : [];
    if (camOn) {
      const dh = this.calib ? this.latestFrame?.hands ?? [] : g.hands;
      const dr = dh.length ? Math.min(...dh.map((h) => h.pinchRatio)) : null;
      const fnames = ['拇', '食', '中', '无名', '小'];
      this.ui.setPreviewDebug(
        dh.length
          ? `捏合 ${dr!.toFixed(2)}（${this.gestures.pinchDown.toFixed(2)}/${this.gestures.pinchUp.toFixed(2)}）\n` +
            dh
              .map(
                (h) =>
                  `${h.side === 'Left' ? '左' : h.side === 'Right' ? '右' : '手'} ${h.fingers} 指：${h.flags
                    .map((f, i) => `${fnames[i]}${f ? '✓' : '×'}`)
                    .join(' ')}`,
              )
              .join('\n')
          : '未检测到手',
      );
    }
    let ring: { p: { x: number; y: number }; progress: number; color?: string } | null = null;
    let pointer: { x: number; y: number } | null = null;
    let pointerStr = 0;

    if (this.state === 'pickup' && camOn && g.present) {
      pointer = g.pointer;
      pointerStr = 0.3;
      if (g.pinchProgress > 0.02 && g.pinchProgress < 1 && g.pointer) {
        ring = { p: g.pointer, progress: g.pinchProgress };
      }
    } else if (this.state === 'holding' && camOn && g.present && this.seedMode === 'gesture') {
      pointer = g.pointer;
      pointerStr = 0.28;
    } else if (this.state === 'growth' && camOn && g.present) {
      pointer = g.pointer;
      pointerStr = 0.22;
      if (g.armed && g.candidateYear !== null && hands.length) {
        const cx = hands.reduce((s, h) => s + h.center.x, 0) / hands.length;
        const cy = hands.reduce((s, h) => s + h.center.y, 0) / hands.length;
        ring = { p: { x: cx, y: cy }, progress: g.candidateProgress };
      }
    } else if (this.state === 'finale') {
      const hasHand = camOn && g.present && g.pointer;
      if (hasHand) {
        pointer = g.pointer;
        pointerStr = this.pointerStrength;
        if (g.armed && g.candidateAction && hands.length) {
          const cx = hands.reduce((s, h) => s + h.center.x, 0) / hands.length;
          const cy = hands.reduce((s, h) => s + h.center.y, 0) / hands.length;
          ring = { p: { x: cx, y: cy }, progress: g.actionProgress, color: '#ffe0a8' };
        }
      } else {
        pointer = this.finalePointer;
        pointerStr = this.pointerStrength * 0.9;
      }
    }

    // 仅当确实有摄像头或最终阶段时才绘制手部光点
    if (hands.length > 0) {
      ui.drawHands(hands, pointer, pointerStr, ring, this.state === 'growth');
    } else if (this.state === 'finale' && pointerStr > 0.01) {
      ui.drawHands([], pointer, pointerStr, null);
    } else {
      ui.drawHands([], null, 0, ring);
    }
  }

  /** 鼠标活动时唤醒底部操作栏，并重置 3 秒空闲计时 */
  private wakeFinaleBar() {
    this.lastActivityAt = performance.now();
    if (this.finaleBarIdle) {
      this.finaleBarIdle = false;
      this.ui.finaleBar.classList.remove('idle');
    }
  }

  /** 沉浸模式：鼠标移开 3 秒后柔和隐去底部操作栏，移回时浮现 */
  private updateImmersive() {
    if (this.state !== 'finale') return;
    if (!this.finaleBarIdle && performance.now() - this.lastActivityAt > 3000) {
      this.finaleBarIdle = true;
      this.ui.finaleBar.classList.add('idle');
    }
  }

  private updatePerf(dt: number) {
    this.fpsAcc += dt;
    this.fpsFrames++;
    this.fpsWindowT += dt;
    if (this.fpsWindowT >= 0.5) {
      const fps = this.fpsFrames / this.fpsAcc;
      this.fpsValue = fps;
      this.ui.setFps(fps);
      this.fpsAcc = 0;
      this.fpsFrames = 0;
      this.fpsWindowT = 0;
      this.applyAdaptivePerf(fps);
      if (!this.autoDowngraded && fps < 24 && this.state !== 'title') {
        this.lowFpsStreak++;
        if (this.lowFpsStreak >= 6) {
          this.autoDowngraded = true;
          const next: QualityKey | null = this.qualityKey === 'high' ? 'medium' : this.qualityKey === 'medium' ? 'low' : null;
          if (next) {
            this.applyQuality(next);
            this.ui.toast(`帧率偏低，已自动切换到「${this.quality.label}」画质（交互与树形不受影响）`, 2800);
          }
        }
      } else if (fps >= 26) {
        this.lowFpsStreak = 0;
      }
    }
  }

  /**
   * 平滑帧率自适应：低于目标帧率时先收粒子密度、再降像素比上限；
   * 稳定高于目标帧率时缓慢回升，避免抖动。仅在终章/升华等重负载阶段调粒子密度。
   */
  private applyAdaptivePerf(fps: number) {
    if (this.state === 'title' || this.paused) return;
    const maxPr = this.quality.maxPixelRatio;
    const minPr = 0.85;
    const heavy = this.state === 'finale' || this.state === 'sublimation';
    let prCap = this.adaptivePixelRatioCap;
    let density = this.adaptiveDensity;
    let changed = false;

    if (fps < 50) {
      // 先减粒子密度，再收像素比
      if (heavy && density > 0.45) {
        density = Math.max(0.45, density - 0.08);
        changed = true;
      }
      if (fps < 44 && prCap > minPr) {
        prCap = Math.max(minPr, prCap - 0.15);
        changed = true;
      }
    } else if (fps >= 57) {
      // 回升更保守，留出余量防止来回震荡
      if (prCap < maxPr) {
        prCap = Math.min(maxPr, prCap + 0.05);
        changed = true;
      } else if (heavy && density < 1) {
        density = Math.min(1, density + 0.04);
        changed = true;
      }
    }
    if (!changed) return;
    this.adaptivePixelRatioCap = prCap;
    this.adaptiveDensity = density;
    const pr = this.effectivePixelRatio();
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.finale?.setDensity(this.adaptiveDensity);
    this.updatePointScale();
  }

  // ================================================================ 坐标工具
  private ndcToSeedPlane(ndc: { x: number; y: number }) {
    const p = this.v3b;
    // 交于 z = SEED_INTERACTION_PLANE_Z 的竖直平面
    p.set(ndc.x, ndc.y, 0.5).unproject(this.camera);
    const dir = p.sub(this.camera.position).normalize();
    const dz = dir.z;
    const t = Math.abs(dz) > 1e-4 ? (SEED_INTERACTION_PLANE_Z - this.camera.position.z) / dz : 1;
    const out = new THREE.Vector3().copy(this.camera.position).addScaledVector(dir, Math.max(0.1, t));
    out.x = clamp(out.x, -1.35, 1.35);
    out.y = clamp(out.y, 0.1, 1.55);
    out.z = SEED_INTERACTION_PLANE_Z;
    return out;
  }

  private ndcToGround(ndc: { x: number; y: number }, planeY: number) {
    const p = new THREE.Vector3(ndc.x, ndc.y, 0.5).unproject(this.camera);
    const dir = p.sub(this.camera.position).normalize();
    if (dir.y > -1e-4) return new THREE.Vector3(0, planeY, 0);
    const t = (planeY - this.camera.position.y) / dir.y;
    if (t <= 0) return new THREE.Vector3(0, planeY, 0);
    return this.camera.position.clone().addScaledVector(dir, t);
  }

  private moundNdc() {
    const p = this.v3.set(0, 0.06, 0.05).project(this.camera);
    return { x: p.x, y: p.y };
  }
}

function copyEnv(dst: EnvParams, src: EnvParams) {
  dst.skyTop.copy(src.skyTop);
  dst.skyHorizon.copy(src.skyHorizon);
  dst.skyGlow.copy(src.skyGlow);
  dst.skyGlowStrength = src.skyGlowStrength;
  dst.fogColor.copy(src.fogColor);
  dst.fogDensity = src.fogDensity;
  dst.hemiSky.copy(src.hemiSky);
  dst.hemiGround.copy(src.hemiGround);
  dst.hemiIntensity = src.hemiIntensity;
  dst.sunColor.copy(src.sunColor);
  dst.sunIntensity = src.sunIntensity;
  dst.sunAzimuth = src.sunAzimuth;
  dst.sunElevation = src.sunElevation;
  dst.groundTint.copy(src.groundTint);
  dst.earth = src.earth;
  dst.snow = src.snow;
  dst.foliageTint.copy(src.foliageTint);
  dst.frost = src.frost;
  dst.springFresh = src.springFresh;
  dst.exposure = src.exposure;
  dst.night = src.night;
}

function makeGlowTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,236,200,0.95)');
  g.addColorStop(0.35, 'rgba(255,196,120,0.55)');
  g.addColorStop(1, 'rgba(255,160,70,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
