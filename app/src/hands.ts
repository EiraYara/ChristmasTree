import { FilesetResolver, HandLandmarker, Landmark, NormalizedLandmark } from '@mediapipe/tasks-vision';
import { TIMING } from './config';
import { clamp } from './utils';

/**
 * 手势引擎：
 *  - HandTracker：MediaPipe Hand Landmarker（视频模式、双手）与摄像头生命周期
 *  - analyzeHand：在宽高比校正坐标下计算手指伸展、捏合比例、镜像后的逻辑屏幕坐标
 *  - GestureEngine：阶段隔离、跨阶段“无手 500ms”重新布防、手势锁存、数字手势稳定确认、投掷判定
 * 所有屏幕反馈统一使用“自拍镜像”逻辑 NDC：x = 1 - 2 * rawX，y = 1 - 2 * rawY。
 */

export interface Pt {
  x: number;
  y: number;
}

export interface HandSample {
  side: string;
  score: number;
  fingers: number;
  flags: boolean[];
  straight: number[]; // 四指伸直度
  pinchRatio: number;
  pinchCandidate: boolean; // 拇指与食指指尖真正靠近（区别于握拳/张掌）
  palm: number;
  center: Pt; // 逻辑 NDC
  pinchPoint: Pt; // 逻辑 NDC
  tips: Pt[]; // 五个指尖的逻辑 NDC
}

export interface FrameData {
  hands: HandSample[];
  videoAspect: number;
}

export type StageName = 'pickup' | 'holding' | 'growth' | 'finale' | 'idle';

export interface ReleaseInfo {
  point: Pt;
  vy: number; // 归一化屏幕高度/秒，向下为负
  valid: boolean;
}

/** 终章 5 种手势动作（握拳/张掌/OK/比耶/食指；比心识别不稳定已移除，心形烟花保留在食指烟花里） */
export type FinaleAction = 'gather' | 'spread' | 'gallery' | 'victory' | 'firework';

export interface GestureOutput {
  hands: HandSample[];
  present: boolean;
  pointer: Pt | null;
  pinchRatio: number | null;
  pinchCandidate: boolean;
  pinchStable: boolean;
  pinchProgress: number;
  release: ReleaseInfo | null;
  armed: boolean;
  waitingNoHand: boolean;
  fingersTotal: number;
  candidateYear: number | null;
  candidateProgress: number;
  yearEvent: number | null;
  candidateAction: FinaleAction | null;
  actionProgress: number;
  actionEvent: FinaleAction | null;
  /** 竖掌左右挥手切图：一次挥动回正后不重复翻页 */
  swipe: 'left' | 'right' | null;
  // 用于状态机检测“刚才是否同一姿势保持”
  poseSignature: string;
}

function dist(ax: number, ay: number, bx: number, by: number) {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * 单手分析（v0.4）：手指数改成“多条件指型识别”，只把真正伸直竖起的指头算进去。
 *  - 几何判定优先使用 MediaPipe 的 worldLandmarks（米制 3D，旋转不变、无透视畸变），
 *    没有世界坐标时回退到宽高比校正的 2D 关键点；
 *  - 四指：3 段伸直度 + 指尖沿手指方向越过 PIP/MCP（从腕部量） + 手指方向与腕→指根同向，
 *    三项同时满足才算“竖起”；半握、自然弯曲、蜷回掌心的手指都不算；
 *  - 拇指：3 段伸直度 + IP 关节伸直 + 手掌坐标系投影 + 指尖越过拇指根；
 *  - 捏合只用“拇指尖到食指尖距离 / 手掌尺度”并配合两个保护条件（非四指全伸张掌、非蜷进拳心的握拳）；
 *  - 屏幕坐标/指针始终使用归一化关键点做“自拍镜像”映射。
 * 阈值依据：MediaPipe 官方真实手势样张（双手张掌 / 比耶 / 食指上指 / 握拳 / 竖拇指）
 * 的 worldLandmarks 实测分布，伸直与蜷曲两档之间留出余量。
 */
export function analyzeHand(
  lm: NormalizedLandmark[],
  wp: Landmark[] | null | undefined,
  aspect: number,
  side: string,
  score: number,
): HandSample {
  type V3 = [number, number, number];
  const hasWorld =
    !!wp &&
    wp.length >= 21 &&
    Math.hypot(wp[9].x - wp[0].x, wp[9].y - wp[0].y, (wp[9].z || 0) - (wp[0].z || 0)) > 0.02;
  const P = (i: number): V3 =>
    hasWorld ? [wp![i].x, wp![i].y, wp![i].z || 0] : [lm[i].x * aspect, lm[i].y, 0];
  const D = (a: number, b: number) => {
    const A = P(a);
    const B = P(b);
    return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
  };
  const sub = (a: number, b: number): V3 => {
    const A = P(a);
    const B = P(b);
    return [A[0] - B[0], A[1] - B[1], A[2] - B[2]];
  };
  const dot = (u: V3, w: V3) => u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  const len = (u: V3) => Math.hypot(u[0], u[1], u[2]);
  const unit = (u: V3): V3 => {
    const l = len(u) || 1;
    return [u[0] / l, u[1] / l, u[2] / l];
  };
  const angleDeg = (u: V3, w: V3) => {
    const c = dot(u, w) / ((len(u) * len(w)) || 1);
    return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
  };

  const hand = Math.max(1e-4, D(0, 9)); // 手掌尺度：腕 → 中指根

  // 2D 投影（宽高比校正的归一化坐标）：与 3D 判据同时成立，
  // 防止 MediaPipe 的深度 z 在遮挡/蜷曲时估偏、把蜷回掌心的手指“拉直”造成多算
  const P2 = (i: number): [number, number] => [lm[i].x * aspect, lm[i].y];
  const D2 = (a: number, b: number) => {
    const A = P2(a);
    const B = P2(b);
    return Math.hypot(A[0] - B[0], A[1] - B[1]);
  };

  // ---- 四指：3D 三条 + 2D 三条同时成立才算真正伸直
  // 实测（官方真实手势样张）伸直：s3 0.885~0.993（2D 0.976~1.000）、尖/节 1.18~1.79（2D 1.22~1.43）、
  //   尖/根 1.36~2.30（2D 1.58~2.27）、方向 0.42~0.98；
  // 蜷曲：s3 0.225~0.461（2D 0.336~0.760）、尖/节 0.61~0.84（2D 0.56~0.76）、尖/根 0.71~1.07（2D 0.62~0.84）、方向 -0.82~0.10
  const fingerIdx: [number, number, number, number][] = [
    [5, 6, 7, 8], // 食指 MCP PIP DIP TIP
    [9, 10, 11, 12], // 中指
    [13, 14, 15, 16], // 无名指
    [17, 18, 19, 20], // 小指
  ];
  const straight: number[] = [];
  const flags4: boolean[] = [];
  for (const [mcp, pip, dip, tip] of fingerIdx) {
    // ① 3 段伸直度：|MCP→TIP| / 折线长；弯曲的手指（包括只弯中间关节的半握）会明显变小
    const s3 = D(mcp, tip) / Math.max(D(mcp, pip) + D(pip, dip) + D(dip, tip), 1e-6);
    // ② 从腕部看，指尖是否真的越过 PIP 与 MCP（指尖折回掌心时反而更靠近手腕）
    const tipOverPip = D(0, tip) / Math.max(D(0, pip), 1e-6);
    const tipOverMcp = D(0, tip) / Math.max(D(0, mcp), 1e-6);
    // ③ 手指方向与“腕→该指根”方向的夹角余弦（蜷曲时指尖往回折，余弦接近 0 或为负）
    const outCos = dot(unit(sub(mcp, 0)), unit(sub(tip, mcp)));
    // ④ 2D 投影同三项（横向/纵向都在画面内伸展，不靠 z 也成立）
    const s3d2 = D2(mcp, tip) / Math.max(D2(mcp, pip) + D2(pip, dip) + D2(dip, tip), 1e-6);
    const tipOverPip2 = D2(0, tip) / Math.max(D2(0, pip), 1e-6);
    const tipOverMcp2 = D2(0, tip) / Math.max(D2(0, mcp), 1e-6);
    straight.push(Math.round(s3 * 1000) / 1000);
    flags4.push(
      s3 > 0.84 &&
        tipOverPip > 1.14 &&
        tipOverMcp > 1.28 &&
        outCos > 0.3 &&
        s3d2 > 0.82 &&
        tipOverPip2 > 1.02 &&
        tipOverMcp2 > 1.15,
    );
  }

  // ---- 拇指：3 段伸直度 + IP 关节伸直（拇指 IP 原始夹角 > 135°）+ 手掌坐标系投影 + 指尖越过拇指根
  const e1 = unit(sub(9, 0)); // 腕 → 中指根
  const e2 = unit(sub(5, 17)); // 食指根 − 小指根
  const rel4 = sub(4, 0);
  const t1 = dot(rel4, e1) / hand;
  const t2 = dot(rel4, e2) / hand;
  const thStraight = D(1, 4) / Math.max(D(1, 2) + D(2, 3) + D(3, 4), 1e-6);
  const thIpAngle = angleDeg(sub(2, 3), sub(4, 3));
  const thTipOverMcp = D(0, 4) / Math.max(D(0, 2), 1e-6);
  const thStraight2 = D2(1, 4) / Math.max(D2(1, 2) + D2(2, 3) + D2(3, 4), 1e-6);
  const thTipOverMcp2 = D2(0, 4) / Math.max(D2(0, 2), 1e-6);
  const thumbExt =
    thStraight > 0.86 &&
    thIpAngle > 135 &&
    (t1 > 1.08 || Math.abs(t2) > 0.72) &&
    thTipOverMcp > 1.45 &&
    thStraight2 > 0.8 &&
    thTipOverMcp2 > 1.35;

  const flags = [thumbExt, ...flags4];
  const fingers = flags.reduce((n, f) => n + (f ? 1 : 0), 0);

  // 归一化关键点：自拍镜像逻辑 NDC（屏幕反馈与指针）
  const lx = (i: number) => 1 - 2 * lm[i].x;
  const ly = (i: number) => 1 - 2 * lm[i].y;
  const pinchPoint: Pt = { x: (lx(4) + lx(8)) / 2, y: (ly(4) + ly(8)) / 2 };
  const center: Pt = { x: (lx(0) + lx(9) + lx(5) + lx(13)) / 4, y: (ly(0) + ly(9) + ly(5) + ly(13)) / 4 };

  // 捏合：拇食指指尖距离 / 手掌尺度；两个保护条件避免张掌与握拳误判（不限制其余手指姿态）
  const pinchRatio = D(4, 8) / hand;
  const openPalmLike = flags4.every(Boolean);
  const indexPipAngle = angleDeg(sub(5, 6), sub(8, 6)); // 食指 PIP 折角（0°=折回，180°=伸直）
  const indexTipFromWrist = D(0, 8) / hand;
  const indexStraight = straight[0];
  const fistTucky = indexPipAngle < 50 && indexTipFromWrist < 1.05 && indexStraight < 0.45;
  const pinchCandidate = !openPalmLike && !fistTucky;

  const tips: Pt[] = [4, 8, 12, 16, 20].map((i) => ({ x: lx(i), y: ly(i) }));

  return {
    side,
    score,
    fingers,
    flags,
    straight,
    pinchRatio,
    pinchCandidate,
    palm: hand,
    center,
    pinchPoint,
    tips,
  };
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement;
  private lastVideoTime = -1;
  private modelPromise: Promise<void> | null = null;
  cameraOn = false;

  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  get videoEl() {
    return this.video;
  }

  get modelReady() {
    return this.landmarker !== null;
  }

  get videoAspect() {
    const w = this.video.videoWidth || 1280;
    const h = this.video.videoHeight || 720;
    return w / Math.max(1, h);
  }

  async initModel(): Promise<void> {
    if (this.landmarker) return;
    if (this.modelPromise) return this.modelPromise;
    this.modelPromise = (async () => {
      const base = import.meta.env.BASE_URL || './';
      const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe/wasm`);
      const make = (delegate: 'GPU' | 'CPU') =>
        HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: `${base}models/hand_landmarker.task`,
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      try {
        this.landmarker = await make('GPU');
      } catch (err) {
        console.warn('[向光而生] GPU 手部推理初始化失败，回退 CPU：', err);
        this.landmarker = await make('CPU');
      }
    })();
    try {
      await this.modelPromise;
    } finally {
      this.modelPromise = null;
    }
  }

  async startCamera(): Promise<void> {
    if (this.cameraOn) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头访问（需要 https 或 localhost）');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
        facingMode: 'user',
      },
      audio: false,
    });
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play().catch(() => undefined);
    this.cameraOn = true;
    this.lastVideoTime = -1;
    ensureVideoPlaying(this.video);
  }

  stopCamera() {
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    this.video.srcObject = null;
    this.cameraOn = false;
    this.lastVideoTime = -1;
  }

  /** 仅在视频有新帧时推理；返回 null 表示这帧没有新结果 */
  detect(): FrameData | null {
    const video = this.video;
    if (!this.landmarker || !this.cameraOn || video.readyState < 2) return null;
    if (video.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = video.currentTime;
    let res;
    try {
      res = this.landmarker.detectForVideo(video, performance.now());
    } catch (err) {
      console.warn('[向光而生] 手部推理异常：', err);
      return { hands: [], videoAspect: this.videoAspect };
    }
    const aspect = this.videoAspect;
    const hands: HandSample[] = [];
    const list = res.landmarks || [];
    for (let i = 0; i < list.length; i++) {
      const lm = list[i];
      if (!lm || lm.length < 21) continue;
      const cat = res.handedness?.[i]?.[0];
      const side = cat?.categoryName ?? 'Unknown';
      const score = cat?.score ?? 0;
      const wp = res.worldLandmarks?.[i] ?? null;
      hands.push(analyzeHand(lm, wp, aspect, side, score));
    }
    return { hands, videoAspect: aspect };
  }
}

function ensureVideoPlaying(video: HTMLVideoElement) {
  // 某些浏览器在后台恢复后 video 会暂停，这里轻量保活
  if (video.paused && video.srcObject) {
    video.play().catch(() => undefined);
  }
}

/** 单帧姿态签名：手数 + 各手手指数（排序后） */
function signatureOf(hands: HandSample[]): string {
  if (hands.length === 0) return 'none';
  const counts = hands.map((h) => h.fingers).sort((a, b) => a - b);
  return `${hands.length}:${counts.join('+')}`;
}

function validYearFor(hands: HandSample[]): number | null {
  if (hands.length === 1) {
    const f = hands[0].fingers;
    return f >= 1 && f <= 5 ? f : null;
  }
  if (hands.length === 2) {
    const sum = hands[0].fingers + hands[1].fingers;
    return sum >= 6 && sum <= 10 ? sum : null;
  }
  return null;
}

/**
 * 终章 5 种手势分类（flags 顺序：拇指、食指、中指、无名指、小指）：
 *  握拳 gather：所有手 0 指；
 *  张掌 spread：任一手 ≥4 指且非捏合；
 *  OK gallery：拇指食指捏合（pinchCandidate）且中/无名/小指三指伸直；
 *  比耶 victory：食指+中指伸直，无名+小指收起（拇指任意）；
 *  食指 firework：仅食指伸直，其余四指收起；
 *  （比心 heart 因真实摄像头识别不稳定已移除；心形烟花仍保留在食指烟花特效中。）
 * 优先级：OK > 握拳 > 张掌 > 比耶 > 食指，避免姿态重叠误判。
 * 关键：握拳的 pinchCandidate 已被保护条件排除，故用 pinchCandidate 区分“OK 捏合”与“握拳”。
 */
function detectFinaleAction(hands: HandSample[]): FinaleAction | null {
  if (!hands.length) return null;
  const f = (h: HandSample) => h.flags;
  // 👌 OK：拇指食指捏合（指尖贴近）+ 中/无名/小指伸直
  for (const h of hands) {
    if (h.pinchCandidate && h.pinchRatio < 0.45 && f(h)[2] && f(h)[3] && f(h)[4]) return 'gallery';
  }
  // ✊ 握拳（非捏合）
  if (hands.every((h) => h.fingers === 0)) return 'gather';
  // 🖐 张开手掌
  if (hands.some((h) => h.fingers >= 4 && h.pinchRatio > 0.5)) return 'spread';
  // ✌️ 比耶：食指+中指伸直，无名+小指收起
  for (const h of hands) {
    const fl = f(h);
    if (fl[1] && fl[2] && !fl[3] && !fl[4] && h.pinchRatio > 0.5) return 'victory';
  }
  // ☝️ 食指：仅食指伸直
  for (const h of hands) {
    const fl = f(h);
    if (fl[1] && !fl[2] && !fl[3] && !fl[4] && !fl[0] && h.pinchRatio > 0.5) return 'firework';
  }
  return null;
}

export class GestureEngine {
  stage: StageName = 'idle';
  armed = true;
  /** 捏合/松开阈值（可由手势校准覆盖），默认取 TIMING */
  pinchDown = TIMING.pinchDown;
  pinchUp = TIMING.pinchUp;
  private absentMs = 0;
  private present = false;
  private pointerHistory: { t: number; x: number; y: number }[] = [];
  private pinchLowMs = 0;
  private pinchHighMs = 0;
  pinching = false;
  private lastPinchPoint: Pt = { x: 0, y: 0.5 };
  private lastPointer: Pt | null = null;

  private poseLock: string | null = null;
  private lockDiffMs = 0;
  private candidateYear: number | null = null;
  private candMs = 0;
  private candGapMs = 0;
  private candidateAction: FinaleAction | null = null;
  private actMs = 0;
  private actGapMs = 0;
  // 竖掌挥手切图（画廊）
  private swipeState: 'idle' | 'armed' | 'done' = 'idle';
  private swipeOriginX = 0;

  private pendingRelease: ReleaseInfo | null = null;

  /** 设定校准后的捏合阈值（两个阈值之间保持既有状态，形成迟滞） */
  setPinchThresholds(down: number, up: number) {
    this.pinchDown = Math.max(0.26, Math.min(0.62, down));
    this.pinchUp = Math.max(this.pinchDown + 0.1, Math.min(0.9, up));
  }

  enterStage(stage: StageName, nowMs: number) {
    this.stage = stage;
    this.poseLock = null;
    this.lockDiffMs = 0;
    this.candidateYear = null;
    this.candMs = 0;
    this.candGapMs = 0;
    this.candidateAction = null;
    this.actMs = 0;
    this.actGapMs = 0;
    this.pendingRelease = null;
    if (stage === 'growth' || stage === 'finale') {
      this.armed = false;
      this.absentMs = 0;
    } else {
      this.armed = true;
      this.absentMs = 0;
    }
    if (stage === 'pickup') {
      this.pinchLowMs = 0;
      this.pinchHighMs = 0;
      this.pinching = false;
      this.pointerHistory = [];
    }
    if (stage !== 'holding') {
      // 非持有阶段不需要旧的轨迹，避免误判投掷
      this.pointerHistory = [];
    }
    void nowMs;
  }

  /** 页面重新可见：清空轨迹、计时、锁存；成长与最终阶段需要重新布防 */
  onVisibilityResume() {
    this.pointerHistory = [];
    this.pinchLowMs = 0;
    this.pinchHighMs = 0;
    this.poseLock = null;
    this.lockDiffMs = 0;
    this.candidateYear = null;
    this.candMs = 0;
    this.candGapMs = 0;
    this.candidateAction = null;
    this.actMs = 0;
    this.actGapMs = 0;
    this.pendingRelease = null;
    this.pinching = false;
    if (this.stage === 'growth' || this.stage === 'finale') {
      this.armed = false;
      this.absentMs = 0;
    }
  }

  update(dtMs: number, frame: FrameData | null, nowMs: number): GestureOutput {
    const hands = frame?.hands ?? [];
    const present = hands.length > 0;
    this.present = present;

    // ---- 指针与轨迹（优先选正在捏合的手）
    let pinchHand: HandSample | null = null;
    if (present) {
      let bestKey = Infinity;
      for (const h of hands) {
        const key = (h.pinchCandidate ? 0 : 4) + h.pinchRatio;
        if (key < bestKey) {
          bestKey = key;
          pinchHand = h;
        }
      }
    }
    const pinchNow = pinchHand !== null && (pinchHand.pinchCandidate || pinchHand.pinchRatio < this.pinchUp);
    const rawPointer: Pt | null = present
      ? pinchNow && pinchHand
        ? pinchHand.pinchPoint
        : {
            x: hands.reduce((s, h) => s + h.center.x, 0) / hands.length,
            y: hands.reduce((s, h) => s + h.center.y, 0) / hands.length,
          }
      : null;
    this.lastPointer = rawPointer;
    // 持有阶段一旦开始张指（松手确认期间），就停止记入轨迹，保留挥动过程用于速度判断
    const openingPinch = pinchHand !== null && (!pinchHand.pinchCandidate || pinchHand.pinchRatio > this.pinchUp);
    const recordPointer = present && (this.stage !== 'holding' || !this.pinching || !openingPinch);
    if (recordPointer) {
      const pt: Pt = pinchHand && this.pinching ? pinchHand.pinchPoint : rawPointer ?? pinchHand!.center;
      this.pointerHistory.push({ t: nowMs, x: pt.x, y: pt.y });
    }
    while (this.pointerHistory.length && nowMs - this.pointerHistory[0].t > 1000) {
      this.pointerHistory.shift();
    }

    // ---- 捏合状态机（拾取/持有）
    const pinchRatio = pinchHand ? pinchHand.pinchRatio : null;
    const lowHold = pinchHand ? pinchHand.pinchCandidate && pinchHand.pinchRatio < this.pinchDown : false;
    const highHold = pinchHand ? !pinchHand.pinchCandidate || pinchHand.pinchRatio > this.pinchUp : false;
    if (lowHold) {
      this.pinchLowMs += dtMs;
      this.pinchHighMs = 0;
    } else if (highHold) {
      this.pinchHighMs += dtMs;
      this.pinchLowMs = 0;
    } else if (!present) {
      // 丢手：暂存，不立刻清除捏合
      this.pinchHighMs = Math.min(this.pinchHighMs, TIMING.pinchExitGrace);
    }
    if (pinchHand && (pinchHand.pinchCandidate || pinchHand.pinchRatio < this.pinchUp)) {
      this.lastPinchPoint = pinchHand.pinchPoint;
    }
    if (!this.pinching && lowHold && this.pinchLowMs >= TIMING.pinchEnter) {
      this.pinching = true;
    }
    if (this.pinching && highHold && this.pinchHighMs >= TIMING.releaseConfirmMs) {
      // 松手：用最近约 0.36 s 的轨迹判断是否“向下挥动后松开”
      const release = this.computeRelease();
      this.pinching = false;
      this.pinchLowMs = 0;
      this.pinchHighMs = 0;
      if (this.stage === 'holding') this.pendingRelease = release;
    }
    if (this.pinching && !present && this.absentMs > TIMING.trackingGraceMs) {
      // 快速向下挥动时手可能短暂出画/丢检：若丢失前确实在向下挥动，按完成投掷处理
      if (this.stage === 'holding') {
        const rel = this.computeRelease();
        if (rel.valid) this.pendingRelease = rel;
      }
      // 手长时间丢失：退出捏合追踪，保持持有，等待手回来再次捏住
      this.pinching = false;
      this.pinchLowMs = 0;
      this.pinchHighMs = 0;
    }

    // ---- 跨阶段布防：必须连续约 500ms 未检测到手
    if (!present) this.absentMs += dtMs;
    else this.absentMs = 0;
    if (!this.armed && this.absentMs >= TIMING.stageNoHandMs) {
      this.armed = true;
    }

    const sig = signatureOf(hands);

    let yearEvent: number | null = null;
    let actionEvent: FinaleAction | null = null;
    let candidateYear: number | null = null;
    let candProgress = 0;
    let candidateAction: FinaleAction | null = null;
    let actProgress = 0;

    if (this.stage === 'growth') {
      if (this.armed) {
        // 锁存：同一姿势保持只触发一次；姿势改变或收手持续一段时间后解锁
        if (this.poseLock !== null) {
          if (sig === this.poseLock) {
            this.lockDiffMs = 0;
          } else {
            this.lockDiffMs += dtMs;
            if (this.lockDiffMs >= TIMING.lockBreakMs) {
              this.poseLock = null;
              this.lockDiffMs = 0;
            }
          }
        }
        const valid = validYearFor(hands);
        if (this.poseLock === null) {
          if (valid !== null) {
            if (this.candidateYear === valid) {
              this.candMs += dtMs;
            } else {
              this.candidateYear = valid;
              this.candMs = dtMs;
            }
            this.candGapMs = 0;
            if (this.candMs >= TIMING.yearStableMs) {
              yearEvent = valid;
              this.poseLock = sig;
              this.lockDiffMs = 0;
              this.candidateYear = null;
              this.candMs = 0;
              this.candGapMs = 0;
            }
          } else if (this.candidateYear !== null) {
            this.candGapMs += dtMs;
            if (this.candGapMs > TIMING.yearCandidateGraceMs) {
              this.candidateYear = null;
              this.candMs = 0;
              this.candGapMs = 0;
            }
          }
          if (this.candidateYear !== null) {
            candidateYear = this.candidateYear;
            candProgress = clamp(this.candMs / TIMING.yearStableMs, 0, 1);
          }
        } else {
          this.candidateYear = null;
          this.candMs = 0;
          this.candGapMs = 0;
        }
      } else {
        this.candidateYear = null;
        this.candMs = 0;
        this.candGapMs = 0;
        this.poseLock = null;
      }
    } else if (this.stage === 'finale') {
      if (this.armed) {
        if (this.poseLock !== null) {
          if (sig === this.poseLock) {
            this.lockDiffMs = 0;
          } else {
            this.lockDiffMs += dtMs;
            if (this.lockDiffMs >= TIMING.lockBreakMs) {
              this.poseLock = null;
              this.lockDiffMs = 0;
            }
          }
        }
        const act = detectFinaleAction(hands);
        if (this.poseLock === null) {
          if (act !== null) {
            if (this.candidateAction === act) this.actMs += dtMs;
            else {
              this.candidateAction = act;
              this.actMs = dtMs;
            }
            this.actGapMs = 0;
            if (this.actMs >= TIMING.finalePoseStableMs) {
              actionEvent = act;
              this.poseLock = sig;
              this.lockDiffMs = 0;
              this.candidateAction = null;
              this.actMs = 0;
              this.actGapMs = 0;
            }
          } else if (this.candidateAction !== null) {
            this.actGapMs += dtMs;
            if (this.actGapMs > TIMING.yearCandidateGraceMs) {
              this.candidateAction = null;
              this.actMs = 0;
              this.actGapMs = 0;
            }
          }
          if (this.candidateAction !== null) {
            candidateAction = this.candidateAction;
            actProgress = clamp(this.actMs / TIMING.finalePoseStableMs, 0, 1);
          }
        } else {
          this.candidateAction = null;
          this.actMs = 0;
          this.actGapMs = 0;
        }
      } else {
        this.candidateAction = null;
        this.actMs = 0;
        this.actGapMs = 0;
        this.poseLock = null;
      }
    }

    // ---- 竖掌左右挥手切图（OK 画廊）：一次明显水平挥动后需回正才允许下一次
    let swipe: 'left' | 'right' | null = null;
    if (this.stage === 'finale' && this.armed) {
      const openPalm = hands.length > 0 && hands.some((h) => h.fingers >= 4 && h.pinchRatio > 0.5);
      const palmX = hands.length ? hands.reduce((s, h) => s + h.center.x, 0) / hands.length : 0;
      if (!openPalm) {
        this.swipeState = 'idle';
      } else if (this.swipeState === 'idle') {
        this.swipeState = 'armed';
        this.swipeOriginX = palmX;
      } else if (this.swipeState === 'armed') {
        const dx = palmX - this.swipeOriginX;
        if (dx > 0.22) {
          swipe = 'right';
          this.swipeState = 'done';
        } else if (dx < -0.22) {
          swipe = 'left';
          this.swipeState = 'done';
        }
      } else if (this.swipeState === 'done') {
        // 回正到起点附近才重新布防，避免一次挥手连续翻页
        if (Math.abs(palmX - this.swipeOriginX) < 0.09) this.swipeState = 'armed';
      }
    } else {
      this.swipeState = 'idle';
    }

    const releaseOut = this.pendingRelease;
    this.pendingRelease = null;

    return {
      hands,
      present,
      pointer: rawPointer,
      pinchRatio,
      pinchCandidate: pinchHand ? pinchHand.pinchCandidate : false,
      pinchStable: this.pinching,
      pinchProgress: this.pinching ? 1 : clamp(this.pinchLowMs / TIMING.pinchEnter, 0, 1),
      release: releaseOut,
      armed: this.armed,
      waitingNoHand: !this.armed,
      fingersTotal: hands.reduce((s, h) => s + h.fingers, 0),
      candidateYear,
      candidateProgress: candProgress,
      yearEvent,
      candidateAction,
      actionProgress: actProgress,
      actionEvent,
      swipe,
      poseSignature: sig,
    };
  }

  private computeRelease(): ReleaseInfo {
    const point = this.lastPinchPoint;
    const hist = this.pointerHistory;
    if (hist.length < 3) return { point, vy: 0, valid: false };
    const last = hist[hist.length - 1];
    const windowMs = TIMING.throwWindowMs;
    let ref = hist[0];
    for (let i = hist.length - 1; i >= 0; i--) {
      if (last.t - hist[i].t >= windowMs * 0.85) {
        ref = hist[i];
        break;
      }
    }
    const dtSec = (last.t - ref.t) / 1000;
    if (dtSec < 0.07) return { point, vy: 0, valid: false };
    const vy = (last.y - ref.y) / dtSec;
    const drop = last.y - ref.y;
    // 向下位移达到阈值，并且速度够快或位移足够明显，即视为向下挥动后松开
    const valid = drop <= -TIMING.throwDrop && (vy <= -TIMING.throwDownSpeed || drop <= -0.16);
    return { point, vy, valid };
  }

  /** 给调试/UI 用：当前指针历史中的速度估计 */
  get pointer() {
    return this.lastPointer;
  }
}

