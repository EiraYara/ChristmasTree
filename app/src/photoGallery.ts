import * as THREE from 'three';
import { clamp } from './utils';

export type PhotoMode = 'hidden' | 'float' | 'gallery';

interface PhotoCard {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  tex: THREE.Texture | null;
  url: string;
  phase: number;
}

const DEFAULT_PHOTOS = [
  './photos/photo-1.jpg',
  './photos/photo-2.jpg',
  './photos/photo-3.jpg',
  './photos/photo-4.jpg',
  './photos/photo-5.jpg',
  './photos/photo-6.jpg',
];

const CN_NUM = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾'];
function cnNumber(n: number): string {
  if (n <= 10) return CN_NUM[n];
  if (n < 20) return `拾${CN_NUM[n - 10]}`;
  if (n < 100) return `${CN_NUM[Math.floor(n / 10)]}拾${n % 10 ? CN_NUM[n % 10] : ''}`;
  return String(n);
}

/** 确定性伪随机，用于羊皮纸纤维纹理，避免每次载入闪烁 */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 生成「电影暖金胶片拍立得」贴图：
 * 暖金羊皮纸底 + 纤维颗粒 + 温暖橙金微光边框 + 照片区 + 手写风中文标签 + DEC 2026 日期印记。
 * 统一胶片色彩 / 颗粒 / 光学暗角 / 高光柔压缩由片元着色器完成，避免 Canvas 端过曝。
 */
function makePolaroidTexture(img: HTMLImageElement | null, caption: string): THREE.CanvasTexture {
  const W = 640;
  const H = 800;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const rnd = lcg(20261225);

  // 暖金羊皮纸底：从暖米白到旧羊皮纸的细微纵向渐变
  const paper = ctx.createLinearGradient(0, 0, W * 0.35, H);
  paper.addColorStop(0, '#f3e8d2');
  paper.addColorStop(0.55, '#e9dabf');
  paper.addColorStop(1, '#dcc8a5');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  // 羊皮纸纤维与斑点：低对比细纹，营造实体相纸质感
  ctx.save();
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const a = 0.015 + rnd() * 0.035;
    ctx.fillStyle = rnd() > 0.5 ? `rgba(120,86,48,${a})` : `rgba(255,248,232,${a})`;
    ctx.fillRect(x, y, 1 + rnd() * 2.2, 1 + rnd() * 1.6);
  }
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const len = 8 + rnd() * 26;
    ctx.strokeStyle = `rgba(130,96,56,${0.012 + rnd() * 0.02})`;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len * (rnd() - 0.5), y + len * (rnd() - 0.5));
    ctx.stroke();
  }
  // 四角柔和做旧暗角
  const vig = ctx.createRadialGradient(W / 2, H / 2, W * 0.32, W / 2, H / 2, H * 0.72);
  vig.addColorStop(0, 'rgba(120,84,46,0)');
  vig.addColorStop(1, 'rgba(96,64,34,0.16)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // 外圈温暖橙金微光边框（双层：柔光 + 细金线）
  ctx.save();
  ctx.shadowColor = 'rgba(255,158,60,0.9)';
  ctx.shadowBlur = 22;
  ctx.strokeStyle = '#e6a04d';
  ctx.lineWidth = 7;
  ctx.strokeRect(10, 10, W - 20, H - 20);
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,210,140,0.72)';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, W - 40, H - 40);
  ctx.strokeStyle = 'rgba(120,84,44,0.28)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(25, 25, W - 50, H - 50);

  const px = 44;
  const py = 44;
  const pw = W - 88;
  const ph = 566;

  // 照片区：cover 裁切，竖版人像顶部对齐以保住头顶与面部，只从底部裁去多余部分
  if (img) {
    const ir = img.width / img.height;
    const br = pw / ph;
    let sx = 0, sy = 0, sw = img.width, sh = img.height;
    if (ir > br) {
      sw = img.height * br;
      sx = (img.width - sw) / 2;
    } else {
      sh = img.width / br;
      // 竖图顶部对齐：不裁头顶，只裁底部（身体/背景）
      sy = 0;
    }
    ctx.drawImage(img, sx, sy, sw, sh, px, py, pw, ph);
  } else {
    const g = ctx.createLinearGradient(px, py, px, py + ph);
    g.addColorStop(0, '#3f2e1e');
    g.addColorStop(1, '#6b4d2f');
    ctx.fillStyle = g;
    ctx.fillRect(px, py, pw, ph);
  }
  // 照片压边细线
  ctx.strokeStyle = 'rgba(86,58,30,0.38)';
  ctx.lineWidth = 2;
  ctx.strokeRect(px, py, pw, ph);

  // 底部手写风中文标签（楷体、轻微倾斜、暖棕墨色）
  ctx.save();
  ctx.translate(W / 2, py + ph + 76);
  ctx.rotate(-0.025);
  ctx.font = 'italic 500 40px "STKaiti", "Kaiti SC", "KaiTi", "楷体", "Songti SC", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(58,36,16,0.96)';
  ctx.fillText(caption, 0, 0);
  ctx.restore();

  // 日期印记「DEC 2026」：衬线大写 + 字距，克制淡雅
  ctx.save();
  ctx.font = '600 20px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(78,50,24,0.88)';
  const dateText = 'DEC  2026';
  ctx.fillText(dateText, W / 2, py + ph + 132);
  ctx.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 统一「电影暖金胶片」质感的片元着色器：暖调、细颗粒、光学暗角、高光柔压缩、微光边框 */
const PHOTO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PHOTO_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uGrain;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    // CanvasTexture 标了 SRGBColorSpace，WebGL2 采样时硬件已自动 sRGB->linear，
    // 这里不能再 pow(2.2)，否则等于解码两次、把人脸中间调压到发黑。
    vec3 c = tex.rgb;

    // 轻度暖调胶片：只做非常克制的提暖，保留肤色与明暗层次
    c = vec3(
      c.r * 1.025 + c.g * 0.006,
      c.g * 1.005,
      c.b * 0.975
    );

    // 高光柔压缩（filmic shoulder）：只压真正接近纯白的高光，避免泛白刺眼，
    // 阈值抬到 0.78 以上，人脸等中间调完全不受影响
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float shoulder = 1.0 / (1.0 + max(lum - 0.78, 0.0) * 1.1);
    c *= mix(1.0, shoulder, smoothstep(0.72, 1.0, lum));
    c = min(c, vec3(1.0));

    // 细腻胶片颗粒：很轻，只在暗部/中间调可见，高光处减弱，随时间极轻微流动
    float g = hash(floor(vUv * vec2(640.0, 800.0)) + floor(uTime * 12.0) * 0.37) - 0.5;
    float grainMask = (1.0 - smoothstep(0.55, 0.95, lum)) * uGrain;
    c += vec3(g) * grainMask;

    // 柔和光学暗角：只压最外圈，不碰画面中心的人物面部
    vec2 q = (vUv - 0.5) * vec2(1.0, 0.86);
    float vig = 1.0 - 0.12 * smoothstep(0.38, 0.78, length(q));
    c *= vig;

    // 外圈温暖橙金微光：贴近卡片边缘时叠一层克制的暖金，交给 Bloom 微微发光
    float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
    float rim = 1.0 - smoothstep(0.0, 0.032, edge);
    c += vec3(0.20, 0.105, 0.028) * rim * 0.7;

    gl_FragColor = vec4(c, tex.a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 3D 拍立得记忆照片：
 *  - float（张掌星海）：照片在星海中悬浮、轻轻起伏；
 *  - gallery（OK 聚焦画廊）：当前照片正面放大居中，左右为相邻缩略，全部始终正面朝向观众（绝不露背面）；
 *  - 支持竖掌左右挥手切图（挥完回正不重复翻页）与鼠标点击/滚轮/左右键切图；
 *  - 支持多选本地照片实时替换默认照片。
 */
export class PhotoGallery {
  readonly group = new THREE.Group();
  private cards: PhotoCard[] = [];
  private mode: PhotoMode = 'hidden';
  private focus = 0;
  private readonly geo = new THREE.PlaneGeometry(0.86, 1.075);
  private readonly objectUrls: string[] = [];
  private captionPrefix = '记忆';

  constructor() {
    this.group.visible = false;
    this.setPhotos(DEFAULT_PHOTOS);
  }

  get count() {
    return this.cards.length;
  }

  get currentIndex() {
    return this.focus;
  }

  setPhotos(urls: string[]) {
    this.clearCards();
    urls.forEach((url, i) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: null },
          uOpacity: { value: 1 },
          uTime: { value: 0 },
          uGrain: { value: 0.02 },
        },
        vertexShader: PHOTO_VERT,
        fragmentShader: PHOTO_FRAG,
        transparent: true,
        side: THREE.FrontSide,
        depthWrite: true,
        fog: false,
        toneMapped: true,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.renderOrder = 8;
      mesh.visible = false;
      this.group.add(mesh);
      const card: PhotoCard = { mesh, mat, tex: null, url, phase: i * 1.37 };
      this.cards.push(card);
      this.loadInto(card, `${this.captionPrefix} · ${cnNumber(i + 1)}`);
    });
    this.focus = 0;
  }

  /** 用户上传多选本地照片，替换当前展示 */
  uploadFiles(files: FileList | File[]) {
    const urls = Array.from(files)
      .filter((f) => f.type.startsWith('image/'))
      .map((f) => {
        const u = URL.createObjectURL(f);
        this.objectUrls.push(u);
        return u;
      });
    if (!urls.length) return 0;
    this.setPhotos(urls);
    return urls.length;
  }

  private loadInto(card: PhotoCard, caption: string) {
    const apply = (img: HTMLImageElement | null) => {
      const tex = makePolaroidTexture(img, caption);
      card.tex?.dispose();
      card.tex = tex;
      card.mat.uniforms.uMap.value = tex;
      card.mat.needsUpdate = true;
    };
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => apply(im);
    im.onerror = () => apply(null);
    im.src = card.url;
  }

  private clearCards() {
    for (const c of this.cards) {
      this.group.remove(c.mesh);
      c.tex?.dispose();
      c.mat.dispose();
    }
    this.cards = [];
  }

  setMode(mode: PhotoMode) {
    this.mode = mode;
    this.group.visible = mode !== 'hidden';
    if (mode === 'gallery') this.focus = clamp(this.focus, 0, Math.max(0, this.cards.length - 1));
  }

  getMode() {
    return this.mode;
  }

  next() {
    if (!this.cards.length) return;
    this.focus = (this.focus + 1) % this.cards.length;
  }

  prev() {
    if (!this.cards.length) return;
    this.focus = (this.focus - 1 + this.cards.length) % this.cards.length;
  }

  /** 鼠标点击拾取：命中某张照片则聚焦它 */
  pick(ndcX: number, ndcY: number, camera: THREE.Camera): boolean {
    if (this.mode === 'hidden') return false;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hits = ray.intersectObjects(this.cards.map((c) => c.mesh).filter((m) => m.visible));
    if (!hits.length) return false;
    const idx = this.cards.findIndex((c) => c.mesh === hits[0].object);
    if (idx >= 0) {
      this.focus = idx;
      return true;
    }
    return false;
  }

  update(_dt: number, time: number, camera: THREE.Camera) {
    if (this.mode === 'hidden' || !this.cards.length) return;
    const n = this.cards.length;

    for (let i = 0; i < n; i++) {
      const c = this.cards[i];
      c.mesh.visible = true;
      // 始终正面朝向观众，绝不露出背面
      c.mesh.quaternion.copy(camera.quaternion);
      c.mat.uniforms.uTime.value = time;

      if (this.mode === 'float') {
        const ang = -0.95 + (i / Math.max(1, n - 1)) * 1.9;
        const rad = 1.78 + 0.3 * Math.sin(c.phase);
        const x = Math.sin(ang) * rad;
        const y = 1.02 + Math.cos(ang * 1.4) * 0.34 + Math.sin(time * 0.7 + c.phase) * 0.06;
        const z = -0.15 + Math.cos(ang) * 0.4;
        c.mesh.position.set(x, y, z);
        c.mesh.scale.setScalar(0.84 + 0.1 * Math.sin(time * 0.9 + c.phase));
        c.mat.uniforms.uOpacity.value = 0.94;
      } else {
        let rel = i - this.focus;
        if (rel > n / 2) rel -= n;
        if (rel < -n / 2) rel += n;
        const abs = Math.abs(rel);
        if (abs > 2) {
          c.mesh.visible = false;
          continue;
        }
        const x = rel * 1.22;
        const y = 1.06 - abs * 0.06 + Math.sin(time * 0.8 + c.phase) * 0.02;
        const z = 0.55 - abs * 0.45;
        c.mesh.position.set(x, y, z);
        const s = abs === 0 ? 1.5 : abs === 1 ? 0.92 : 0.68;
        c.mesh.scale.setScalar(s);
        c.mat.uniforms.uOpacity.value = abs === 0 ? 1 : abs === 1 ? 0.88 : 0.6;
      }
    }
  }

  dispose() {
    this.clearCards();
    this.geo.dispose();
    for (const u of this.objectUrls) URL.revokeObjectURL(u);
  }
}
