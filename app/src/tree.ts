import * as THREE from 'three';
import { FIXED_SEED, MAX_YEAR, YEAR_HEIGHT_M } from './config';
import { clamp, easeOutBack, easeOutCubic, lerp, mulberry32, smoothstep } from './utils';

/**
 * 十年欧洲云杉 · 连续层级生长模型（v0.6，采用方案 A「晨露嫩芽 · 柔叶云杉」）
 *
 * 与 v0.5 的“整树快照插值”彻底不同（参考《地下的森林》开发日志的层级生长法）：
 *   两片子叶的小芽 → 主干逐年向上抽长（下褐上绿、始终可见） → 轮生侧枝固定在当年树高的位置
 *   向外抽出（不再随整树平移） → 叶片按父枝到达位置的时间先后冒出。
 * 第 1～10 年全部由同一套成熟骨架按年龄连续派生；最终粒子树也从第 10 年状态表面采样。
 *
 * 视觉：柔边针叶簇卡片（Canvas 柔光笔触贴图 + MeshPhysicalMaterial 绒面柔光，淡青松绿），
 * 主干褐、新梢嫩绿，枝下段可见；固定机位下幼苗很小，随年龄慢慢长大占满画面。
 */

const H10 = YEAR_HEIGHT_M[MAX_YEAR];
const HY = YEAR_HEIGHT_M;

/** 连续年龄对应的树高（年份内线性；季节/生长节奏由体验层的 growthProgressInYear 驱动） */
function heightAt(age: number) {
  const a = clamp(age, 0, MAX_YEAR);
  const i = Math.min(MAX_YEAR - 1, Math.floor(a));
  return lerp(HY[i], HY[i + 1], a - i);
}

// ---- 方案 A 参数
const SEED = FIXED_SEED;
const WHORLS = 10;
const BIRTH_START = 1.42;
const BIRTH_STEP = 0.84;
const BRANCHES_MIN = 5;
const BRANCHES_MAX = 6;
const CROWN_R = 0.66;
const DROOP_BASE = 0.09;
const DROOP_SLOPE = 0.34;
const TIP_UP_BASE = 0.12;
const TIP_UP_RAND = 0.2;
const LEAF_DENSITY = 26;
const LEAF_W = 0.31;
const LEAF_H = 0.42;
const LEAF_GROW = 0.55;
const LEAF_LAG = 0.05;
const BRANCH_GROW = 0.95;

const PALETTE = {
  deep: '#4f8a70',
  mid: '#74ab8b',
  light: '#a9d5b4',
  fresh: '#d8f1c3',
  glow: '#d6f2df',
};
const TRUNK_OLD = '#8c6c55';
const TRUNK_YOUNG = '#9bbf7c';
const BRANCH_OLD = '#7a6555';
const BRANCH_YOUNG = '#93aa80';

const UP = new THREE.Vector3(0, 1, 0);
const TRUNK_SEG = 20;

interface BranchDef {
  whorl: number;
  y: number;
  az: number;
  len: number;
  droop: number;
  tipUp: number;
  r: number;
  birth: number;
  growDur: number;
}

interface CardDef {
  parent: 0 | 1; // 0=主枝 1=顶梢（方案 A 无二级小枝）
  ref: number;
  s: number;
  birth: number;
  growDur: number;
  w: number;
  h: number;
  quat: THREE.Quaternion;
  fresh: THREE.Color;
  mature: THREE.Color;
  yFixed: number;
  offX: number;
  offZ: number;
}

export interface SurfaceSample {
  count: number;
  pos: Float32Array;
  isNeedle: Uint8Array;
  refYT: Float32Array;
}

function treeOffset(y: number, out: THREE.Vector3) {
  out.set(0.022 * Math.sin(y * 2.1 + 0.35), y, 0.014 * Math.sin(y * 1.75 + 1.1));
  return out;
}

function branchPoint(b: BranchDef, s: number, L: number, out: THREE.Vector3) {
  const radial = Math.cos(b.droop) * L * s;
  const yy = -Math.sin(b.droop) * L * s * (1 - 0.5 * s * s) + b.tipUp * L * s * s * s;
  out.set(
    0.022 * Math.sin(b.y * 2.1 + 0.35) + Math.cos(b.az) * radial,
    b.y + yy,
    0.014 * Math.sin(b.y * 1.75 + 1.1) + Math.sin(b.az) * radial,
  );
  return out;
}

/** 枝条长度随树高增长：幼树不会一下甩出成年长度的巨枝 */
function ageLenFactor(H: number) {
  return 0.08 + 0.92 * Math.pow(clamp(H / H10, 0, 1), 1.05);
}

// ---- 树干粗细：第 10 年基部半径 3.8 cm（直径约 7.6 cm），随树高按幂函数增粗
const TRUNK_R10 = 0.042;
const TRUNK_R_EXP = 0.8;
function trunkBaseRadius(H: number) {
  return Math.max(0.0011, TRUNK_R10 * Math.pow(Math.max(H, 0.015) / H10, TRUNK_R_EXP));
}

/**
 * 上窄下宽：枝长不只按“成熟树里的绝对高度”取值，还按“当前树高中的相对高度”再收一层锥度，
 * 所以每一年从幼苗起都是下宽上尖的塔形（越高的枝层越短）。
 * 第 10 年（H = H10）时系数恰好为 1，成熟树轮廓保持原样。
 */
function branchShapeFactor(b: BranchDef, H: number) {
  const uNow = clamp(b.y / Math.max(H, 1e-4), 0, 1);
  const uMat = clamp(b.y / H10, 0, 1);
  // 指数 1.45：越靠近树顶收得越快，幼树也能看出明显的下宽上尖轮廓
  const cone = (u: number) => 0.08 + 0.92 * Math.pow(1 - u, 1.45);
  return cone(uNow) / Math.max(cone(uMat), 0.05);
}

// ---------------------------------------------------------------- 贴图与几何

/** 柔边针叶簇（近白柔光笔触；颜色由实例色 + 季节色染出淡青松绿） */
function makeLeafTexture(): THREE.CanvasTexture {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d')!;
  const rand = mulberry32(0x51a7);
  const baseX = S * 0.5;
  const baseY = S - 8;
  const twigTop = S * 0.4;
  ctx.lineCap = 'round';

  // 淡叶团体积
  ctx.save();
  ctx.translate(baseX, S * 0.52);
  ctx.scale(0.92, 1.24);
  const blob = ctx.createRadialGradient(0, 0, 6, 0, 0, S * 0.42);
  blob.addColorStop(0, 'rgba(246,255,238,0.14)');
  blob.addColorStop(0.55, 'rgba(240,252,232,0.07)');
  blob.addColorStop(1, 'rgba(240,252,232,0)');
  ctx.fillStyle = blob;
  ctx.beginPath();
  ctx.arc(0, 0, S * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 小枝
  ctx.strokeStyle = 'rgba(230,242,218,0.45)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.quadraticCurveTo(baseX + 4, S * 0.64, baseX - 2, twigTop);
  ctx.stroke();

  const rows = 10;
  const drawNeedle = (bx: number, by: number, ang: number, len: number, soft: number) => {
    const ex = bx + Math.sin(ang) * len;
    const ey = by - Math.cos(ang) * len;
    const mx = bx + Math.sin(ang) * len * 0.5;
    const my = by - Math.cos(ang) * len * 0.48;
    ctx.strokeStyle = `rgba(242,253,234,${0.1 * soft})`;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
    ctx.strokeStyle = `rgba(244,253,235,${0.3 * soft})`;
    ctx.lineWidth = 5.4;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
    ctx.strokeStyle = `rgba(250,255,242,${0.82 * soft})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,255,250,${0.42 * soft})`;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(bx + 0.8, by);
    ctx.quadraticCurveTo(mx + 0.8, my, ex, ey);
    ctx.stroke();
  };

  for (let side = -1; side <= 1; side += 2) {
    for (let k = 0; k < rows; k++) {
      const f = (k + 0.45) / rows;
      const by0 = baseY - f * (baseY - twigTop) * 0.98;
      const bx0 = baseX + Math.sin(f * 3) * 2.2;
      for (let j = 0; j < 2; j++) {
        const ang = side * (0.36 + rand() * 0.58) + (rand() - 0.5) * 0.1;
        const len = S * (0.32 + rand() * 0.2) * (0.72 + 0.42 * (1 - f));
        drawNeedle(bx0, by0, ang, len, j === 0 ? 1 : 0.72);
      }
      const angShort = side * (0.24 + rand() * 0.75);
      const lenShort = S * (0.18 + rand() * 0.12) * (0.8 + 0.3 * (1 - f));
      drawNeedle(bx0 + side * 2, by0 + 4, angShort, lenShort, 0.62);
    }
    for (let k = 0; k < 2; k++) {
      const ang = side * (0.4 + k * 0.32 + rand() * 0.2);
      drawNeedle(baseX, baseY - 6 - k * 10, ang, S * (0.2 + rand() * 0.08), 0.6);
    }
  }
  for (let k = 0; k < 7; k++) {
    const ang = (k - 3) * 0.17 + (rand() - 0.5) * 0.12;
    const len = S * 0.25 * (0.8 + rand() * 0.3);
    drawNeedle(baseX - 2, twigTop + 8, ang, len, 0.8);
  }

  const cv2 = document.createElement('canvas');
  cv2.width = cv2.height = S;
  const c2 = cv2.getContext('2d')!;
  c2.filter = 'blur(1.25px)';
  c2.drawImage(cv, 0, 0);
  const tex = new THREE.CanvasTexture(cv2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeCotyledonTexture(): THREE.CanvasTexture {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d')!;
  ctx.filter = 'blur(1px)';
  const g = ctx.createLinearGradient(0, 18, 0, 116);
  g.addColorStop(0, 'rgba(255,255,244,0.5)');
  g.addColorStop(0.42, 'rgba(248,255,236,0.92)');
  g.addColorStop(1, 'rgba(226,244,210,0.8)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(64, 118);
  ctx.bezierCurveTo(20, 92, 16, 46, 40, 24);
  ctx.bezierCurveTo(60, 8, 86, 20, 92, 46);
  ctx.bezierCurveTo(102, 78, 88, 102, 64, 118);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,250,0.36)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 114);
  ctx.quadraticCurveTo(58, 64, 48, 30);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCardGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const h = 0.5;
  const pos = [
    -h, 0, 0, h, 0, 0, h, 1, 0, -h, 1, 0,
    0, 0, -h, 0, 0, h, 0, 1, h, 0, 1, -h,
  ];
  const uv = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1];
  const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function makeTubeGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.78, 1, 1, 5, 1, true);
  g.translate(0, 0.5, 0);
  return g;
}

// ---------------------------------------------------------------- 主树对象

export class SpruceTree {
  readonly group = new THREE.Group();
  readonly woodMesh: THREE.InstancedMesh;
  readonly needleMesh: THREE.InstancedMesh;
  readonly woodMat: THREE.MeshStandardMaterial;
  readonly needleMat: THREE.MeshPhysicalMaterial;

  private branches: BranchDef[] = [];
  private cards: CardDef[] = [];
  private cotyMeshes: THREE.Mesh[] = [];
  private displayedAge = 0;

  private nTrunkSeg = TRUNK_SEG;
  private nWood: number;
  private cOld = new THREE.Color(TRUNK_OLD);
  private cYoung = new THREE.Color(TRUNK_YOUNG);
  private cBrOld = new THREE.Color(BRANCH_OLD);
  private cBrYoung = new THREE.Color(BRANCH_YOUNG);
  private tmpColor = new THREE.Color();
  private tmpObj = new THREE.Object3D();
  private p0 = new THREE.Vector3();
  private p1 = new THREE.Vector3();
  private dirV = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private tmpV = new THREE.Vector3();

  constructor() {
    this.buildSkeleton();

    // 木部：一根 InstancedMesh 画主干 + 主枝
    this.nWood = this.nTrunkSeg + this.branches.length * 3;
    this.woodMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0 });
    this.woodMesh = new THREE.InstancedMesh(makeTubeGeometry(), this.woodMat, this.nWood);
    this.woodMesh.castShadow = true;
    this.woodMesh.receiveShadow = true;
    this.woodMesh.frustumCulled = false;
    this.woodMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.nWood; i++) this.woodMesh.setColorAt(i, this.cOld);

    // 叶片：双面交叉柔边卡片
    this.needleMat = new THREE.MeshPhysicalMaterial({
      map: makeLeafTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      alphaTest: 0.012,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.46,
      metalness: 0,
      sheen: 0.55,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(PALETTE.light),
      clearcoat: 0.22,
      clearcoatRoughness: 0.62,
      emissive: new THREE.Color(PALETTE.glow),
      emissiveIntensity: 0.12,
    });
    this.needleMesh = new THREE.InstancedMesh(makeCardGeometry(), this.needleMat, this.cards.length);
    this.needleMesh.frustumCulled = false;
    this.needleMesh.renderOrder = 2;
    this.needleMesh.castShadow = false;
    this.needleMesh.receiveShadow = false;
    this.needleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.cards.length; i++) this.needleMesh.setColorAt(i, this.cards[i].fresh);

    this.group.add(this.woodMesh, this.needleMesh);

    // 子叶（小芽期）
    const cotyMat = new THREE.MeshStandardMaterial({
      map: makeCotyledonTexture(),
      color: new THREE.Color('#cfe8ae'),
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.52,
      metalness: 0,
      emissive: new THREE.Color('#e6f6cf'),
      emissiveIntensity: 0.16,
    });
    const cotyGeo = new THREE.PlaneGeometry(1, 1);
    cotyGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(cotyGeo, cotyMat);
      m.renderOrder = 3;
      m.visible = false;
      this.cotyMeshes.push(m);
      this.group.add(m);
    }

    this.group.visible = false;
    this.apply(0);
  }

  // ---------- 骨架：轮生枝 + 叶片卡片（确定性，只生成一次）
  private buildSkeleton() {
    const rand = mulberry32(SEED);
    const branches = this.branches;
    const cards = this.cards;

    for (let j = 0; j < WHORLS; j++) {
      const whorlBirth = BIRTH_START + j * BIRTH_STEP;
      const H = heightAt(whorlBirth);
      const y = Math.max(0.018, H * 0.9);
      const t = clamp(y / H10, 0, 1);
      const n = BRANCHES_MIN + Math.floor(rand() * (BRANCHES_MAX - BRANCHES_MIN + 1));
      const start = rand() * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const az = start + (k / n) * Math.PI * 2 + (rand() - 0.5) * 0.42;
        const prof = Math.pow(1 - t, 0.62) * 0.86 + 0.12;
        const len = CROWN_R * prof * (0.76 + rand() * 0.36);
        const lowK = smoothstep(0, 0.12, t);
        const droop = (DROOP_BASE + t * DROOP_SLOPE + (rand() - 0.5) * 0.14) * (0.68 + 0.32 * lowK);
        const tipUp = TIP_UP_BASE + rand() * TIP_UP_RAND + (1 - lowK) * 0.06;
        const r = 0.0022 + 0.0085 * Math.pow(len / CROWN_R, 0.8) * (0.85 + rand() * 0.3);
        const birth = whorlBirth + (k / Math.max(1, n)) * 0.07 + rand() * 0.05;
        const growDur = BRANCH_GROW * (0.86 + rand() * 0.28);
        branches.push({ whorl: j, y, az, len, droop, tipUp, r, birth, growDur });
      }
    }

    const colorAt = (tM: number, bright: number) => {
      const c = new THREE.Color();
      if (tM < 0.55) c.set(PALETTE.deep).lerp(new THREE.Color(PALETTE.mid), tM / 0.55);
      else c.set(PALETTE.mid).lerp(new THREE.Color(PALETTE.light), ((tM - 0.55) / 0.45) * 0.88);
      c.multiplyScalar(clamp(bright, 0.8, 1.16));
      return c;
    };
    const sizeAt = (birth: number) =>
      clamp(0.12 + 0.88 * Math.pow(clamp(heightAt(birth) / H10, 0, 1), 0.9), 0.14, 1);
    const quatFromDir = (dx: number, dy: number, dz: number, roll: number) => {
      const d = new THREE.Vector3(dx, dy, dz).normalize();
      const q0 = new THREE.Quaternion().setFromUnitVectors(UP, d);
      const q1 = new THREE.Quaternion().setFromAxisAngle(UP, roll);
      return q0.multiply(q1);
    };

    branches.forEach((b, bi) => {
      const count = Math.max(2, Math.round(b.len * LEAF_DENSITY));
      const tM = clamp(b.y / H10, 0, 1);
      for (let k = 0; k < count; k++) {
        const s = clamp(0.16 + ((k + 0.5) / count) * 0.8 + (rand() - 0.5) * 0.05, 0.12, 0.985);
        const reach = 1 - Math.pow(1 - s, 1 / 3);
        const birth = b.birth + reach * b.growDur + LEAF_LAG + rand() * 0.08;
        const sf = sizeAt(birth);
        const w = LEAF_W * sf * (0.82 + rand() * 0.34);
        const h = LEAF_H * sf * (0.82 + rand() * 0.34);
        branchPoint(b, s + 0.04, 1, this.p0);
        branchPoint(b, s, 1, this.p1);
        const tx = this.p0.x - this.p1.x;
        const ty = this.p0.y - this.p1.y;
        const tz = this.p0.z - this.p1.z;
        const dx = tx * 0.55 + Math.cos(b.az) * 0.55 + (rand() - 0.5) * 0.3;
        const dy = ty * 0.5 + 0.16 + rand() * 0.32;
        const dz = tz * 0.55 + Math.sin(b.az) * 0.55 + (rand() - 0.5) * 0.3;
        cards.push({
          parent: 0,
          ref: bi,
          s,
          birth,
          growDur: LEAF_GROW * (0.8 + rand() * 0.4),
          w,
          h,
          quat: quatFromDir(dx, dy, dz, (rand() - 0.5) * 1.9),
          fresh: new THREE.Color(PALETTE.fresh).multiplyScalar(0.94 + rand() * 0.1),
          mature: colorAt(tM + (rand() - 0.5) * 0.1, 0.9 + rand() * 0.2),
          yFixed: 0,
          offX: 0,
          offZ: 0,
        });
      }
      // 枝梢一簇
      {
        const tipBirth = b.birth + b.growDur * 0.9 + LEAF_LAG + rand() * 0.05;
        const sf = sizeAt(tipBirth);
        const w = LEAF_W * sf * (0.92 + rand() * 0.24);
        const h = LEAF_H * sf * (0.92 + rand() * 0.24);
        cards.push({
          parent: 0,
          ref: bi,
          s: 0.985,
          birth: tipBirth,
          growDur: LEAF_GROW * (0.8 + rand() * 0.35),
          w,
          h,
          quat: quatFromDir(
            Math.cos(b.az) * 0.55 + (rand() - 0.5) * 0.3,
            0.22 + rand() * 0.3,
            Math.sin(b.az) * 0.55 + (rand() - 0.5) * 0.3,
            (rand() - 0.5) * 1.8,
          ),
          fresh: new THREE.Color(PALETTE.fresh).multiplyScalar(0.95 + rand() * 0.1),
          mature: colorAt(tM + 0.02 + (rand() - 0.5) * 0.08, 0.94 + rand() * 0.18),
          yFixed: 0,
          offX: 0,
          offZ: 0,
        });
      }
    });

    // 顶梢（随主干越过高度逐年出现）
    const nLeader = 34;
    for (let k = 0; k < nLeader; k++) {
      const birth = 0.34 + (k / (nLeader - 1)) * 9.38 + (rand() - 0.5) * 0.06;
      const yFixed = Math.max(0.018, heightAt(birth) * 0.94);
      const sf = sizeAt(birth);
      const az = rand() * Math.PI * 2;
      const radial = 0.015 + rand() * 0.035;
      const w = LEAF_W * sf * (0.68 + rand() * 0.3);
      const h = LEAF_H * sf * (0.68 + rand() * 0.3);
      cards.push({
        parent: 1,
        ref: 0,
        s: 0,
        birth,
        growDur: LEAF_GROW * (0.75 + rand() * 0.35),
        w,
        h,
        quat: quatFromDir(
          Math.cos(az) * (0.3 + rand() * 0.3),
          0.82 + rand() * 0.35,
          Math.sin(az) * (0.3 + rand() * 0.3),
          (rand() - 0.5) * 1.6,
        ),
        fresh: new THREE.Color(PALETTE.fresh).multiplyScalar(0.96 + rand() * 0.1),
        mature: colorAt(yFixed / H10 + 0.05, 0.94 + rand() * 0.18),
        yFixed,
        offX: Math.cos(az) * radial,
        offZ: Math.sin(az) * radial,
      });
    }
  }

  // ---------- 体验层接口（保持旧 API 兼容）
  /** 兼容旧调用：k0/k1 为相邻年份，t∈[0,1] 为年内进度 → 连续年龄 k0+(k1-k0)·t */
  setBlend(k0: number, k1: number, t: number) {
    this.apply(clamp(k0 + (k1 - k0) * clamp(t, 0, 1), 0, MAX_YEAR));
  }

  setAge(age: number) {
    this.apply(clamp(age, 0, MAX_YEAR));
  }

  get age() {
    return this.displayedAge;
  }

  // ---------- 连续年龄 → 几何
  private apply(age: number) {
    const H = Math.max(0.004, heightAt(age));
    const wood = this.woodMesh;
    const cardMesh = this.needleMesh;
    let wi = 0;

    // 主干
    const baseR = trunkBaseRadius(H);
    for (let i = 0; i < this.nTrunkSeg; i++) {
      const rel = i / this.nTrunkSeg;
      const relMid = (i + 0.5) / this.nTrunkSeg;
      const yA = H * rel;
      const yB = H * ((i + 1) / this.nTrunkSeg);
      const r = Math.max(0.00035, baseR * (1 - 0.92 * Math.pow(relMid, 0.9)));
      treeOffset(yA, this.p0);
      this.tmpObj.position.copy(this.p0);
      this.tmpObj.quaternion.set(0, 0, 0, 1);
      this.tmpObj.scale.set(r, Math.max(0.0002, yB - yA), r);
      this.tmpObj.updateMatrix();
      wood.setMatrixAt(wi, this.tmpObj.matrix);
      const green = clamp(
        Math.max(
          smoothstep(0.7, 1.0, relMid) * (1 - 0.4 * smoothstep(4, 10, age)),
          (1 - smoothstep(0.85, 1.9, age)) * (1 - 0.22 * relMid),
        ),
        0,
        1,
      );
      this.tmpColor.copy(this.cOld).lerp(this.cYoung, green);
      wood.setColorAt(wi, this.tmpColor);
      wi++;
    }

    const ageLenK = ageLenFactor(H);

    // 主枝
    for (let bi = 0; bi < this.branches.length; bi++) {
      const b = this.branches[bi];
      const g = easeOutCubic(clamp((age - b.birth) / b.growDur, 0, 1));
      if (g <= 0.001) {
        for (let s = 0; s < 3; s++) this.hideWood(wi++);
        continue;
      }
      // 长度按当前树高里的相对位置收锥度（上窄下宽），粗细仍按树龄
      const lenK = ageLenK * branchShapeFactor(b, H);
      const L = b.len * lenK * g;
      const rBase = Math.max(0.0003, b.r * Math.pow(g, 0.65) * (0.42 + 0.58 * ageLenK));
      this.tmpColor.copy(this.cBrYoung).lerp(this.cBrOld, smoothstep(0.1, 1.9, age - b.birth));
      for (let s = 0; s < 3; s++) {
        const s0 = s / 3;
        const s1 = (s + 1) / 3;
        branchPoint(b, s0, L, this.p0);
        branchPoint(b, s1, L, this.p1);
        this.setTube(wi, this.p0, this.p1, rBase * (1 - 0.7 * s0));
        wood.setColorAt(wi, this.tmpColor);
        wi++;
      }
    }
    wood.instanceMatrix.needsUpdate = true;
    if (wood.instanceColor) wood.instanceColor.needsUpdate = true;

    // 叶片卡片
    for (let i = 0; i < this.cards.length; i++) {
      const c = this.cards[i];
      const g = clamp((age - c.birth) / c.growDur, 0, 1);
      if (g <= 0.001) {
        this.hideCard(i);
        continue;
      }
      let px: number;
      let py: number;
      let pz: number;
      let sizeK = 1;
      if (c.parent === 0) {
        const b = this.branches[c.ref];
        const gb = easeOutCubic(clamp((age - b.birth) / b.growDur, 0, 1));
        if (gb <= 0.001) {
          this.hideCard(i);
          continue;
        }
        const sfNow = branchShapeFactor(b, H);
        branchPoint(b, c.s, b.len * ageLenK * sfNow * gb, this.p0);
        // 上部的短枝配更小的叶簇，突出上窄下宽（第 10 年 sfNow=1，成熟树不变）
        sizeK = 0.5 + 0.5 * clamp(sfNow, 0, 1);
        px = this.p0.x;
        py = this.p0.y;
        pz = this.p0.z;
      } else {
        treeOffset(c.yFixed, this.p0);
        px = this.p0.x + c.offX;
        py = c.yFixed;
        pz = this.p0.z + c.offZ;
      }
      if (py > H + 0.02) {
        this.hideCard(i);
        continue;
      }
      const gs = easeOutBack(g) * sizeK;
      this.tmpObj.position.set(px, py, pz);
      this.tmpObj.quaternion.copy(c.quat);
      this.tmpObj.scale.set(c.w * gs, c.h * gs, c.w * gs);
      this.tmpObj.updateMatrix();
      cardMesh.setMatrixAt(i, this.tmpObj.matrix);
      this.tmpColor.copy(c.fresh).lerp(c.mature, smoothstep(0, 1.7, age - c.birth));
      cardMesh.setColorAt(i, this.tmpColor);
    }
    cardMesh.instanceMatrix.needsUpdate = true;
    if (cardMesh.instanceColor) cardMesh.instanceColor.needsUpdate = true;

    // 子叶（只在幼苗最初一两年出现；随幼苗长高停在茎顶，之后淡出）
    const cotGrow = smoothstep(0.1, 0.42, age);
    const cotFade = 1 - smoothstep(1.12, 1.62, age);
    const cotS = cotGrow * cotFade * smoothstep(0.004, 0.02, H);
    for (let i = 0; i < this.cotyMeshes.length; i++) {
      const m = this.cotyMeshes[i];
      if (cotS <= 0.01) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      const side = i === 0 ? -1 : 1;
      treeOffset(Math.max(0.008, H * 0.86), this.p0);
      this.p0.x += side * 0.004;
      m.position.copy(this.p0);
      m.rotation.set(i === 0 ? 0.15 : -0.1, 0, side * 0.9);
      const size = 0.036 * cotS;
      m.scale.set(size, size * 1.35, 1);
    }

    this.displayedAge = age;
    this.group.visible = age > 0.004;
  }

  private setTube(index: number, p0: THREE.Vector3, p1: THREE.Vector3, r: number) {
    this.dirV.subVectors(p1, p0);
    const len = this.dirV.length();
    if (len < 1e-6) {
      this.hideWood(index);
      return;
    }
    this.dirV.divideScalar(len);
    this.q.setFromUnitVectors(UP, this.dirV);
    this.tmpObj.position.copy(p0);
    this.tmpObj.quaternion.copy(this.q);
    this.tmpObj.scale.set(Math.max(r, 0.0003), len, Math.max(r, 0.0003));
    this.tmpObj.updateMatrix();
    this.woodMesh.setMatrixAt(index, this.tmpObj.matrix);
  }

  private hideWood(index: number) {
    this.tmpObj.position.set(0, -10, 0);
    this.tmpObj.quaternion.set(0, 0, 0, 1);
    this.tmpObj.scale.set(0.0001, 0.0001, 0.0001);
    this.tmpObj.updateMatrix();
    this.woodMesh.setMatrixAt(index, this.tmpObj.matrix);
  }

  private hideCard(index: number) {
    this.tmpObj.position.set(0, -10, 0);
    this.tmpObj.quaternion.set(0, 0, 0, 1);
    this.tmpObj.scale.set(0.0001, 0.0001, 0.0001);
    this.tmpObj.updateMatrix();
    this.needleMesh.setMatrixAt(index, this.tmpObj.matrix);
  }

  // ---------- 季节 / 升华外观
  setSeasonLook(tint: THREE.Color, frost: number, springFresh: number) {
    this.needleMat.color.copy(tint);
    const youth = 1 - smoothstep(0.35, 3.2, this.displayedAge);
    if (youth > 0.002) {
      this.needleMat.color.r *= 1 + 0.22 * youth;
      this.needleMat.color.g *= 1 + 0.1 * youth;
      this.needleMat.color.b *= 1 - 0.03 * youth;
    }
    const glowC = new THREE.Color(PALETTE.glow);
    this.needleMat.emissive.copy(glowC).multiplyScalar(0.075);
    const frostCol = new THREE.Color('#c4d8ea');
    this.needleMat.emissive.r += frostCol.r * frost * 0.2;
    this.needleMat.emissive.g += frostCol.g * frost * 0.2;
    this.needleMat.emissive.b += frostCol.b * frost * 0.2;
    const fresh = new THREE.Color('#7fb062');
    const fk = springFresh * (0.11 + 0.05 * youth);
    this.needleMat.emissive.r += fresh.r * fk;
    this.needleMat.emissive.g += fresh.g * fk;
    this.needleMat.emissive.b += fresh.b * fk;
  }

  setWarmEmissive(intensity: number, colorHex = 0xffb45e) {
    const c = new THREE.Color(colorHex);
    this.woodMat.emissive.copy(c);
    this.woodMat.emissiveIntensity = intensity * 0.85;
    this.needleMat.emissive.copy(c);
    this.needleMat.emissiveIntensity = intensity * 0.9;
  }

  setOpacity(o: number) {
    const op = clamp(o, 0, 1);
    const tr = op < 0.999;
    this.woodMat.transparent = tr;
    this.woodMat.opacity = op;
    this.woodMat.depthWrite = !tr;
    this.needleMat.opacity = op;
  }

  setShadows(enabled: boolean, _needleShadow: boolean) {
    this.woodMesh.castShadow = enabled;
    this.woodMesh.receiveShadow = enabled;
    // 柔边半透明叶卡不投影（避免矩形硬影）；由枝叶自遮挡与地面柔影承担体积感
    this.needleMesh.castShadow = false;
    this.needleMesh.receiveShadow = false;
  }

  // ---------- 第 10 年表面采样（供原位粒子化继承轮廓）
  sampleSurface(total: number, rand: () => number): SurfaceSample {
    const pos = new Float32Array(total * 3);
    const isNeedle = new Uint8Array(total);
    const refYT = new Float32Array(total);
    const woodCount = Math.min(Math.round(total * 0.29), total);
    const needleCount = total - woodCount;
    const v = new THREE.Vector3();
    const dir = new THREE.Vector3();

    // 候选主枝按长度加权
    const weights = this.branches.map((b) => b.len);
    const wSum = weights.reduce((s, w) => s + w, 0);
    const pickBranch = () => {
      let r = rand() * wSum;
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) return this.branches[i];
      }
      return this.branches[this.branches.length - 1];
    };

    let w = 0;
    // 木部：主干 8% + 主枝 92%
    const trunkN = Math.max(1, Math.round(woodCount * 0.08));
    for (let i = 0; i < woodCount; i++) {
      if (i < trunkN) {
        const y = rand() * H10 * 0.98;
        const baseR = trunkBaseRadius(H10);
        const r = Math.max(0.001, baseR * (1 - 0.92 * Math.pow(y / H10, 0.9)));
        treeOffset(y, v);
        const a = rand() * Math.PI * 2;
        pos[w * 3] = v.x + Math.cos(a) * r;
        pos[w * 3 + 1] = y;
        pos[w * 3 + 2] = v.z + Math.sin(a) * r;
      } else {
        const b = pickBranch();
        const s = 0.04 + rand() * 0.96;
        branchPoint(b, s, b.len, v);
        pos[w * 3] = v.x + (rand() - 0.5) * 0.016;
        pos[w * 3 + 1] = Math.max(0, v.y + (rand() - 0.5) * 0.016);
        pos[w * 3 + 2] = v.z + (rand() - 0.5) * 0.016;
      }
      isNeedle[w] = 0;
      refYT[w] = clamp(pos[w * 3 + 1] / H10, 0, 1);
      w++;
    }

    // 针叶：从第 10 年的叶卡上取点
    for (let i = 0; i < needleCount; i++) {
      const c = this.cards[Math.floor(rand() * this.cards.length) % this.cards.length];
      if (c.parent === 0) {
        const b = this.branches[c.ref];
        branchPoint(b, c.s, b.len, v);
      } else {
        treeOffset(c.yFixed, v);
        v.x += c.offX;
        v.z += c.offZ;
      }
      dir.set(0, 1, 0).applyQuaternion(c.quat);
      const along = rand() * 0.92 * c.h;
      const lat = (rand() - 0.5) * c.w * 0.55;
      pos[w * 3] = v.x + dir.x * along + lat;
      pos[w * 3 + 1] = Math.max(0, v.y + dir.y * along);
      pos[w * 3 + 2] = v.z + dir.z * along + (rand() - 0.5) * c.w * 0.3;
      isNeedle[w] = 1;
      refYT[w] = clamp(pos[w * 3 + 1] / H10, 0, 1);
      w++;
    }

    return { count: total, pos, isNeedle, refYT };
  }

  dispose() {
    this.woodMesh.geometry.dispose();
    this.needleMesh.geometry.dispose();
    this.woodMat.dispose();
    this.needleMat.dispose();
    this.woodMesh.dispose();
    this.needleMesh.dispose();
  }
}
