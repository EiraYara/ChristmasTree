import * as THREE from 'three';
import { FIXED_SEED, MAX_YEAR, YEAR_HEIGHT_M } from './config';
import { SurfaceSample } from './tree';
import { clamp, mulberry32, smoothstep } from './utils';

/**
 * 第十年实体树 → 原位金色粒子圣诞树。
 * 所有粒子 target 都来自 SpruceTree.sampleSurface()（第 10 年快照表面），
 * 因此最终轮廓继承同一套主干、枝层与树冠。
 */
export class FinaleParticles {
  readonly group = new THREE.Group();
  readonly points: THREE.Points;
  readonly starGroup = new THREE.Group();
  readonly orbGroup = new THREE.Group();

  private readonly mat: THREE.ShaderMaterial;
  private readonly geo: THREE.BufferGeometry;
  private readonly starMat: THREE.MeshBasicMaterial;
  private readonly starGlowMat: THREE.SpriteMaterial;
  private readonly starGlow: THREE.Sprite;
  private readonly starMesh: THREE.Mesh;
  private readonly orbMat: THREE.SpriteMaterial;
  private readonly orbSprite: THREE.Sprite;
  private readonly ribbonGroup = new THREE.Group();
  private readonly ribbonMats: THREE.ShaderMaterial[] = [];
  private readonly ribbonGeos: THREE.BufferGeometry[] = [];
  private readonly count: number;
  private readonly topY: number;

  constructor(sample: SurfaceSample, randomSeed = FIXED_SEED) {
    this.count = sample.count;
    const rand = mulberry32(randomSeed ^ 0x51f15e);
    const H = YEAR_HEIGHT_M[MAX_YEAR];
    this.topY = H;

    const spread = new Float32Array(this.count * 3);
    const drift = new Float32Array(this.count * 3);
    const heart = new Float32Array(this.count * 3);
    const colors = new Float32Array(this.count * 3);
    const sizes = new Float32Array(this.count);
    const seeds = new Float32Array(this.count);
    const heartRand = mulberry32(randomSeed ^ 0x9e3779b9);

    const cPineDeep = new THREE.Color('#c98232');
    const cPineGold = new THREE.Color('#ffc061');
    const cTip = new THREE.Color('#ffd68a');
    const cWhite = new THREE.Color('#fff2d2');
    const col = new THREE.Color();

    for (let i = 0; i < this.count; i++) {
      const x = sample.pos[i * 3];
      const y = sample.pos[i * 3 + 1];
      const z = sample.pos[i * 3 + 2];
      const yt = sample.refYT[i];
      const isNeedle = sample.isNeedle[i] === 1;

      // ---- 颜色：木部深琥珀→金色，针叶金→暖白
      if (!isNeedle) {
        col.copy(cPineDeep).lerp(cPineGold, clamp(yt * 1.05 + rand() * 0.2, 0, 1));
      } else {
        col.copy(cTip).lerp(cWhite, clamp(yt * 0.5 + rand() * 0.55, 0, 1));
        if (rand() < 0.16) col.lerp(cWhite, 0.7);
      }
      const varB = 0.82 + rand() * 0.36;
      colors[i * 3] = clamp(col.r * varB, 0, 1);
      colors[i * 3 + 1] = clamp(col.g * varB, 0, 1);
      colors[i * 3 + 2] = clamp(col.b * varB, 0, 1);

      sizes[i] = isNeedle ? 0.011 + Math.pow(rand(), 2.2) * 0.021 : 0.012 + Math.pow(rand(), 2.0) * 0.016;
      if (rand() < 0.05) sizes[i] *= 1.45;
      seeds[i] = rand();

      // ---- 3D 流光爱心目标（2D 心形截面 + 沿 z 轴对称隆起，正面朝向观众）
      {
        const t = heartRand() * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        const fill = Math.pow(heartRand(), 0.45);
        const hScale = 0.052 * fill;
        const bulge = (1 - fill * fill) * (0.18 + heartRand() * 0.22);
        const zSign = heartRand() < 0.5 ? -1 : 1;
        heart[i * 3] = hx * hScale + (heartRand() - 0.5) * 0.012;
        heart[i * 3 + 1] = 1.02 + hy * hScale + (heartRand() - 0.5) * 0.012;
        heart[i * 3 + 2] = zSign * bulge + (heartRand() - 0.5) * 0.02;
      }

      // ---- 扩散漂移（升华松解时向外散开一点，再重新汇聚）
      const rr = Math.hypot(x, z);
      const ang = Math.atan2(z, x) + (rand() - 0.5) * 1.1;
      const mag = 0.06 + rand() * 0.3;
      drift[i * 3] = Math.cos(ang) * mag + (rr < 0.01 ? (rand() - 0.5) * 0.12 : 0);
      drift[i * 3 + 1] = (rand() * 0.55 - 0.12) * mag * 2.2;
      drift[i * 3 + 2] = Math.sin(ang) * mag;

      // ---- 张掌后的星海：以原树位置为起点向外、向上有限舒展
      const spreadAng = Math.atan2(z, x) + (rand() - 0.5) * 0.9;
      const baseR = rr;
      const reach = (0.34 + Math.pow(rand(), 0.85) * 1.35) * (0.42 + 0.58 * clamp(baseR / 0.55, 0, 1));
      const newR = Math.min(2.45, baseR + reach);
      const lift = (rand() - 0.32) * 0.85 + (1 - yt) * 0.16;
      spread[i * 3] = Math.cos(spreadAng) * newR;
      spread[i * 3 + 1] = clamp(y + lift + 0.04, 0.03, H + 0.85);
      spread[i * 3 + 2] = Math.sin(spreadAng) * newR;
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(sample.pos.slice(), 3));
    this.geo.setAttribute('aSpread', new THREE.BufferAttribute(spread, 3));
    this.geo.setAttribute('aHeart', new THREE.BufferAttribute(heart, 3));
    this.geo.setAttribute('aDrift', new THREE.BufferAttribute(drift, 3));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uSpread: { value: 0 },
        uHeart: { value: 0 },
        uExpand: { value: 0 },
        uReveal: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uPointerStrength: { value: 0 },
        uPointScale: { value: 1000 },
        uAspect: { value: 16 / 9 },
        uOpacity: { value: 1 },
        uDensity: { value: 1 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uSpread;
        uniform float uHeart;
        uniform float uExpand;
        uniform float uReveal;
        uniform vec2 uPointer;
        uniform float uPointerStrength;
        uniform float uPointScale;
        uniform float uAspect;
        uniform float uDensity;
        attribute vec3 aSpread;
        attribute vec3 aHeart;
        attribute vec3 aDrift;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aSeed;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          // 帧率自适应：按确定性种子平滑丢弃部分粒子，无需重建几何
          if (aSeed > uDensity) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vColor = vec3(0.0);
            vAlpha = 0.0;
            return;
          }
          float sp = smoothstep(0.0, 1.0, uSpread);
          float ht = smoothstep(0.0, 1.0, uHeart);
          vec3 target = position;
          vec3 treeOrSea = mix(target, aSpread, sp);
          // 比心：粒子聚合成跳动的 3D 流光爱心
          float beat = 1.0 + 0.055 * pow(max(0.0, sin(uTime * 3.4)), 6.0);
          vec3 heartPos = (aHeart - vec3(0.0, 1.02, 0.0)) * beat + vec3(0.0, 1.02, 0.0);
          vec3 p = mix(treeOrSea, heartPos, ht);

          // 星海状态下的轻微轨道漂移
          float ph = aSeed * 6.2831853;
          p.x += sin(uTime * 0.45 + ph) * 0.045 * sp * (1.0 - ht);
          p.z += cos(uTime * 0.38 + ph * 1.3) * 0.045 * sp * (1.0 - ht);
          p.y += sin(uTime * 0.55 + ph * 0.7) * 0.035 * sp * (1.0 - ht);
          // 爱心流光沿轮廓轻微起伏
          p.z += sin(uTime * 1.6 + ph * 2.0) * 0.018 * ht;

          // 升华松解时向外漂开，再汇聚回原树表面位置
          float stag = 0.62 + 0.38 * sin(aSeed * 29.0);
          p += aDrift * uExpand * stag;

          // 常态微呼吸
          p.x += sin(uTime * 0.7 + ph * 3.1) * 0.004;
          p.y += sin(uTime * 0.9 + ph * 2.7) * 0.005;

          // 粒子逐个显形
          float rv = smoothstep(0.0, 0.42, uReveal * 1.42 - aSeed * 0.42);

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          vec2 ndc = gl_Position.xy / max(gl_Position.w, 0.0001);

          // 手部或鼠标附近的少量粒子产生柔和位移与流光
          vec2 d2 = (ndc - uPointer) * vec2(uAspect, 1.0);
          float dist = length(d2);
          float resp = smoothstep(0.3, 0.0, dist) * uPointerStrength;
          vec2 pushDir = normalize(d2 + vec2(0.0001, 0.0001));
          vec2 nudged = ndc + pushDir * resp * 0.03 * vec2(1.0 / uAspect, 1.0);
          gl_Position.xy = nudged * gl_Position.w;

          float tw = 0.62 + 0.38 * sin(uTime * (1.1 + aSeed * 2.2) + aSeed * 41.0);
          float sizeMul = 1.0 + resp * 1.1 + sp * 0.15 + ht * 0.12;
          gl_PointSize = aSize * sizeMul * uPointScale / max(-mv.z, 0.15);

          vColor = mix(aColor, vec3(1.0, 0.95, 0.82), resp * 0.65);
          // 爱心状态偏暖玫瑰金，并随心跳泛亮
          vec3 heartCol = mix(aColor, vec3(1.0, 0.62, 0.58), 0.32 + 0.3 * sin(uTime * 3.4));
          vColor = mix(vColor, heartCol, ht);
          vColor *= 0.9 + 0.45 * tw;
          vAlpha = rv * (0.72 + 0.28 * tw) * (1.0 + resp * 1.3);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float core = smoothstep(1.0, 0.0, d);
          float a = pow(core, 1.9) * vAlpha * uOpacity * 0.84;
          gl_FragColor = vec4(vColor * a, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.points.visible = false;
    this.group.add(this.points);

    // ---- 树顶八角星（最初种子的光）
    const shape = new THREE.Shape();
    const points = 8;
    for (let i = 0; i < points * 2; i++) {
      const ang = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
      const rad = i % 2 === 0 ? 0.2 : 0.064;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) shape.moveTo(px, py);
      else shape.lineTo(px, py);
    }
    shape.closePath();
    const starGeo = new THREE.ShapeGeometry(shape);
    this.starMat = new THREE.MeshBasicMaterial({
      color: 0xffe3a8,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.starMesh = new THREE.Mesh(starGeo, this.starMat);
    this.starMesh.renderOrder = 6;

    const glowTex = makeRadialTexture('rgba(255,226,160,0.95)', 'rgba(255,170,70,0.28)');
    this.starGlowMat = new THREE.SpriteMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffd184,
      fog: false,
    });
    this.starGlow = new THREE.Sprite(this.starGlowMat);
    this.starGlow.scale.set(0.82, 0.82, 1);
    this.starGlow.renderOrder = 5;

    this.starGroup.add(this.starGlow, this.starMesh);
    this.starGroup.position.set(0, H + 0.16, 0);
    this.starGroup.visible = false;
    this.starGroup.scale.setScalar(0.001);
    this.group.add(this.starGroup);

    // ---- 种子之光（升华时沿树干升起、化为树顶星）
    const orbTex = makeRadialTexture('rgba(255,238,200,1)', 'rgba(255,160,60,0.0)');
    this.orbMat = new THREE.SpriteMaterial({
      map: orbTex,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffcf86,
      fog: false,
    });
    this.orbSprite = new THREE.Sprite(this.orbMat);
    this.orbSprite.scale.set(0.42, 0.42, 1);
    this.orbSprite.renderOrder = 7;
    this.orbGroup.add(this.orbSprite);
    this.orbGroup.visible = false;
    this.group.add(this.orbGroup);

    // ---- 两条克制的金色流光丝带（绕树盘旋）
    const ribbonDefs = [
      { turns: 1.55, phase: 0.2, count: 560, speed: 0.55, color: new THREE.Color('#ffd58a'), lift: 0.09 },
      { turns: 1.2, phase: 2.4, count: 460, speed: -0.42, color: new THREE.Color('#ffb865'), lift: 0.17 },
    ];
    for (const def of ribbonDefs) {
      const rp = new Float32Array(def.count * 3);
      const ro = new Float32Array(def.count);
      for (let i = 0; i < def.count; i++) {
        const u = i / (def.count - 1);
        const y = 0.1 + u * (H - 0.12);
        const yy = clamp(y / H, 0, 1);
        const crownR = 0.52 * (Math.pow(1 - yy, 0.72) * 1.06 + 0.1);
        const radius = crownR * 0.92 + def.lift + 0.035 * Math.sin(u * 21 + def.phase);
        const ang = def.phase + u * Math.PI * 2 * def.turns;
        rp[i * 3] = Math.cos(ang) * radius;
        rp[i * 3 + 1] = y + 0.02 * Math.sin(u * 33 + def.phase);
        rp[i * 3 + 2] = Math.sin(ang) * radius;
        ro[i] = u;
      }
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.BufferAttribute(rp, 3));
      rg.setAttribute('aOff', new THREE.BufferAttribute(ro, 1));
      const rm = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uReveal: { value: 0 },
          uPointScale: { value: 1000 },
          uColor: { value: def.color },
          uSpeed: { value: def.speed },
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uReveal;
          uniform float uPointScale;
          uniform float uSpeed;
          attribute float aOff;
          varying float vGlow;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            float flow = pow(0.5 + 0.5 * sin((aOff * 2.2 - uTime * 0.34 * uSpeed * 2.0) * 6.2831853), 2.2);
            float head = smoothstep(0.0, 0.12, uReveal - aOff * 0.55);
            vGlow = (0.16 + flow * 1.25) * head;
            gl_PointSize = (0.018 + flow * 0.026) * uPointScale / max(-mv.z, 0.2);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uReveal;
          varying float vGlow;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = length(c) * 2.0;
            if (d > 1.0) discard;
            float a = pow(smoothstep(1.0, 0.0, d), 2.0) * vGlow * smoothstep(0.0, 0.25, uReveal);
            gl_FragColor = vec4(uColor * a, a);
          }
        `,
      });
      const rpPoints = new THREE.Points(rg, rm);
      rpPoints.frustumCulled = false;
      rpPoints.renderOrder = 5;
      this.ribbonGroup.add(rpPoints);
      this.ribbonMats.push(rm);
      this.ribbonGeos.push(rg);
    }
    this.ribbonGroup.visible = false;
    this.group.add(this.ribbonGroup);
  }

  get top() {
    return this.topY + 0.16;
  }

  get particleCount() {
    return this.count;
  }

  setReveal(v: number) {
    this.mat.uniforms.uReveal.value = clamp(v, 0, 1);
  }
  setExpand(v: number) {
    this.mat.uniforms.uExpand.value = clamp(v, 0, 1.4);
  }
  setSpread(v: number) {
    this.mat.uniforms.uSpread.value = clamp(v, 0, 1);
  }
  setHeart(v: number) {
    this.mat.uniforms.uHeart.value = clamp(v, 0, 1);
  }
  setOpacity(v: number) {
    this.mat.uniforms.uOpacity.value = clamp(v, 0, 1);
  }
  /** 渲染密度（0..1），帧率自适应时平滑调节，保留固定随机分布的前缀 */
  setDensity(v: number) {
    this.mat.uniforms.uDensity.value = clamp(v, 0.15, 1);
  }
  setOrb(x: number, y: number, z: number, scale: number, opacity: number) {
    this.orbGroup.position.set(x, y, z);
    this.orbSprite.scale.set(scale, scale, 1);
    this.orbMat.opacity = clamp(opacity, 0, 1);
    this.orbGroup.visible = opacity > 0.01;
  }

  showParticles(v: boolean) {
    this.points.visible = v;
  }

  showStar(v: boolean, scale = 1, opacity = 1) {
    this.starGroup.visible = v;
    this.starGroup.scale.setScalar(Math.max(0.001, scale));
    this.starMat.opacity = opacity;
    this.starGlowMat.opacity = opacity * 0.62;
  }

  showRibbons(v: boolean, reveal = 1) {
    this.ribbonGroup.visible = v;
    for (const m of this.ribbonMats) m.uniforms.uReveal.value = reveal;
  }

  setPointScale(v: number, aspect: number) {
    this.mat.uniforms.uPointScale.value = v;
    this.mat.uniforms.uAspect.value = aspect;
    for (const m of this.ribbonMats) m.uniforms.uPointScale.value = v;
  }

  setPointer(ndcX: number, ndcY: number, strength: number, aspect: number) {
    this.mat.uniforms.uPointer.value.set(ndcX, ndcY);
    this.mat.uniforms.uPointerStrength.value = strength;
    this.mat.uniforms.uAspect.value = aspect;
  }

  update(dt: number, time: number, camera: THREE.Camera, ribbonReveal = 1, starTwinkle = 1) {
    this.mat.uniforms.uTime.value = time;
    for (const m of this.ribbonMats) {
      m.uniforms.uTime.value = time;
    }
    this.ribbonGroup.rotation.y += dt * 0.07;
    if (this.starGroup.visible) {
      // 星形始终大致面向相机，并轻轻呼吸
      this.starGroup.quaternion.copy(camera.quaternion);
      const pulse = 1 + Math.sin(time * 1.6) * 0.05;
      this.starMesh.rotation.z = Math.sin(time * 0.35) * 0.12;
      this.starMesh.scale.setScalar(pulse * starTwinkle);
      this.starGlow.scale.setScalar(0.8 + Math.sin(time * 1.2) * 0.07);
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
    (this.starMesh.geometry as THREE.BufferGeometry).dispose();
    this.starMat.dispose();
    this.starGlowMat.map?.dispose();
    this.starGlowMat.dispose();
    this.orbMat.map?.dispose();
    this.orbMat.dispose();
    for (const g of this.ribbonGeos) g.dispose();
    for (const m of this.ribbonMats) m.dispose();
  }
}

function makeRadialTexture(inner: string, mid: string) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.28, mid);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 季节时间线里树龄进度的推进曲线：对应 SEASON_KEYS（春 0.14–0.44 / 夏 0.44–0.70 / 秋 0.70–0.93）
 *  冬末初春芽体缓膨 → 春季抽芽展叶 → 夏季拔节主生长 → 秋初封顶 → 秋末与冬季停长 */
export function growthProgressInYear(u: number) {
  const t = clamp(u, 0, 1);
  if (t < 0.12) return 0.025 * smoothstep(0, 0.12, t);
  if (t < 0.44) return 0.025 + 0.235 * smoothstep(0.12, 0.44, t);
  if (t < 0.7) return 0.26 + 0.67 * smoothstep(0.44, 0.7, t);
  if (t < 0.84) return 0.93 + 0.07 * smoothstep(0.7, 0.84, t);
  return 1;
}
