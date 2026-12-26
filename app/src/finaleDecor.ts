import * as THREE from 'three';
import { FIXED_SEED, MAX_YEAR, YEAR_HEIGHT_M } from './config';
import { SurfaceSample } from './tree';
import { clamp, mulberry32 } from './utils';

const H = YEAR_HEIGHT_M[MAX_YEAR];

function radialTexture(inner: string, mid: string) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.3, mid);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface Spark {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  r: number; g: number; b: number;
  size: number;
  gravity: number;
}

/**
 * 终章装饰与动态特效（与 FinaleParticles 共享第 10 年实体树表面采样）：
 *  常驻：约 150 颗彩色金属装饰球、250 颗闪烁彩灯、树底旋转星盘光纹、暖金散景光斑；
 *  比耶(✌️)：漫天飘雪、暖金极光幕、金色流星雨；
 *  食指(☝️)：升空拖尾烟花（多色 + 惊喜爱心烟花）与指尖金色流光。
 */
export class FinaleDecor {
  readonly group = new THREE.Group();

  private readonly ornaments: THREE.InstancedMesh;
  private readonly ornamentMat: THREE.MeshStandardMaterial;
  private readonly lights: THREE.Points;
  private readonly lightsMat: THREE.ShaderMaterial;
  private readonly disk: THREE.Mesh;
  private readonly diskMat: THREE.ShaderMaterial;
  private readonly bokeh: THREE.Sprite[] = [];
  private readonly bokehTex: THREE.Texture;

  // 比耶特效
  private readonly victoryGroup = new THREE.Group();
  private readonly snowPoints: THREE.Points;
  private readonly snowPos: Float32Array;
  private readonly snowSeed: Float32Array;
  private readonly snowMat: THREE.PointsMaterial;
  private readonly aurora: THREE.Mesh;
  private readonly auroraMat: THREE.ShaderMaterial;
  private readonly meteors: THREE.Points;
  private readonly meteorPos: Float32Array;
  private readonly meteorSeed: Float32Array;
  private readonly meteorMat: THREE.PointsMaterial;

  // 烟花与指尖流光共用粒子池
  private readonly sparks: Spark[] = [];
  private readonly sparkPool = 1600;
  private readonly sparkPos = new Float32Array(1600 * 3);
  private readonly sparkCol = new Float32Array(1600 * 3);
  private readonly sparkSize = new Float32Array(1600);
  private readonly sparkPoints: THREE.Points;
  private readonly sparkMat: THREE.ShaderMaterial;
  private fireworkActive = false;
  private fireworkTimer = 0.2;
  private burstCount = 0;
  private trailAcc = 0;

  private readonly pointScaleBase = 1000;
  private readonly rand = mulberry32(FIXED_SEED ^ 0xdec0a7);
  private visible = false;

  constructor(sample: SurfaceSample, randomSeed = FIXED_SEED) {
    const rand = mulberry32(randomSeed ^ 0xa11ce);
    const pointScale = this.pointScaleBase;

    // ---- 装饰球：从树冠表层采样 150 个位置（金 / 红 / 琥珀 / 祖母绿）
    const ORN = 150;
    const ballGeo = new THREE.SphereGeometry(1, 12, 10);
    this.ornamentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.82,
      emissive: 0x2a1606,
      emissiveIntensity: 0.45,
    });
    this.ornaments = new THREE.InstancedMesh(ballGeo, this.ornamentMat, ORN);
    const ornColors = [
      new THREE.Color('#ffd479'), // 金
      new THREE.Color('#e04a4a'), // 红
      new THREE.Color('#ff9a3c'), // 琥珀
      new THREE.Color('#3fbf8f'), // 祖母绿
    ];
    const dummy = new THREE.Object3D();
    const tmpCol = new THREE.Color();
    for (let i = 0; i < ORN; i++) {
      // 偏向树冠外缘，且按高度避让顶端星
      let idx = Math.floor(rand() * sample.count);
      for (let tries = 0; tries < 12; tries++) {
        const x = sample.pos[idx * 3];
        const z = sample.pos[idx * 3 + 2];
        const y = sample.pos[idx * 3 + 1];
        const rr = Math.hypot(x, z);
        const crownR = 0.52 * (Math.pow(1 - clamp(y / H, 0, 1), 0.72) * 1.06 + 0.1);
        if (rr > crownR * 0.55 && y > 0.12 && y < H - 0.14) break;
        idx = Math.floor(rand() * sample.count);
      }
      const x = sample.pos[idx * 3];
      const y = sample.pos[idx * 3 + 1];
      const z = sample.pos[idx * 3 + 2];
      const s = 0.012 + rand() * 0.009;
      dummy.position.set(x, y, z);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      this.ornaments.setMatrixAt(i, dummy.matrix);
      tmpCol.copy(ornColors[Math.floor(rand() * ornColors.length)]);
      this.ornaments.setColorAt(i, tmpCol);
    }
    this.ornaments.instanceMatrix.needsUpdate = true;
    if (this.ornaments.instanceColor) this.ornaments.instanceColor.needsUpdate = true;
    this.ornaments.frustumCulled = false;
    this.ornaments.renderOrder = 3;
    this.group.add(this.ornaments);

    // ---- 250 颗闪烁微米彩灯（自定义 shader，呼吸闪烁）
    const LIGHTS = 250;
    const lp = new Float32Array(LIGHTS * 3);
    const lc = new Float32Array(LIGHTS * 3);
    const ls = new Float32Array(LIGHTS);
    const lseed = new Float32Array(LIGHTS);
    const lampCols = [
      new THREE.Color('#fff0c2'),
      new THREE.Color('#ffd269'),
      new THREE.Color('#ff7b6b'),
      new THREE.Color('#66e3b8'),
      new THREE.Color('#9ec6ff'),
    ];
    for (let i = 0; i < LIGHTS; i++) {
      const idx = Math.floor(rand() * sample.count);
      lp[i * 3] = sample.pos[idx * 3];
      lp[i * 3 + 1] = sample.pos[idx * 3 + 1];
      lp[i * 3 + 2] = sample.pos[idx * 3 + 2];
      tmpCol.copy(lampCols[Math.floor(rand() * lampCols.length)]);
      lc[i * 3] = tmpCol.r;
      lc[i * 3 + 1] = tmpCol.g;
      lc[i * 3 + 2] = tmpCol.b;
      ls[i] = 0.016 + rand() * 0.012;
      lseed[i] = rand();
    }
    const lgeo = new THREE.BufferGeometry();
    lgeo.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    lgeo.setAttribute('aColor', new THREE.BufferAttribute(lc, 3));
    lgeo.setAttribute('aSize', new THREE.BufferAttribute(ls, 1));
    lgeo.setAttribute('aSeed', new THREE.BufferAttribute(lseed, 1));
    this.lightsMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPointScale: { value: pointScale },
        uOpacity: { value: 1 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uPointScale;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aSeed;
        varying vec3 vColor;
        varying float vTw;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float tw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (2.2 + aSeed * 3.0) + aSeed * 37.0), 2.0);
          vTw = tw;
          vColor = aColor;
          gl_PointSize = aSize * (0.8 + 0.5 * tw) * uPointScale / max(-mv.z, 0.2);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vTw;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float a = pow(smoothstep(1.0, 0.0, d), 2.2) * vTw * uOpacity;
          gl_FragColor = vec4(vColor * a, a);
        }
      `,
    });
    this.lights = new THREE.Points(lgeo, this.lightsMat);
    this.lights.frustumCulled = false;
    this.lights.renderOrder = 5;
    this.group.add(this.lights);

    // ---- 树底旋转的暖金星盘光纹地板
    const diskGeo = new THREE.PlaneGeometry(2.9, 2.9);
    diskGeo.rotateX(-Math.PI / 2);
    this.diskMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float a = atan(p.y, p.x);
          float rot = a + uTime * 0.18;
          // 星芒光纹 + 同心细环
          float rays = pow(0.5 + 0.5 * sin(rot * 12.0 + sin(r * 8.0 - uTime * 0.6) * 0.7), 8.0);
          float rings = pow(0.5 + 0.5 * sin(r * 34.0 - uTime * 1.1), 6.0);
          float halo = smoothstep(1.0, 0.2, r) * (0.28 + 0.35 * rays + 0.18 * rings);
          float edge = smoothstep(1.0, 0.86, r);
          float v = halo * edge;
          vec3 col = mix(vec3(1.0, 0.66, 0.24), vec3(1.0, 0.88, 0.58), rays * 0.6 + (1.0 - r) * 0.3);
          gl_FragColor = vec4(col * v * uOpacity * 0.42, v * uOpacity * 0.42);
        }
      `,
    });
    this.disk = new THREE.Mesh(diskGeo, this.diskMat);
    this.disk.position.set(0, 0.026, 0);
    this.disk.renderOrder = 2;
    this.group.add(this.disk);

    // ---- 暖金散景光斑背景（树后方缓慢漂浮）
    this.bokehTex = radialTexture('rgba(255,214,138,0.85)', 'rgba(255,168,64,0.22)');
    for (let i = 0; i < 42; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.bokehTex,
        transparent: true,
        opacity: 0.1 + rand() * 0.2,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        color: i % 4 === 0 ? 0xffd9a0 : 0xffb964,
        fog: false,
      });
      const sp = new THREE.Sprite(mat);
      const ang = rand() * Math.PI * 2;
      const rad = 1.8 + rand() * 4.6;
      sp.position.set(Math.cos(ang) * rad, 0.3 + rand() * 3.1, -2.2 - rand() * 4.5);
      const size = 0.14 + Math.pow(rand(), 1.8) * 0.55;
      sp.scale.set(size, size, 1);
      sp.renderOrder = 1;
      this.group.add(sp);
      this.bokeh.push(sp);
    }

    // ================= 比耶(✌️) 特效：漫天飘雪 / 暖金极光幕 / 金色流星雨 =================
    const SN = 620;
    this.snowPos = new Float32Array(SN * 3);
    this.snowSeed = new Float32Array(SN * 3);
    for (let i = 0; i < SN; i++) {
      this.snowPos[i * 3] = (rand() - 0.5) * 9;
      this.snowPos[i * 3 + 1] = rand() * 6;
      this.snowPos[i * 3 + 2] = (rand() - 0.5) * 8 - 0.5;
      this.snowSeed[i * 3] = rand() * Math.PI * 2;
      this.snowSeed[i * 3 + 1] = 0.5 + rand() * 0.9;
      this.snowSeed[i * 3 + 2] = 0.35 + rand() * 0.9;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    this.snowMat = new THREE.PointsMaterial({
      map: radialTexture('rgba(255,244,220,0.95)', 'rgba(255,204,128,0.25)'),
      size: 0.045,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffe7b8,
      fog: false,
    });
    this.snowPoints = new THREE.Points(sGeo, this.snowMat);
    this.snowPoints.frustumCulled = false;
    this.victoryGroup.add(this.snowPoints);

    // 暖金极光幕（树后方的一面弧形帘幕）
    const aurGeo = new THREE.PlaneGeometry(11, 3.6, 48, 2);
    this.auroraMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float wave = sin(vUv.x * 11.0 + uTime * 0.5) * 0.08 + sin(vUv.x * 23.0 - uTime * 0.35) * 0.04;
          float v = abs(vUv.y - 0.55 - wave);
          float curtain = exp(-v * v * 26.0);
          float rays = 0.55 + 0.45 * sin(vUv.x * 48.0 + uTime * 0.7);
          float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
          float a = curtain * rays * edge * uOpacity * 0.55;
          vec3 col = mix(vec3(1.0, 0.68, 0.26), vec3(1.0, 0.9, 0.58), vUv.y);
          gl_FragColor = vec4(col * a, a);
        }
      `,
    });
    this.aurora = new THREE.Mesh(aurGeo, this.auroraMat);
    this.aurora.position.set(0, 2.4, -4.2);
    this.victoryGroup.add(this.aurora);

    // 金色流星雨（斜向划落的亮头 + 拖尾粒子）
    const MN = 240;
    this.meteorPos = new Float32Array(MN * 3);
    this.meteorSeed = new Float32Array(MN * 3);
    for (let i = 0; i < MN; i++) {
      const lane = Math.floor(i / 8);
      this.meteorSeed[i * 3] = lane / (MN / 8);
      this.meteorSeed[i * 3 + 1] = (i % 8) / 8; // 拖尾位置 0=头 1=尾
      this.meteorSeed[i * 3 + 2] = rand() * Math.PI * 2;
      this.meteorPos[i * 3 + 1] = 6;
    }
    const mGeo = new THREE.BufferGeometry();
    mGeo.setAttribute('position', new THREE.BufferAttribute(this.meteorPos, 3));
    this.meteorMat = new THREE.PointsMaterial({
      map: radialTexture('rgba(255,244,210,1)', 'rgba(255,180,80,0.4)'),
      size: 0.16,
      sizeAttenuation: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffe4a8,
      fog: false,
    });
    this.meteors = new THREE.Points(mGeo, this.meteorMat);
    this.meteors.frustumCulled = false;
    this.victoryGroup.add(this.meteors);

    this.victoryGroup.visible = false;
    this.group.add(this.victoryGroup);

    // ================= 烟花与指尖流光粒子池 =================
    for (let i = 0; i < this.sparkPool; i++) {
      this.sparks.push({ x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, r: 1, g: 1, b: 1, size: 0, gravity: 0 });
      this.sparkPos[i * 3 + 1] = -10;
      this.sparkSize[i] = 0;
    }
    const spGeo = new THREE.BufferGeometry();
    spGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    spGeo.setAttribute('aColor', new THREE.BufferAttribute(this.sparkCol, 3));
    spGeo.setAttribute('aSize', new THREE.BufferAttribute(this.sparkSize, 1));
    this.sparkMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uPointScale: { value: pointScale } },
      vertexShader: /* glsl */ `
        uniform float uPointScale;
        attribute vec3 aColor;
        attribute float aSize;
        varying vec3 vColor;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          vColor = aColor;
          gl_PointSize = aSize * uPointScale / max(-mv.z, 0.2);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float a = pow(smoothstep(1.0, 0.0, d), 1.8);
          gl_FragColor = vec4(vColor * a, a);
        }
      `,
    });
    this.sparkPoints = new THREE.Points(spGeo, this.sparkMat);
    this.sparkPoints.frustumCulled = false;
    this.sparkPoints.renderOrder = 7;
    this.group.add(this.sparkPoints);

    this.group.visible = false;
  }

  setVisible(v: boolean) {
    this.visible = v;
    this.group.visible = v;
  }

  setPointScale(v: number) {
    this.lightsMat.uniforms.uPointScale.value = v;
    this.sparkMat.uniforms.uPointScale.value = v;
  }

  /** 树形态装饰（装饰球/彩灯/星盘/散景）显隐；星海/爱心时收起装饰球与彩灯 */
  setTreeDecor(v: boolean) {
    this.ornaments.visible = v;
    this.lights.visible = v;
    this.disk.visible = v;
  }

  /** 比耶(✌️)：漫天飘雪 + 暖金极光幕 + 金色流星雨 */
  setVictory(active: boolean) {
    this.victoryGroup.visible = active && this.visible;
  }

  /** 食指(☝️)：烟花礼花 + 指尖流光 */
  setFirework(active: boolean) {
    this.fireworkActive = active;
    if (active) this.fireworkTimer = Math.min(this.fireworkTimer, 0.15);
  }

  /** 指尖金色流光：由体验层传入逻辑 NDC 与强度 */
  emitFingertip(ndcX: number, ndcY: number, strength: number, camera: THREE.Camera) {
    if (!this.fireworkActive || strength < 0.05) return;
    this.trailAcc += 1;
    if (this.trailAcc % 2 !== 0) return;
    // 将 NDC 反投影到树前方约 3.4 米处的世界坐标
    const p = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(camera);
    const dir = p.sub(camera.position).normalize();
    const world = camera.position.clone().addScaledVector(dir, 3.4);
    const r = this.rand;
    for (let k = 0; k < 3; k++) {
      this.spawnSpark(
        world.x + (r() - 0.5) * 0.04,
        world.y + (r() - 0.5) * 0.04,
        world.z + (r() - 0.5) * 0.04,
        (r() - 0.5) * 0.25,
        0.15 + r() * 0.35,
        (r() - 0.5) * 0.25,
        0.32 + r() * 0.35,
        1.0, 0.72, 0.32,
        0.016 + r() * 0.012,
        0.18,
      );
    }
  }

  private spawnSpark(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    life: number, r: number, g: number, b: number,
    size: number, gravity: number,
  ) {
    // 找一个空闲槽（life<=0）
    for (let i = 0; i < this.sparkPool; i++) {
      const sp = this.sparks[i];
      if (sp.life > 0) continue;
      sp.x = x; sp.y = y; sp.z = z;
      sp.vx = vx; sp.vy = vy; sp.vz = vz;
      sp.life = life; sp.maxLife = life;
      sp.r = r; sp.g = g; sp.b = b;
      sp.size = size; sp.gravity = gravity;
      return;
    }
  }

  private launchRocket() {
    const r = this.rand;
    // 绽放点落在树两侧上方的可见天区
    const side = this.burstCount % 2 === 0 ? -1 : 1;
    const x = side * (0.55 + r() * 0.95);
    const z = (r() - 0.5) * 1.2 - 0.1;
    const targetY = 1.75 + r() * 1.05;
    this.rockets.push({ x, y: 0.2, z, vy: targetY * (0.9 + r() * 0.2), burstAt: targetY, heart: this.burstCount % 4 === 3 });
    this.burstCount++;
  }

  private readonly rockets: { x: number; y: number; z: number; vy: number; burstAt: number; heart: boolean }[] = [];

  private burst(x: number, y: number, z: number, heart: boolean) {
    const r = this.rand;
    const palettes = [
      [1.0, 0.82, 0.42],
      [1.0, 0.44, 0.42],
      [1.0, 0.62, 0.28],
      [0.42, 0.92, 0.72],
      [0.72, 0.84, 1.0],
      [1.0, 0.95, 0.82],
    ];
    const [pr, pg, pb] = palettes[Math.floor(r() * palettes.length)];
    const N = heart ? 150 : 110;
    for (let i = 0; i < N; i++) {
      let vx: number, vy: number, vz: number;
      if (heart) {
        // 惊喜爱心烟花：2D 心形轮廓 + 轻微 z 扰动
        const t = (i / N) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        const sc = 0.045 + r() * 0.015;
        vx = hx * sc;
        vy = hy * sc;
        vz = (r() - 0.5) * 0.25;
      } else {
        const az = r() * Math.PI * 2;
        const el = Math.acos(2 * r() - 1);
        const sp = 0.55 + r() * 0.95;
        vx = Math.sin(el) * Math.cos(az) * sp;
        vy = Math.cos(el) * sp;
        vz = Math.sin(el) * Math.sin(az) * sp;
      }
      const tint = heart ? [1.0, 0.42 + r() * 0.2, 0.46 + r() * 0.2] : [pr, pg, pb];
      this.spawnSpark(x, y, z, vx, vy, vz, 1.0 + r() * 0.6, tint[0], tint[1], tint[2], 0.028 + r() * 0.022, 0.45);
    }
  }

  update(dt: number, time: number) {
    if (!this.visible) return;
    this.lightsMat.uniforms.uTime.value = time;
    this.diskMat.uniforms.uTime.value = time;
    this.auroraMat.uniforms.uTime.value = time;

    // 散景缓慢漂浮
    for (let i = 0; i < this.bokeh.length; i++) {
      const sp = this.bokeh[i];
      sp.position.y += Math.sin(time * 0.4 + i * 1.7) * 0.0015;
    }

    // 比耶特效
    if (this.victoryGroup.visible) {
      const p = this.snowPos;
      for (let i = 0; i < p.length / 3; i++) {
        const ph = this.snowSeed[i * 3];
        p[i * 3] += Math.sin(time * 0.6 + ph) * 0.2 * dt + 0.15 * dt;
        p[i * 3 + 1] -= this.snowSeed[i * 3 + 1] * dt;
        if (p[i * 3 + 1] < -0.1) {
          p[i * 3 + 1] = 5.8 + Math.random() * 0.4;
          p[i * 3] = (Math.random() - 0.5) * 9;
        }
      }
      (this.snowPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

      // 流星雨：每条流星沿斜线循环划落，8 颗组成拖尾
      const mp = this.meteorPos;
      const lanes = mp.length / 3 / 8;
      for (let i = 0; i < mp.length / 3; i++) {
        const lane = this.meteorSeed[i * 3];
        const tail = this.meteorSeed[i * 3 + 1];
        const phase = this.meteorSeed[i * 3 + 2];
        const cycle = (time * 0.55 + lane * 1.37 + phase * 0.12) % 1;
        const head = cycle * 1.4 - 0.2; // 0..1.2
        const t = head - tail * 0.13;
        const sx = -4.2 + lane * 8.4;
        mp[i * 3] = sx + t * 2.6;
        mp[i * 3 + 1] = 5.6 - t * 5.2;
        mp[i * 3 + 2] = -2.6 + Math.sin(lane * 9.3) * 0.8;
      }
      (this.meteors.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // 烟花礼花
    if (this.fireworkActive) {
      this.fireworkTimer -= dt;
      if (this.fireworkTimer <= 0) {
        this.launchRocket();
        this.fireworkTimer = 0.28 + this.rand() * 0.32;
      }
    }
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const rk = this.rockets[i];
      rk.y += rk.vy * dt;
      // 升空拖尾
      this.spawnSpark(
        rk.x + (this.rand() - 0.5) * 0.02,
        rk.y - 0.05,
        rk.z + (this.rand() - 0.5) * 0.02,
        (this.rand() - 0.5) * 0.12,
        -0.3,
        (this.rand() - 0.5) * 0.12,
        0.3 + this.rand() * 0.2,
        1.0, 0.78, 0.4,
        0.012 + this.rand() * 0.008,
        0.1,
      );
      if (rk.y >= rk.burstAt) {
        this.burst(rk.x, rk.y, rk.z, rk.heart);
        this.rockets.splice(i, 1);
      }
    }

    // 更新火花池
    const pos = this.sparkPos;
    const col = this.sparkCol;
    const size = this.sparkSize;
    for (let i = 0; i < this.sparkPool; i++) {
      const sp = this.sparks[i];
      if (sp.life <= 0) {
        size[i] = 0;
        pos[i * 3 + 1] = -10;
        continue;
      }
      sp.life -= dt;
      sp.vy -= sp.gravity * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      sp.vx *= 0.985;
      sp.vz *= 0.985;
      const k = clamp(sp.life / sp.maxLife, 0, 1);
      const glow = Math.pow(k, 0.6);
      pos[i * 3] = sp.x;
      pos[i * 3 + 1] = sp.y;
      pos[i * 3 + 2] = sp.z;
      col[i * 3] = sp.r * glow;
      col[i * 3 + 1] = sp.g * glow;
      col[i * 3 + 2] = sp.b * glow;
      size[i] = sp.size * (0.45 + 0.55 * k);
    }
    (this.sparkPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkPoints.geometry.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkPoints.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.ornaments.geometry.dispose();
    this.ornamentMat.dispose();
    this.lights.geometry.dispose();
    this.lightsMat.dispose();
    this.disk.geometry.dispose();
    this.diskMat.dispose();
    this.bokehTex.dispose();
    for (const b of this.bokeh) (b.material as THREE.SpriteMaterial).dispose();
    this.snowPoints.geometry.dispose();
    this.snowMat.map?.dispose();
    this.snowMat.dispose();
    this.aurora.geometry.dispose();
    this.auroraMat.dispose();
    this.meteors.geometry.dispose();
    this.meteorMat.map?.dispose();
    this.meteorMat.dispose();
    this.sparkPoints.geometry.dispose();
    this.sparkMat.dispose();
  }
}
