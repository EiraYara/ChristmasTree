import * as THREE from 'three';
import { MOUND_POS } from './config';
import { clamp, lerp, mulberry32, smoothstep } from './utils';

export interface EnvParams {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  skyGlow: THREE.Color;
  skyGlowStrength: number;
  fogColor: THREE.Color;
  fogDensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  sunAzimuth: number;
  sunElevation: number;
  groundTint: THREE.Color;
  earth: number;
  snow: number;
  foliageTint: THREE.Color;
  frost: number;
  springFresh: number;
  exposure: number;
  night: number;
}

/** P1 年度天气小事件驱动量（0..1，由体验层按年份与年内季节计算） */
export interface WeatherState {
  puddle: number;      // 融雪水洼（第 1 年春）
  iceGlint: number;    // 冰晶 / 雾凇闪光（第 7 年冬）
  squall: number;      // 风雪横吹（第 8 年）
  wind: number;        // 风强，驱动雪粒横向与树摆（第 3 / 8 年）
  dawn: number;        // 雪后黎明暖光（第 9 年）
  snowBoost: number;   // 临时增雪（第 5 年初雪 / 第 8 年风雪）
  frostBoost: number;  // 叶面薄霜加强（第 5 / 7 年）
  sunElevBias: number; // 太阳高度角微调（第 7 年低角度冬阳 / 第 9 年黎明）
}

export const CALM_WEATHER: WeatherState = {
  puddle: 0,
  iceGlint: 0,
  squall: 0,
  wind: 0,
  dawn: 0,
  snowBoost: 0,
  frostBoost: 0,
  sunElevBias: 0,
};

const c = (hex: string) => new THREE.Color(hex);

export function makeEnv(partial: Partial<EnvParams> & { base?: 'cold' | 'spring' | 'summer' | 'autumn' | 'winter' | 'night' }): EnvParams {
  return { ...palettes[partial.base ?? 'cold'], ...partial };
}

export const palettes: Record<'cold' | 'spring' | 'summer' | 'autumn' | 'winter' | 'night', EnvParams> = {
  cold: {
    skyTop: c('#3d4d63'),
    skyHorizon: c('#95a4b8'),
    skyGlow: c('#c9d6e6'),
    skyGlowStrength: 0.32,
    fogColor: c('#93a2b6'),
    fogDensity: 0.03,
    hemiSky: c('#c6d3e4'),
    hemiGround: c('#6c7889'),
    hemiIntensity: 0.95,
    sunColor: c('#e3e9f4'),
    sunIntensity: 1.3,
    sunAzimuth: 2.35,
    sunElevation: 0.42,
    groundTint: c('#d6dfe9'),
    earth: 0.04,
    snow: 0.8,
    foliageTint: c('#e8f0f2'),
    frost: 0.32,
    springFresh: 0,
    exposure: 0.98,
    night: 0,
  },
  spring: {
    skyTop: c('#49658a'),
    skyHorizon: c('#c6cfd6'),
    skyGlow: c('#f2d8b6'),
    skyGlowStrength: 0.5,
    fogColor: c('#b6c1cd'),
    fogDensity: 0.022,
    hemiSky: c('#d8dfe9'),
    hemiGround: c('#7a7263'),
    hemiIntensity: 1.05,
    sunColor: c('#ffe1b9'),
    sunIntensity: 1.95,
    sunAzimuth: 2.25,
    sunElevation: 0.58,
    groundTint: c('#d3dbe2'),
    earth: 0.92,
    snow: 0.14,
    foliageTint: c('#e1efd8'),
    frost: 0.0,
    springFresh: 1.0,
    exposure: 1.02,
    night: 0,
  },
  summer: {
    skyTop: c('#4d7eb0'),
    skyHorizon: c('#d1e0ec'),
    skyGlow: c('#fff0d2'),
    skyGlowStrength: 0.5,
    fogColor: c('#c4d4e2'),
    fogDensity: 0.014,
    hemiSky: c('#dce9f8'),
    hemiGround: c('#6d7f5f'),
    hemiIntensity: 1.15,
    sunColor: c('#fff0d0'),
    sunIntensity: 2.35,
    sunAzimuth: 2.0,
    sunElevation: 0.88,
    groundTint: c('#d3dce4'),
    earth: 1.0,
    snow: 0,
    foliageTint: c('#f0f8e4'),
    frost: 0.0,
    springFresh: 0.32,
    exposure: 1.05,
    night: 0,
  },
  autumn: {
    skyTop: c('#5a6c88'),
    skyHorizon: c('#d3c9bc'),
    skyGlow: c('#ffe0b0'),
    skyGlowStrength: 0.46,
    fogColor: c('#bcc0c8'),
    fogDensity: 0.02,
    hemiSky: c('#dde0e8'),
    hemiGround: c('#6f6b62'),
    hemiIntensity: 1.0,
    sunColor: c('#ffe0b4'),
    sunIntensity: 1.85,
    sunAzimuth: 2.15,
    sunElevation: 0.5,
    groundTint: c('#d3d9e0'),
    earth: 0.95,
    snow: 0.06,
    foliageTint: c('#eeeadd'),
    frost: 0.04,
    springFresh: 0,
    exposure: 0.99,
    night: 0,
  },
  winter: {
    skyTop: c('#33435b'),
    skyHorizon: c('#9cafc5'),
    skyGlow: c('#d3e0f0'),
    skyGlowStrength: 0.34,
    fogColor: c('#98a9be'),
    fogDensity: 0.034,
    hemiSky: c('#bccbe0'),
    hemiGround: c('#6a7586'),
    hemiIntensity: 0.92,
    sunColor: c('#dae5f6'),
    sunIntensity: 1.22,
    sunAzimuth: 2.4,
    sunElevation: 0.36,
    groundTint: c('#dbe4ee'),
    earth: 0.08,
    snow: 1.0,
    foliageTint: c('#e5eff4'),
    frost: 0.6,
    springFresh: 0,
    exposure: 0.96,
    night: 0,
  },
  night: {
    skyTop: c('#030918'),
    skyHorizon: c('#17284c'),
    skyGlow: c('#8a5a24'),
    skyGlowStrength: 0.62,
    fogColor: c('#0f1c35'),
    fogDensity: 0.026,
    hemiSky: c('#3e5484'),
    hemiGround: c('#1d1a20'),
    hemiIntensity: 0.55,
    sunColor: c('#a9bcff'),
    sunIntensity: 0.72,
    sunAzimuth: 2.5,
    sunElevation: 0.6,
    groundTint: c('#7f93b4'),
    earth: 0.06,
    snow: 0.55,
    foliageTint: c('#ffffff'),
    frost: 0,
    springFresh: 0,
    exposure: 1.05,
    night: 1,
  },
};

function addColor(target: THREE.Color, src: THREE.Color, k: number) {
  target.r += src.r * k;
  target.g += src.g * k;
  target.b += src.b * k;
}

export function envClone(e: EnvParams): EnvParams {
  return {
    skyTop: e.skyTop.clone(),
    skyHorizon: e.skyHorizon.clone(),
    skyGlow: e.skyGlow.clone(),
    skyGlowStrength: e.skyGlowStrength,
    fogColor: e.fogColor.clone(),
    fogDensity: e.fogDensity,
    hemiSky: e.hemiSky.clone(),
    hemiGround: e.hemiGround.clone(),
    hemiIntensity: e.hemiIntensity,
    sunColor: e.sunColor.clone(),
    sunIntensity: e.sunIntensity,
    sunAzimuth: e.sunAzimuth,
    sunElevation: e.sunElevation,
    groundTint: e.groundTint.clone(),
    earth: e.earth,
    snow: e.snow,
    foliageTint: e.foliageTint.clone(),
    frost: e.frost,
    springFresh: e.springFresh,
    exposure: e.exposure,
    night: e.night,
  };
}

/** 按权重混合多个环境（权重和不为 1 时自动归一） */
export function envBlend(target: EnvParams, items: { env: EnvParams; w: number }[]) {
  let sum = 0;
  for (const it of items) sum += it.w;
  if (sum <= 1e-6) return target;
  target.skyTop.setRGB(0, 0, 0);
  target.skyHorizon.setRGB(0, 0, 0);
  target.skyGlow.setRGB(0, 0, 0);
  target.fogColor.setRGB(0, 0, 0);
  target.hemiSky.setRGB(0, 0, 0);
  target.hemiGround.setRGB(0, 0, 0);
  target.sunColor.setRGB(0, 0, 0);
  target.groundTint.setRGB(0, 0, 0);
  target.foliageTint.setRGB(0, 0, 0);
  let skyGlowStrength = 0;
  let fogDensity = 0;
  let hemiIntensity = 0;
  let sunIntensity = 0;
  let sunAzimuth = 0;
  let sunElevation = 0;
  let earth = 0;
  let snow = 0;
  let frost = 0;
  let springFresh = 0;
  let exposure = 0;
  let night = 0;
  for (const { env: e, w } of items) {
    const k = w / sum;
    addColor(target.skyTop, e.skyTop, k);
    addColor(target.skyHorizon, e.skyHorizon, k);
    addColor(target.skyGlow, e.skyGlow, k);
    addColor(target.fogColor, e.fogColor, k);
    addColor(target.hemiSky, e.hemiSky, k);
    addColor(target.hemiGround, e.hemiGround, k);
    addColor(target.sunColor, e.sunColor, k);
    addColor(target.groundTint, e.groundTint, k);
    addColor(target.foliageTint, e.foliageTint, k);
    skyGlowStrength += e.skyGlowStrength * k;
    fogDensity += e.fogDensity * k;
    hemiIntensity += e.hemiIntensity * k;
    sunIntensity += e.sunIntensity * k;
    sunAzimuth += e.sunAzimuth * k;
    sunElevation += e.sunElevation * k;
    earth += e.earth * k;
    snow += e.snow * k;
    frost += e.frost * k;
    springFresh += e.springFresh * k;
    exposure += e.exposure * k;
    night += e.night * k;
  }
  target.skyGlowStrength = skyGlowStrength;
  target.fogDensity = fogDensity;
  target.hemiIntensity = hemiIntensity;
  target.sunIntensity = sunIntensity;
  target.sunAzimuth = sunAzimuth;
  target.sunElevation = sunElevation;
  target.earth = earth;
  target.snow = snow;
  target.frost = frost;
  target.springFresh = springFresh;
  target.exposure = exposure;
  target.night = night;
  return target;
}

function makeGlowTexture(inner: string, outer = 'rgba(0,0,0,0)') {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeThawTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);
  const rand = mulberry32(99173);
  const cols = ['#5f5446', '#685b4a', '#4f5942', '#6c5e4c', '#4b5440', '#605446'];
  for (let i = 0; i < 150; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.72) * 228;
    const x = 256 + Math.cos(ang) * rad;
    const y = 256 + Math.sin(ang) * rad;
    const r = 7 + rand() * 20;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const col = cols[Math.floor(rand() * cols.length)];
    g.addColorStop(0, col);
    g.addColorStop(0.62, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.22 + rand() * 0.26;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 与地面网格一致的高度函数（供远景树线/雪堆贴合地形） */
function groundHeightAt(x: number, z: number) {
  const r = Math.hypot(x, z);
  const n =
    Math.sin(x * 0.33 + 1.2) * Math.cos(z * 0.27 - 0.4) * 0.055 +
    Math.sin(x * 0.91 + z * 0.73) * 0.022 +
    Math.cos(x * 0.17 - z * 0.21) * 0.09;
  const flat = clamp((r - 0.9) / 3.2, 0, 1);
  const farRise = Math.max(0, r - 20) * 0.075 * (0.75 + 0.25 * Math.sin(Math.atan2(z, x) * 3.0 + 0.8));
  return n * flat * (0.55 + clamp(r / 9, 0, 1) * 1.5) + farRise;
}

/** 远景云杉剪影：三层叠锥合成一个几何体（几十个顶点，实例化渲染整条林线） */
function makeConiferGeometry(): THREE.BufferGeometry {
  const parts: number[] = [];
  const tiers = [
    { y: 0.02, r: 0.5, h: 0.52 },
    { y: 0.32, r: 0.38, h: 0.44 },
    { y: 0.6, r: 0.26, h: 0.4 },
  ];
  for (const t of tiers) {
    const g = new THREE.ConeGeometry(t.r, t.h, 7, 1, true);
    g.translate(0, t.y + t.h * 0.5, 0);
    const non = g.toNonIndexed();
    const arr = non.attributes.position.array as Float32Array;
    for (let i = 0; i < arr.length; i++) parts.push(arr[i]);
    g.dispose();
    non.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(parts, 3));
  geo.computeVertexNormals();
  return geo;
}

/** 远山脊剪影环（一圈低多边形山脊，底部埋到地平线以下） */
function makeRidgeGeometry(radius: number, baseH: number, amp: number, seed: number) {
  const segs = 144;
  const rand = mulberry32(seed);
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const posArr: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const top =
      baseH +
      amp *
        (0.5 * Math.sin(a * 2.0 + p1) +
          0.32 * Math.sin(a * 5.0 + p2) +
          0.18 * Math.sin(a * 11.0 + p3) +
          0.5);
    posArr.push(x, -4, z, x, Math.max(0.4, top), z);
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    const b0 = i * 2;
    const t0 = i * 2 + 1;
    const b1 = j * 2;
    const t1 = j * 2 + 1;
    idx.push(b0, t0, t1, b0, t1, b1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** 低空薄雾带贴图（横向柔边云絮） */
function makeMistTexture(): THREE.Texture {
  const W = 512;
  const H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const rand = mulberry32(77123);
  ctx.filter = 'blur(10px)';
  for (let i = 0; i < 34; i++) {
    const x = rand() * W;
    const y = H * 0.52 + (rand() - 0.5) * H * 0.34;
    const rx = 55 + rand() * 120;
    const ry = rx * (0.16 + rand() * 0.12);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, `rgba(255,255,255,${0.1 + rand() * 0.12})`);
    g.addColorStop(0.55, 'rgba(255,255,255,0.05)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    ctx.translate(-x, -y);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 融雪水洼贴图：柔边浅蓝灰水面 + 一圈湿土边 */
function makePuddleTexture(): THREE.Texture {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d')!;
  const rand = mulberry32(33107);
  // 不规则水洼轮廓
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.beginPath();
  const pts = 28;
  for (let i = 0; i <= pts; i++) {
    const a = (i / pts) * Math.PI * 2;
    const r = S * (0.33 + 0.06 * Math.sin(a * 3 + 0.7) + 0.04 * Math.sin(a * 5 - 1.1) + (rand() - 0.5) * 0.02);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r * 0.72;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(150,178,204,0.62)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(92,84,74,0.28)';
  ctx.lineWidth = 7;
  ctx.stroke();
  // 天空微光反射
  const g = ctx.createRadialGradient(-S * 0.08, -S * 0.07, 4, 0, 0, S * 0.34);
  g.addColorStop(0, 'rgba(226,238,250,0.55)');
  g.addColorStop(0.6, 'rgba(178,198,218,0.18)');
  g.addColorStop(1, 'rgba(150,178,204,0)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  const cv2 = document.createElement('canvas');
  cv2.width = cv2.height = S;
  const c2 = cv2.getContext('2d')!;
  c2.filter = 'blur(2px)';
  c2.drawImage(cv, 0, 0);
  const tex = new THREE.CanvasTexture(cv2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 近景雪花用的柔边圆点（中心柔、边缘渐隐，避免实心白球） */
function makeSoftDotTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.28)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.06)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 不规则雪堆几何（球面低频扰动，避免像光滑椭圆盘子） */
function makeDriftGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 22, 12);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r =
      1 +
      0.18 * Math.sin(x * 4.2 + 1.1) * Math.cos(z * 3.4 - 0.6) +
      0.08 * Math.sin(x * 8.1 - z * 6.3 + 0.4);
    pos.setX(i, x * r);
    pos.setZ(i, z * r);
    pos.setY(i, y * (1 + 0.1 * Math.sin(x * 5.1 + z * 4.3)));
  }
  g.computeVertexNormals();
  return g;
}

const ENV_MIX = {
  treeNight: new THREE.Color('#050a15'),
  treeDay: new THREE.Color('#2b3b50'),
  treeFarNight: new THREE.Color('#0b1524'),
  treeFarDay: new THREE.Color('#3d4e64'),
  ridgeNearNight: new THREE.Color('#091326'),
  ridgeNearDay: new THREE.Color('#52637a'),
  ridgeFarNight: new THREE.Color('#0d1930'),
  ridgeFarDay: new THREE.Color('#66788f'),
  mistNight: new THREE.Color('#93aad6'),
  mistDay: new THREE.Color('#eef4fc'),
  white: new THREE.Color('#ffffff'),
  snowBright: new THREE.Color('#f4f8fd'),
};

interface Puff {
  positions: Float32Array;
  velocities: Float32Array;
  life: number;
  maxLife: number;
  points: THREE.Points;
}

export class Environment {
  readonly scene = new THREE.Scene();
  readonly hemi: THREE.HemisphereLight;
  readonly sun: THREE.DirectionalLight;
  readonly fill: THREE.DirectionalLight;
  readonly crownLight: THREE.PointLight;
  readonly moundLight: THREE.PointLight;

  private readonly skyMat: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;
  private readonly groundMat: THREE.MeshStandardMaterial;
  private readonly thawMat: THREE.MeshBasicMaterial;
  private readonly moundMat: THREE.MeshStandardMaterial;
  private readonly snowMat: THREE.PointsMaterial;
  private readonly snowPoints: THREE.Points;
  private readonly snowPos: Float32Array;
  private readonly snowSeed: Float32Array;
  private readonly snowCount = 2200;
  private activeSnow = 1400;
  // 枯草与碎石：积雪厚时被雪盖住（隐藏），融雪/夏秋才露出来
  private grassMesh!: THREE.InstancedMesh;
  private pebblesMesh!: THREE.InstancedMesh;

  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private ringLife = 0;
  private ringMax = 1;
  private readonly puffs: Puff[] = [];
  private readonly puffTex: THREE.Texture;
  private readonly warmSprite: THREE.Sprite;
  private readonly warmSpriteMat: THREE.SpriteMaterial;
  private snowSpeed = 1;

  // ---- P0 环境纵深：远山脊 / 远景云杉林线 / 星星 / 薄雾带 / 雪堆 / 近景大雪粒
  private treelineNearMat!: THREE.MeshBasicMaterial;
  private treelineFarMat!: THREE.MeshBasicMaterial;
  private ridgeNearMat!: THREE.MeshBasicMaterial;
  private ridgeFarMat!: THREE.MeshBasicMaterial;
  private starMat!: THREE.PointsMaterial;
  private stars!: THREE.Points;
  private starBaseOpacity = 0;
  private readonly mists: THREE.Sprite[] = [];
  private readonly mistMats: THREE.SpriteMaterial[] = [];
  private readonly mistBase: { x: number; y: number; k: number; phase: number }[] = [];
  private drifts!: THREE.InstancedMesh;
  private driftMat!: THREE.MeshStandardMaterial;
  private nearSnowPos!: Float32Array;
  private nearSnowSeed!: Float32Array;
  private nearSnowPoints!: THREE.Points;
  private nearSnowMat!: THREE.PointsMaterial;

  // ---- P1 年度天气小事件
  private weather: WeatherState = { ...CALM_WEATHER };
  private puddles: THREE.Mesh[] = [];
  private puddleMats: THREE.MeshBasicMaterial[] = [];
  private icePoints!: THREE.Points;
  private iceMat!: THREE.PointsMaterial;
  private icePos!: Float32Array;
  private icePhase!: Float32Array;

  constructor() {
    const scene = this.scene;
    scene.fog = new THREE.FogExp2(0x93a2b6, 0.03);

    // ---- 天空
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color('#3d4d63') },
        uHorizon: { value: new THREE.Color('#95a4b8') },
        uGlow: { value: new THREE.Color('#c9d6e6') },
        uGlowStr: { value: 0.32 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.4, 0.5) },
        uTime: { value: 0 },
        uMoonDir: { value: new THREE.Vector3(-0.6, 0.13, -0.79).normalize() },
        uMoon: { value: 0 },
        uCloud: { value: 0.56 },
        uNight: { value: 0 },
        uAurora: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uGlow;
        uniform float uGlowStr;
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform vec3 uMoonDir;
        uniform float uMoon;
        uniform float uCloud;
        uniform float uNight;
        uniform float uAurora;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm3(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) {
            v += a * noise2(p);
            p = p * 2.03 + vec2(11.3, 7.1);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y * 1.35 + 0.12, 0.0, 1.0);
          vec3 col = mix(uHorizon, uTop, pow(h, 0.62));
          float sunDot = clamp(dot(d, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
          float glow = pow(sunDot, 6.0) * (1.0 - h * 0.72);
          col += uGlow * uGlowStr * (0.07 + glow * 1.15);

          // 高空薄云：低频噪声横向云絮，缓慢流动
          if (d.y > 0.005) {
            vec2 cp = d.xz / (d.y + 0.34) * 1.15;
            cp += vec2(uTime * 0.0042, uTime * 0.0018);
            float cn = fbm3(cp * vec2(1.0, 1.55) + vec2(3.7, 9.1));
            float band = smoothstep(0.015, 0.22, d.y) * (1.0 - smoothstep(0.55, 0.95, d.y));
            float cloud = smoothstep(0.5, 0.8, cn) * band * uCloud;
            vec3 cloudCol = mix(uHorizon, uTop, 0.28) + uGlow * (0.12 + 0.1 * glow);
            col = mix(col, cloudCol, cloud * 0.5);
          }

          // 夜月与柔和月晕
          float md = max(dot(d, normalize(uMoonDir)), 0.0);
          float disc = smoothstep(0.99962, 0.99984, md);
          float halo = pow(md, 200.0) * 0.22 + pow(md, 26.0) * 0.055;
          col += vec3(0.88, 0.92, 1.0) * disc * 0.95 * uMoon;
          col += vec3(0.42, 0.55, 0.86) * halo * uMoon;

          // P3 终章：斜跨夜空的淡淡银河星云带（仅在夜色足够深时渐入）
          if (uNight > 0.001) {
            float az = atan(d.z, d.x);
            vec3 mn = normalize(vec3(0.42, 0.68, -0.6));
            float mdist = dot(d, mn);
            float mband = exp(-mdist * mdist * 12.0);
            float mn1 = fbm3(vec2(az * 2.4, d.y * 4.5) + vec2(2.1, 5.3));
            float mn2 = fbm3(vec2(az * 4.8, d.y * 8.0) + vec2(7.7, 1.9));
            float milky = mband * (0.45 + 0.55 * mn1) * (0.6 + 0.4 * mn2)
                        * smoothstep(0.0, 0.12, d.y) * uNight;
            col += vec3(0.30, 0.38, 0.58) * milky * 0.24;

            // 低饱和、缓慢流动的极光帘幕，落在可见天区、只作金色粒子树的冷色幕布
            float wave = sin(az * 2.5 + uTime * 0.08) * 0.035
                       + sin(az * 5.0 - uTime * 0.05) * 0.018;
            float curtainY = 0.16 + wave;
            float vdist = abs(d.y - curtainY);
            float curtain = exp(-vdist * vdist * 95.0);
            float streak = fbm3(vec2(az * 3.2 + uTime * 0.035, d.y * 3.0));
            float rays = 0.5 + 0.5 * sin(az * 20.0 + streak * 6.0 + uTime * 0.12);
            float aMask = smoothstep(0.03, 0.11, d.y) * (1.0 - smoothstep(0.34, 0.6, d.y));
            float aurora = curtain * streak * rays * aMask * uAurora;
            vec3 auroraCol = mix(vec3(0.26, 0.74, 0.56), vec3(0.34, 0.52, 0.84), smoothstep(0.10, 0.30, d.y));
            col += auroraCol * aurora * 0.42;
          }

          // 地平线以下略压暗
          col *= mix(1.0, 0.72, smoothstep(0.0, -0.25, d.y));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(95, 32, 20), this.skyMat);
    this.skyMesh.frustumCulled = false;
    scene.add(this.skyMesh);

    // ---- 光照
    this.hemi = new THREE.HemisphereLight(0xc6d3e4, 0x6c7889, 0.95);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xe3e9f4, 1.3);
    this.sun.position.set(-4, 5.5, 5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -3.6;
    this.sun.shadow.camera.right = 3.6;
    this.sun.shadow.camera.top = 3.6;
    this.sun.shadow.camera.bottom = -1.2;
    this.sun.shadow.camera.near = 0.5;
    this.sun.shadow.camera.far = 24;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.fill = new THREE.DirectionalLight(0xbcd4f2, 0.5);
    this.fill.position.set(5.5, 3.2, -4.5);
    scene.add(this.fill);

    this.crownLight = new THREE.PointLight(0xffb165, 0, 4.0, 1.8);
    this.crownLight.position.set(0.15, 1.2, 0.35);
    scene.add(this.crownLight);

    this.moundLight = new THREE.PointLight(0xffb065, 0, 1.3, 2.0);
    this.moundLight.position.set(0.04, 0.1, 0.14);
    scene.add(this.moundLight);

    // ---- 雪原地面
    const gGeo = new THREE.PlaneGeometry(90, 90, 100, 100);
    gGeo.rotateX(-Math.PI / 2);
    const pos = gGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = groundHeightAt(x, z);
      pos.setY(i, y);
      const shade = 0.86 + 0.1 * Math.sin(x * 0.21 + z * 0.31) + 0.07 * Math.sin(x * 0.87 + z * 0.63) + 0.04 * Math.sin(x * 1.9 - z * 1.1);
      colors[i * 3] = clamp(0.83 * shade, 0, 1);
      colors[i * 3 + 1] = clamp(0.885 * shade, 0, 1);
      colors[i * 3 + 2] = clamp(0.955 * shade, 0, 1);
    }
    gGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    gGeo.computeVertexNormals();
    this.groundMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      color: 0xd6dfe9,
      roughness: 0.93,
      metalness: 0.0,
    });
    const ground = new THREE.Mesh(gGeo, this.groundMat);
    ground.receiveShadow = true;
    scene.add(ground);

    // ---- 融雪后的裸土/草地补丁
    const thawGeo = new THREE.CircleGeometry(0.9, 56);
    thawGeo.rotateX(-Math.PI / 2);
    this.thawMat = new THREE.MeshBasicMaterial({
      map: makeThawTexture(),
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const thaw = new THREE.Mesh(thawGeo, this.thawMat);
    thaw.position.y = 0.02;
    thaw.renderOrder = 1;
    scene.add(thaw);

    // ---- 中央裸土小丘（种子落点）
    const moundGeo = new THREE.SphereGeometry(0.072, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    moundGeo.scale(1, 0.2, 1);
    const mPos = moundGeo.attributes.position as THREE.BufferAttribute;
    const mCol = new Float32Array(mPos.count * 3);
    for (let i = 0; i < mPos.count; i++) {
      const x = mPos.getX(i);
      const z = mPos.getZ(i);
      const ang = Math.atan2(z, x);
      const edge = 1 + 0.16 * Math.sin(ang * 5 + 0.7) + 0.08 * Math.sin(ang * 9 + 2.1);
      mPos.setX(i, x * edge);
      mPos.setZ(i, z * edge);
      const bump = 1 + 0.18 * Math.sin(x * 47 + z * 31) + 0.1 * Math.sin(x * 97 - z * 61);
      mPos.setY(i, mPos.getY(i) * bump);
      const v = 0.8 + 0.2 * Math.sin(x * 61 + z * 43);
      mCol[i * 3] = 0.5 * v;
      mCol[i * 3 + 1] = 0.4 * v;
      mCol[i * 3 + 2] = 0.3 * v;
    }
    moundGeo.setAttribute('color', new THREE.BufferAttribute(mCol, 3));
    moundGeo.computeVertexNormals();
    this.moundMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
    });
    const mound = new THREE.Mesh(moundGeo, this.moundMat);
    mound.position.set(MOUND_POS[0], -0.004, MOUND_POS[2]);
    mound.receiveShadow = true;
    scene.add(mound);

    // ---- 碎石与枯草
    const rand = mulberry32(424242);
    const pebbleGeo = new THREE.DodecahedronGeometry(0.05, 0);
    const pebbleMat = new THREE.MeshStandardMaterial({ color: 0x767c88, roughness: 0.95 });
    const pebbles = new THREE.InstancedMesh(pebbleGeo, pebbleMat, 42);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    for (let i = 0; i < 42; i++) {
      const ang = rand() * Math.PI * 2;
      const rad = 0.55 + Math.pow(rand(), 0.8) * 4.2;
      const s = 0.2 + rand() * 0.5;
      e.set(rand() * 3, rand() * 3, rand() * 3);
      q.setFromEuler(e);
      m.compose(
        new THREE.Vector3(Math.cos(ang) * rad, 0.012 * s, Math.sin(ang) * rad),
        q,
        new THREE.Vector3(s * (0.7 + rand() * 0.7), s * 0.55, s * (0.7 + rand() * 0.6)),
      );
      pebbles.setMatrixAt(i, m);
    }
    pebbles.castShadow = true;
    pebbles.receiveShadow = true;
    scene.add(pebbles);
    this.pebblesMesh = pebbles;

    const grassGeo = new THREE.ConeGeometry(0.0035, 1, 3, 1, true);
    grassGeo.translate(0, 0.5, 0);
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xa3937a,
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
    const grass = new THREE.InstancedMesh(grassGeo, grassMat, 140);
    for (let i = 0; i < 140; i++) {
      const ang = rand() * Math.PI * 2;
      const rad = 0.95 + Math.pow(rand(), 0.75) * 4.0;
      const h = 0.05 + rand() * 0.09;
      e.set((rand() - 0.5) * 0.5, rand() * 3.14, (rand() - 0.5) * 0.5);
      q.setFromEuler(e);
      m.compose(
        new THREE.Vector3(Math.cos(ang) * rad, 0, Math.sin(ang) * rad),
        q,
        new THREE.Vector3(1, h, 1),
      );
      grass.setMatrixAt(i, m);
    }
    scene.add(grass);
    this.grassMesh = grass;

    // ---- 飘雪
    this.snowPos = new Float32Array(this.snowCount * 3);
    this.snowSeed = new Float32Array(this.snowCount * 3);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowPos[i * 3] = (rand() - 0.5) * 15;
      this.snowPos[i * 3 + 1] = rand() * 7.5;
      this.snowPos[i * 3 + 2] = (rand() - 0.5) * 15 - 1;
      this.snowSeed[i * 3] = rand() * Math.PI * 2; // 相位
      this.snowSeed[i * 3 + 1] = 0.55 + rand() * 0.75; // 下落速度
      this.snowSeed[i * 3 + 2] = 0.4 + rand() * 0.9; // 尺寸
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    this.snowMat = new THREE.PointsMaterial({
      map: makeGlowTexture('rgba(255,255,255,0.95)'),
      size: 0.028,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      color: 0xe9f1fb,
      blending: THREE.AdditiveBlending,
    });
    this.snowPoints = new THREE.Points(sGeo, this.snowMat);
    this.snowPoints.frustumCulled = false;
    scene.add(this.snowPoints);

    // ---- 种子落地暖光与雪尘
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffcf96,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const ringGeo = new THREE.RingGeometry(0.06, 0.068, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
    this.ringMesh.position.set(MOUND_POS[0], 0.035, MOUND_POS[2]);
    this.ringMesh.visible = false;
    scene.add(this.ringMesh);

    this.puffTex = makeGlowTexture('rgba(235,242,252,0.9)');

    // ---- 树冠累积暖光（精灵光晕）
    this.warmSpriteMat = new THREE.SpriteMaterial({
      map: makeGlowTexture('rgba(255,205,130,0.85)'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffc681,
    });
    this.warmSprite = new THREE.Sprite(this.warmSpriteMat);
    this.warmSprite.scale.set(1, 1, 1);
    this.warmSprite.position.set(0, 1, 0.1);
    scene.add(this.warmSprite);

    // ==================== P0：环境纵深 ====================
    // ---- 远山脊（两层，越远越接近天色）
    this.ridgeFarMat = new THREE.MeshBasicMaterial({ color: 0x66788f, fog: false, side: THREE.DoubleSide });
    const ridgeFar = new THREE.Mesh(makeRidgeGeometry(60, 1.8, 3.4, 8821), this.ridgeFarMat);
    ridgeFar.frustumCulled = false;
    scene.add(ridgeFar);

    this.ridgeNearMat = new THREE.MeshBasicMaterial({ color: 0x52637a, fog: false, side: THREE.DoubleSide });
    const ridgeNear = new THREE.Mesh(makeRidgeGeometry(46, 0.7, 1.6, 5517), this.ridgeNearMat);
    ridgeNear.frustumCulled = false;
    scene.add(ridgeNear);

    // ---- 远景云杉林线（两层实例化剪影）
    this.treelineFarMat = new THREE.MeshBasicMaterial({ color: 0x3d4e64, fog: true });
    this.treelineNearMat = new THREE.MeshBasicMaterial({ color: 0x2b3b50, fog: true });
    const coniferGeo = makeConiferGeometry();
    const buildTreeline = (
      count: number,
      rMin: number,
      rMax: number,
      hMin: number,
      hMax: number,
      seed: number,
      mat: THREE.Material,
    ) => {
      const rand = mulberry32(seed);
      const mesh = new THREE.InstancedMesh(coniferGeo, mat, count);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.09;
        const rad = lerp(rMin, rMax, rand());
        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        const h = lerp(hMin, hMax, rand());
        const w = h * (0.34 + rand() * 0.14);
        dummy.position.set(x, groundHeightAt(x, z) - 0.18 - rand() * 0.3, z);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(w, h, w);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      scene.add(mesh);
      return mesh;
    };
    buildTreeline(86, 31, 38, 3.4, 5.3, 3301, this.treelineFarMat);
    buildTreeline(72, 21.5, 27, 2.2, 3.9, 4407, this.treelineNearMat);

    // ---- 星点（只在高 night 时出现）
    {
      const starCount = 600;
      const starPos = new Float32Array(starCount * 3);
      const starCol = new Float32Array(starCount * 3);
      const rand = mulberry32(90125);
      for (let i = 0; i < starCount; i++) {
        const az = rand() * Math.PI * 2;
        const el = 0.03 + Math.pow(rand(), 0.72) * 1.18;
        const r = 86;
        starPos[i * 3] = Math.sin(az) * Math.cos(el) * r;
        starPos[i * 3 + 1] = Math.sin(el) * r;
        starPos[i * 3 + 2] = Math.cos(az) * Math.cos(el) * r;
        const b = 0.5 + Math.pow(rand(), 2.2) * 0.5;
        const warm = rand() * 0.16;
        starCol[i * 3] = b * (0.86 + warm);
        starCol[i * 3 + 1] = b * 0.9;
        starCol[i * 3 + 2] = b * (1.0 - warm * 0.4);
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
      this.starMat = new THREE.PointsMaterial({
        map: makeGlowTexture('rgba(255,255,255,1)'),
        size: 0.24,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexColors: true,
        fog: false,
      });
      this.stars = new THREE.Points(starGeo, this.starMat);
      this.stars.frustumCulled = false;
      this.stars.visible = false;
      scene.add(this.stars);
    }

    // ---- 低空薄雾带（横向柔边云絮，缓慢漂移）
    {
      const mistTex = makeMistTexture();
      const rand = mulberry32(55271);
      const nMist = 9;
      for (let i = 0; i < nMist; i++) {
        const az = 2.45 + (i / (nMist - 1)) * 2.1 + (rand() - 0.5) * 0.14;
        const rad = 16 + rand() * 17;
        const x = Math.sin(az) * rad;
        const z = Math.cos(az) * rad;
        const mat = new THREE.SpriteMaterial({
          map: mistTex,
          color: 0xe6eef8,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          fog: false,
        });
        const sp = new THREE.Sprite(mat);
        const sy = 2.6 + rand() * 2.2;
        const sx = sy * (4.0 + rand() * 2.2);
        sp.scale.set(sx, sy, 1);
        const y = 1.15 + rand() * 1.35;
        sp.position.set(x, y, z);
        sp.renderOrder = 1;
        scene.add(sp);
        this.mists.push(sp);
        this.mistMats.push(mat);
        this.mistBase.push({ x, y, k: 0.72 + rand() * 0.28, phase: rand() * Math.PI * 2 });
      }
    }

    // ---- 中景雪堆（让地面起伏有层次）
    {
      this.driftMat = new THREE.MeshStandardMaterial({ color: 0xdbe5f0, roughness: 0.95, metalness: 0 });
      const driftGeo = makeDriftGeometry();
      const driftCount = 14;
      this.drifts = new THREE.InstancedMesh(driftGeo, this.driftMat, driftCount);
      const rand = mulberry32(660211);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < driftCount; i++) {
        const ang = (i / driftCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
        const rad = 4.8 + rand() * 6.4;
        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        const sx = 0.75 + rand() * 1.3;
        const sy = 0.22 + rand() * 0.22;
        const sz = 0.55 + rand() * 0.7;
        dummy.position.set(x, groundHeightAt(x, z) - sy * 0.18, z);
        dummy.rotation.set(0, rand() * Math.PI, 0);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        this.drifts.setMatrixAt(i, dummy.matrix);
      }
      this.drifts.frustumCulled = false;
      this.drifts.castShadow = false;
      this.drifts.receiveShadow = false;
      scene.add(this.drifts);
    }

    // ---- 近景大雪粒（近大、柔虚，和远处细雪形成层次）
    {
      const nearN = 90;
      this.nearSnowPos = new Float32Array(nearN * 3);
      this.nearSnowSeed = new Float32Array(nearN * 3);
      const rand = mulberry32(88213);
      for (let i = 0; i < nearN; i++) {
        this.nearSnowPos[i * 3] = -1.4 + rand() * 4.8;
        this.nearSnowPos[i * 3 + 1] = rand() * 4.4;
        this.nearSnowPos[i * 3 + 2] = -1.2 + rand() * 5.6;
        this.nearSnowSeed[i * 3] = rand() * Math.PI * 2;
        this.nearSnowSeed[i * 3 + 1] = 0.26 + rand() * 0.3;
        this.nearSnowSeed[i * 3 + 2] = 0;
      }
      const nearGeo = new THREE.BufferGeometry();
      nearGeo.setAttribute('position', new THREE.BufferAttribute(this.nearSnowPos, 3));
      this.nearSnowMat = new THREE.PointsMaterial({
        map: makeSoftDotTexture(),
        size: 0.052,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        color: 0xe9f1fb,
        blending: THREE.NormalBlending,
      });
      this.nearSnowPoints = new THREE.Points(nearGeo, this.nearSnowMat);
      this.nearSnowPoints.frustumCulled = false;
      this.nearSnowPoints.visible = false;
      scene.add(this.nearSnowPoints);
    }

    // ==================== P1：融雪水洼 / 冰晶 ====================
    {
      const pudTex = makePuddleTexture();
      const pudGeo = new THREE.CircleGeometry(1, 32);
      pudGeo.rotateX(-Math.PI / 2);
      const spots = [
        { x: 0.52, z: 0.34, s: 0.34 },
        { x: -0.78, z: 0.62, s: 0.26 },
        { x: 0.18, z: -0.92, s: 0.22 },
      ];
      for (const spot of spots) {
        const mat = new THREE.MeshBasicMaterial({
          map: pudTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const mesh = new THREE.Mesh(pudGeo, mat);
        mesh.position.set(spot.x, 0.024, spot.z);
        mesh.scale.set(spot.s, 1, spot.s * 0.86);
        mesh.renderOrder = 1;
        mesh.visible = false;
        scene.add(mesh);
        this.puddles.push(mesh);
        this.puddleMats.push(mat);
      }
    }
    {
      const iceN = 96;
      this.icePos = new Float32Array(iceN * 3);
      this.icePhase = new Float32Array(iceN);
      const rand = mulberry32(71023);
      for (let i = 0; i < iceN; i++) {
        const ang = rand() * Math.PI * 2;
        const rad = 0.35 + rand() * 3.2;
        this.icePos[i * 3] = Math.cos(ang) * rad;
        this.icePos[i * 3 + 1] = 0.18 + rand() * 2.5;
        this.icePos[i * 3 + 2] = Math.sin(ang) * rad;
        this.icePhase[i] = rand() * Math.PI * 2;
      }
      const iceGeo = new THREE.BufferGeometry();
      iceGeo.setAttribute('position', new THREE.BufferAttribute(this.icePos, 3));
      this.iceMat = new THREE.PointsMaterial({
        map: makeSoftDotTexture(),
        size: 0.026,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        color: 0xd9f0ff,
        fog: false,
      });
      this.icePoints = new THREE.Points(iceGeo, this.iceMat);
      this.icePoints.frustumCulled = false;
      this.icePoints.visible = false;
      scene.add(this.icePoints);
    }
  }

  /** 由体验层按当前年份/季节设置天气事件强度；CALM_WEATHER 表示无事件 */
  setWeather(w: WeatherState) {
    this.weather = w;
    const showPuddle = w.puddle > 0.02;
    for (let i = 0; i < this.puddles.length; i++) {
      this.puddles[i].visible = showPuddle;
      this.puddleMats[i].opacity = clamp(w.puddle * (0.78 - i * 0.12), 0, 0.8);
    }
    this.icePoints.visible = w.iceGlint > 0.02;
    this.iceMat.opacity = clamp(w.iceGlint * 0.75, 0, 0.75);
  }

  setSnowCount(n: number) {
    this.activeSnow = clamp(n, 100, this.snowCount);
    (this.snowPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  setShadowQuality(enabled: boolean, mapSize: number) {
    this.sun.castShadow = enabled;
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        (this.sun.shadow as unknown as { map: null }).map = null;
      }
    }
  }

  apply(e: EnvParams) {
    this.skyMat.uniforms.uTop.value.copy(e.skyTop);
    this.skyMat.uniforms.uHorizon.value.copy(e.skyHorizon);
    this.skyMat.uniforms.uGlow.value.copy(e.skyGlow);
    this.skyMat.uniforms.uGlowStr.value = e.skyGlowStrength;

    const dawn = clamp(this.weather.dawn, 0, 1);
    const elev = clamp(e.sunElevation + this.weather.sunElevBias, 0.06, 1.35);
    const sunDir = new THREE.Vector3(
      Math.cos(e.sunAzimuth) * Math.cos(elev),
      Math.sin(elev),
      Math.sin(e.sunAzimuth) * Math.cos(elev) * 0.62 + 0.36,
    ).normalize();
    // 雪后黎明：给天光与太阳叠一层克制的暖金
    if (dawn > 0.001) {
      this.skyMat.uniforms.uGlow.value.copy(e.skyGlow).lerp(new THREE.Color('#ffd9a8'), dawn * 0.7);
      this.skyMat.uniforms.uGlowStr.value = e.skyGlowStrength + dawn * 0.35;
      this.sun.color.copy(e.sunColor).lerp(new THREE.Color('#ffcf9a'), dawn * 0.65);
      this.sun.intensity = e.sunIntensity + dawn * 0.35;
    }
    this.skyMat.uniforms.uSunDir.value.copy(sunDir);
    this.sun.position.copy(sunDir).multiplyScalar(11);
    this.sun.intensity = e.sunIntensity;
    this.sun.color.copy(e.sunColor);
    this.fill.intensity = e.night > 0.5 ? 0.18 : 0.62;
    this.fill.color.copy(e.hemiSky).lerp(new THREE.Color(0xffffff), 0.3);

    this.hemi.color.copy(e.hemiSky);
    this.hemi.groundColor.copy(e.hemiGround);
    this.hemi.intensity = e.hemiIntensity;

    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(e.fogColor);
    fog.density = e.fogDensity;

    this.groundMat.color.copy(e.groundTint);
    this.thawMat.opacity = clamp(e.earth * 0.55, 0, 0.55);
    const mk = clamp(e.snow * 0.62, 0, 0.62);
    this.moundMat.color.setRGB(lerp(1, 0.8, mk), lerp(1, 0.86, mk), lerp(1, 0.94, mk));

    const snowBoost = clamp(this.weather.snowBoost, 0, 1);
    this.snowMat.opacity = clamp(e.snow * 0.6 + snowBoost * 0.42, 0, 0.78);
    this.snowMat.color.copy(e.skyHorizon).lerp(new THREE.Color('#ffffff'), 0.65);
    this.snowPoints.visible = e.snow > 0.02 || snowBoost > 0.05;
    this.snowSpeed = 0.55 + e.snow * 0.9;
    // 雪层厚时枯草与碎石被盖住；固定机位下画面干净，融雪后随季节露出
    this.grassMesh.visible = e.snow < 0.5;
    this.pebblesMesh.visible = e.snow < 0.72;

    // 树冠/埋点光在夜里更明显
    this.warmSpriteMat.opacity = clamp(e.night * 0.35, 0, 0.6);

    // ---- P0：天空/远山/林线/雾带/雪堆 的环境联动
    const nightK = clamp(e.night, 0, 1);
    this.skyMat.uniforms.uMoon.value = clamp((nightK - 0.12) / 0.88, 0, 1);
    this.skyMat.uniforms.uCloud.value = 0.6 - 0.24 * nightK;
    this.skyMat.uniforms.uNight.value = clamp(nightK, 0, 1);
    this.skyMat.uniforms.uAurora.value = smoothstep(0.55, 1.0, nightK);

    this.treelineNearMat.color
      .copy(e.fogColor)
      .lerp(nightK > 0.5 ? ENV_MIX.treeNight : ENV_MIX.treeDay, 0.56);
    this.treelineFarMat.color
      .copy(e.fogColor)
      .lerp(nightK > 0.5 ? ENV_MIX.treeFarNight : ENV_MIX.treeFarDay, 0.36);
    this.ridgeNearMat.color
      .copy(e.skyHorizon)
      .lerp(nightK > 0.5 ? ENV_MIX.ridgeNearNight : ENV_MIX.ridgeNearDay, 0.4);
    this.ridgeFarMat.color
      .copy(e.skyHorizon)
      .lerp(nightK > 0.5 ? ENV_MIX.ridgeFarNight : ENV_MIX.ridgeFarDay, 0.24);

    const starVis = clamp((nightK - 0.25) / 0.75, 0, 1);
    this.starBaseOpacity = starVis * 0.95;
    this.starMat.opacity = this.starBaseOpacity;
    this.stars.visible = starVis > 0.01;

    const mistK = 0.05 + clamp(e.fogDensity / 0.034, 0, 1.35) * 0.13 + e.snow * 0.045;
    const mistCol = ENV_MIX.mistDay.clone();
    if (nightK > 0.5) mistCol.copy(ENV_MIX.mistNight);
    else mistCol.lerp(e.fogColor, 0.45);
    for (let i = 0; i < this.mists.length; i++) {
      const mat = this.mistMats[i];
      mat.color.copy(mistCol);
      mat.opacity = clamp(mistK * this.mistBase[i].k, 0, 0.34);
    }

    this.driftMat.color.copy(e.groundTint).multiplyScalar(0.86);
    this.drifts.visible = e.snow > 0.2;
    this.nearSnowMat.color.copy(e.skyHorizon).lerp(ENV_MIX.white, 0.65);
    this.nearSnowMat.opacity = clamp(e.snow * 0.24, 0, 0.24);
    this.nearSnowPoints.visible = e.snow > 0.02;
  }

  setCrownGlow(intensity: number, y: number, size: number) {
    this.crownLight.position.set(0.16, y * 0.82 + 0.08, 0.36);
    this.crownLight.intensity = intensity * 1.5 * clamp(y / 1.0, 0.12, 1);
    this.warmSprite.position.set(0.04, y + 0.05, 0.1);
    const s = Math.max(0.3, size * 0.5);
    this.warmSprite.scale.set(s, s, 1);
    this.warmSpriteMat.opacity = Math.max(this.warmSpriteMat.opacity, clamp(intensity * 0.14, 0, 0.45));
  }

  setMoundLight(intensity: number) {
    this.moundLight.intensity = intensity * 0.32;
  }

  spawnLandingEffect(x: number, z: number) {
    this.ringMesh.position.set(x, 0.035, z);
    this.ringMesh.visible = true;
    this.ringLife = 0;
    this.ringMax = 1.45;

    // 少量雪尘，不做爆炸
    const n = 30;
    const positions = new Float32Array(n * 3);
    const velocities = new Float32Array(n * 3);
    const rand = mulberry32(1337);
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      const sp = 0.14 + rand() * 0.36;
      positions[i * 3] = x + Math.cos(a) * 0.04;
      positions[i * 3 + 1] = 0.02 + rand() * 0.03;
      positions[i * 3 + 2] = z + Math.sin(a) * 0.04;
      velocities[i * 3] = Math.cos(a) * sp;
      velocities[i * 3 + 1] = 0.35 + rand() * 0.65;
      velocities[i * 3 + 2] = Math.sin(a) * sp;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      map: this.puffTex,
      size: 0.026,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xeaf2fc,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    this.scene.add(points);
    this.puffs.push({ positions, velocities, life: 0, maxLife: 1.15, points });
  }

  update(dt: number, elapsed: number) {
    // 飘雪
    if (this.snowPoints.visible) {
      const p = this.snowPos;
      const squall = clamp(this.weather.squall, 0, 1);
      const wind = clamp(this.weather.wind, 0, 1);
      const boost = clamp(this.weather.snowBoost, 0, 1);
      const active = Math.min(this.snowCount, Math.floor(this.activeSnow + boost * 520));
      for (let i = 0; i < active; i++) {
        const ph = this.snowSeed[i * 3];
        const sp = this.snowSeed[i * 3 + 1] * (this.snowSpeed + boost * 0.45);
        p[i * 3] += Math.sin(elapsed * 0.7 + ph) * 0.12 * dt + (0.09 + wind * 0.5 + squall * 2.0) * dt;
        p[i * 3 + 1] -= sp * dt;
        p[i * 3 + 2] += Math.cos(elapsed * 0.5 + ph * 1.3) * 0.1 * dt + squall * 0.55 * dt;
        if (p[i * 3 + 1] < -0.05) {
          p[i * 3 + 1] = 7.2 + Math.random() * 0.4;
          p[i * 3] = (Math.random() - 0.5) * 15;
          p[i * 3 + 2] = (Math.random() - 0.5) * 15 - 1;
        }
      }
      (this.snowPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // 落地暖光扩散
    if (this.ringLife < this.ringMax) {
      this.ringLife += dt;
      const t = clamp(this.ringLife / this.ringMax, 0, 1);
      const s = 1 + t * 4.4;
      this.ringMesh.scale.set(s, 1, s);
      this.ringMat.opacity = Math.sin(Math.PI * Math.pow(t, 0.62)) * 0.34;
      if (t >= 1) this.ringMesh.visible = false;
    }

    // 雪尘
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const pf = this.puffs[i];
      pf.life += dt;
      const k = pf.life / pf.maxLife;
      const active = Math.floor(pf.positions.length / 3);
      for (let j = 0; j < active; j++) {
        pf.velocities[j * 3 + 1] -= 1.5 * dt;
        pf.positions[j * 3] += pf.velocities[j * 3] * dt;
        pf.positions[j * 3 + 1] = Math.max(0.015, pf.positions[j * 3 + 1] + pf.velocities[j * 3 + 1] * dt);
        pf.positions[j * 3 + 2] += pf.velocities[j * 3 + 2] * dt;
      }
      (pf.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (pf.points.material as THREE.PointsMaterial).opacity = Math.max(0, 0.6 * (1 - k));
      if (k >= 1) {
        this.scene.remove(pf.points);
        pf.points.geometry.dispose();
        (pf.points.material as THREE.PointsMaterial).dispose();
        this.puffs.splice(i, 1);
      }
    }

    // 天空时间（薄云缓慢流动）
    this.skyMat.uniforms.uTime.value = elapsed;

    // 薄雾带漂移
    for (let i = 0; i < this.mists.length; i++) {
      const b = this.mistBase[i];
      const sp = this.mists[i];
      sp.position.x = b.x + Math.sin(elapsed * 0.018 + b.phase) * 1.5;
      sp.position.y = b.y + Math.sin(elapsed * 0.07 + b.phase * 1.7) * 0.07;
    }

    // 星星轻微闪烁
    if (this.stars.visible) {
      this.starMat.opacity = this.starBaseOpacity * (0.86 + 0.1 * Math.sin(elapsed * 0.8));
    }

    // 近景大雪粒
    if (this.nearSnowPoints.visible) {
      const p = this.nearSnowPos;
      const n = p.length / 3;
      for (let i = 0; i < n; i++) {
        const ph = this.nearSnowSeed[i * 3];
        const sp = this.nearSnowSeed[i * 3 + 1] * this.snowSpeed;
        p[i * 3] += Math.sin(elapsed * 0.5 + ph) * 0.18 * dt + 0.06 * dt;
        p[i * 3 + 1] -= sp * dt;
        p[i * 3 + 2] += Math.cos(elapsed * 0.4 + ph * 1.4) * 0.12 * dt;
        if (p[i * 3 + 1] < 0.02) {
          p[i * 3 + 1] = 3.9 + Math.random() * 0.5;
          p[i * 3] = -1.4 + Math.random() * 4.8;
          p[i * 3 + 2] = -1.2 + Math.random() * 5.4;
        }
      }
      (this.nearSnowPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // 冰晶缓慢漂浮与闪烁
    if (this.icePoints.visible) {
      const p = this.icePos;
      const n = p.length / 3;
      for (let i = 0; i < n; i++) {
        const ph = this.icePhase[i];
        p[i * 3] += Math.sin(elapsed * 0.42 + ph) * 0.06 * dt;
        p[i * 3 + 1] += Math.cos(elapsed * 0.35 + ph * 1.3) * 0.04 * dt;
        p[i * 3 + 2] += Math.cos(elapsed * 0.38 + ph) * 0.06 * dt;
      }
      (this.icePoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      this.iceMat.opacity = clamp(this.weather.iceGlint * (0.62 + 0.16 * Math.sin(elapsed * 1.7)), 0, 0.78);
    }
  }

  dispose() {
    this.skyMat.dispose();
    this.skyMesh.geometry.dispose();
    this.groundMat.dispose();
    this.thawMat.map?.dispose();
    this.thawMat.dispose();
    this.moundMat.dispose();
    this.snowMat.map?.dispose();
    this.snowMat.dispose();
    this.snowPoints.geometry.dispose();
    this.ringMat.dispose();
    this.ringMesh.geometry.dispose();
    this.puffTex.dispose();
    this.warmSpriteMat.map?.dispose();
    this.warmSpriteMat.dispose();
    for (const pf of this.puffs) {
      this.scene.remove(pf.points);
      pf.points.geometry.dispose();
      (pf.points.material as THREE.PointsMaterial).dispose();
    }
  }
}

