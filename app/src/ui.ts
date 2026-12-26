import { HandSample, Pt } from './hands';
import { clamp } from './utils';

function $<T extends Element>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少界面元素 #${id}`);
  return el as unknown as T;
}

interface Streak {
  from: Pt;
  to: Pt;
  t: number;
  dur: number;
  color: string;
  lift: number;
}

export class UI {
  readonly titleCard = $<HTMLElement>('titleCard');
  readonly hudTop = $<HTMLElement>('hudTop');
  readonly sidePanel = $<HTMLElement>('sidePanel');
  readonly promptBar = $<HTMLElement>('promptBar');
  readonly promptText = $<HTMLElement>('promptText');
  readonly promptSub = $<HTMLElement>('promptSub');
  readonly phaseTag = $<HTMLElement>('phaseTag');
  readonly ageTag = $<HTMLElement>('ageTag');
  readonly gestureHud = $<HTMLElement>('gestureHud');
  readonly gestureNum = $<HTMLElement>('gestureNum');
  readonly gestureTitle = $<HTMLElement>('gestureTitle');
  readonly gestureSub = $<HTMLElement>('gestureSub');
  readonly ringProgress = $<SVGCircleElement>('ringProgress');
  readonly finaleBar = $<HTMLElement>('finaleBar');
  readonly finaleCopy = $<HTMLElement>('finaleCopy');
  readonly previewBox = $<HTMLElement>('previewBox');
  readonly canvas = $<HTMLCanvasElement>('overlay');
  readonly toastEl = $<HTMLElement>('toast');
  readonly loadingMask = $<HTMLElement>('loadingMask');
  readonly loadingText = $<HTMLElement>('loadingText');
  readonly fpsTag = $<HTMLElement>('fpsTag');
  readonly calibHint = $<HTMLElement>('calibHint');
  readonly camDot = $<HTMLElement>('camDot');
  readonly camLabel = $<HTMLElement>('camLabel');
  readonly btnPreview = $<HTMLButtonElement>('btnPreview');
  readonly btnSound = $<HTMLButtonElement>('btnSound');
  readonly previewDebug = $<HTMLElement>('previewDebug');
  readonly calibPanel = $<HTMLElement>('calibPanel');
  readonly calibTitle = $<HTMLElement>('calibTitle');
  readonly calibDesc = $<HTMLElement>('calibDesc');
  readonly calibBar = $<HTMLElement>('calibBar');
  readonly calibSub = $<HTMLElement>('calibSub');
  readonly immersiveDock = $<HTMLElement>('immersiveDock');
  readonly btnImmersiveSound = $<HTMLButtonElement>('btnImmersiveSound');
  readonly btnImmersiveMenu = $<HTMLButtonElement>('btnImmersiveMenu');
  readonly galleryEdges = $<HTMLElement>('galleryEdges');
  readonly edgePrev = $<HTMLButtonElement>('edgePrev');
  readonly edgeNext = $<HTMLButtonElement>('edgeNext');

  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 1;
  private h = 1;
  private streaks: Streak[] = [];
  private toastTimer: number | null = null;
  private lastPrompt = '';

  constructor() {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 2D 叠加层');
    this.ctx = ctx;
    this.resize();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  ndcToPx(p: Pt): Pt {
    return { x: (p.x * 0.5 + 0.5) * this.w, y: (0.5 - p.y * 0.5) * this.h };
  }

  showTitle(show: boolean) {
    if (show) {
      this.titleCard.classList.remove('hidden', 'leaving');
    } else {
      this.titleCard.classList.add('leaving');
      window.setTimeout(() => {
        if (this.titleCard.classList.contains('leaving')) this.titleCard.classList.add('hidden');
      }, 900);
    }
  }

  setHudVisible(v: boolean) {
    this.hudTop.classList.toggle('hidden', !v);
    this.sidePanel.classList.toggle('hidden', !v);
    this.promptBar.classList.toggle('hidden', !v);
  }

  setPhase(phase: string, age: string) {
    this.phaseTag.textContent = phase;
    this.ageTag.textContent = age;
  }

  setPrompt(text: string, sub = '') {
    if (text === this.lastPrompt && sub === this.lastPromptSub) return;
    this.lastPrompt = text;
    this.lastPromptSub = sub;
    this.promptText.textContent = text;
    this.promptSub.textContent = sub;
  }
  private lastPromptSub = '';

  showGestureHud(show: boolean) {
    this.gestureHud.classList.toggle('hidden', !show);
  }

  setGestureHud(num: string, title: string, sub: string, progress: number) {
    this.gestureNum.textContent = num;
    this.gestureTitle.textContent = title;
    this.gestureSub.textContent = sub;
    const C = 2 * Math.PI * 26;
    this.ringProgress.style.strokeDasharray = `${C}`;
    this.ringProgress.style.strokeDashoffset = `${C * (1 - clamp(progress, 0, 1))}`;
  }

  setFinaleVisible(v: boolean) {
    this.finaleBar.classList.toggle('hidden', !v);
  }

  setFinaleCopyVisible(v: boolean) {
    if (v) {
      this.finaleCopy.classList.remove('hidden');
      // 重启动画
      this.finaleCopy.style.animation = 'none';
      void this.finaleCopy.offsetWidth;
      this.finaleCopy.style.animation = '';
    } else {
      this.finaleCopy.classList.add('hidden');
    }
  }

  setPreviewVisible(v: boolean) {
    this.previewBox.classList.toggle('hidden', !v);
    this.btnPreview.textContent = `预览：${v ? '开' : '关'}`;
    this.btnPreview.classList.toggle('active', v);
  }

  setPreviewDebug(text: string) {
    if (this.previewDebug.textContent !== text) this.previewDebug.textContent = text;
  }

  showCalibPanel(v: boolean) {
    this.calibPanel.classList.toggle('hidden', !v);
  }

  setCalibPanel(title: string, desc: string, progress: number, sub: string) {
    this.calibTitle.textContent = title;
    this.calibDesc.textContent = desc;
    this.calibBar.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    this.calibSub.textContent = sub;
  }

  setCameraState(on: boolean, label: string) {
    this.camDot.classList.toggle('on', on);
    this.camLabel.textContent = `摄像头：${label}`;
  }

  setSoundLabel(on: boolean) {
    this.btnSound.textContent = `声音：${on ? '开' : '关'}`;
    this.btnSound.classList.toggle('active', on);
    this.btnImmersiveSound.classList.toggle('muted', !on);
  }

  setImmersiveDock(v: boolean) {
    this.immersiveDock.classList.toggle('hidden', !v);
  }

  setGalleryEdges(v: boolean) {
    this.galleryEdges.classList.toggle('hidden', !v);
  }

  /** 手势/动作切换的柔和确认光环 */
  pulseConfirmRing() {
    const app = document.getElementById('app');
    if (!app) return;
    const ring = document.createElement('div');
    ring.className = 'confirm-ring';
    app.appendChild(ring);
    window.setTimeout(() => ring.remove(), 900);
  }

  showLoading(text: string) {
    this.loadingText.textContent = text;
    this.loadingMask.classList.remove('hidden');
  }
  hideLoading() {
    this.loadingMask.classList.add('hidden');
  }

  toast(msg: string, ms = 2000) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.toastEl.style.animation = 'none';
    void this.toastEl.offsetWidth;
    this.toastEl.style.animation = '';
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), ms);
  }

  setFps(fps: number) {
    this.fpsTag.textContent = `${Math.round(fps)} fps`;
  }

  showCalib(v: boolean) {
    this.calibHint.classList.toggle('hidden', !v);
  }

  // ---------------------------------------------------------- 叠加层特效
  addStreak(from: Pt, to: Pt, color = '#ffcf8a', dur = 520, lift = 0.12) {
    this.streaks.push({ from, to, t: 0, dur, color, lift });
  }

  updateOverlay(dtMs: number) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const s = this.streaks[i];
      s.t += dtMs;
      const k = clamp(s.t / s.dur, 0, 1);
      this.drawStreak(s, k);
      if (k >= 1) this.streaks.splice(i, 1);
    }
  }

  private drawStreak(s: Streak, k: number) {
    const ctx = this.ctx;
    const a = this.ndcToPx(s.from);
    const b = this.ndcToPx(s.to);
    const ease = k * k * (3 - 2 * k);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - Math.abs(a.x - b.x) * 0.12 - s.lift * this.h * 0.35;
    // 沿二次贝塞尔采样
    const steps = 26;
    let prevX = a.x;
    let prevY = a.y;
    const head = ease;
    for (let i = 1; i <= steps; i++) {
      const u = (i / steps) * head;
      const iu = 1 - u;
      const x = iu * iu * a.x + 2 * iu * u * mx + u * u * b.x;
      const y = iu * iu * a.y + 2 * iu * u * my + u * u * b.y;
      const tail = clamp(1 - (head - u) / 0.35, 0, 1);
      const fade = Math.sin(Math.PI * Math.min(1, k * 1.15)) * 0.85;
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = tail * fade * 0.75;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.lineTo(x, y);
      ctx.stroke();
      prevX = x;
      prevY = y;
    }
    // 头部光点
    const hu = ease;
    const hiu = 1 - hu;
    const hx = hiu * hiu * a.x + 2 * hiu * hu * mx + hu * hu * b.x;
    const hy = hiu * hiu * a.y + 2 * hiu * hu * my + hu * hu * b.y;
    const fade = Math.sin(Math.PI * Math.min(1, k * 1.1));
    const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, 16);
    g.addColorStop(0, 'rgba(255,235,200,0.95)');
    g.addColorStop(0.4, 'rgba(255,196,112,0.6)');
    g.addColorStop(1, 'rgba(255,170,80,0)');
    ctx.globalAlpha = fade;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(hx, hy, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  drawHands(hands: HandSample[], pointer: Pt | null, pointerStrength: number, ring?: { p: Pt; progress: number; color?: string } | null, showCounts = false) {
    const ctx = this.ctx;
    for (const h of hands) {
      // 淡手形轮廓（不显示真实画面，只给极淡的骨架线）
      const tips = h.tips;
      for (const t of tips) {
        const p = this.ndcToPx(t);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 10);
        g.addColorStop(0, 'rgba(255,240,214,0.92)');
        g.addColorStop(0.35, 'rgba(255,204,130,0.5)');
        g.addColorStop(1, 'rgba(255,180,90,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
        ctx.fill();
      }
      if (showCounts) {
        const cp = this.ndcToPx(h.center);
        ctx.font = '600 16px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255,236,200,0.92)';
        ctx.shadowColor = 'rgba(0,0,0,0.7)';
        ctx.shadowBlur = 6;
        ctx.fillText(`${h.fingers}`, cp.x, cp.y - 22);
        ctx.shadowBlur = 0;
      }
      // 捏合指示
      if (h.pinchRatio < 0.5) {
        const pp = this.ndcToPx(h.pinchPoint);
        ctx.strokeStyle = 'rgba(255,222,170,0.8)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(pp.x, pp.y, 12, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (ring) {
      const p = this.ndcToPx(ring.p);
      const r = 24;
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = 'rgba(220,232,246,0.22)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = ring.color ?? '#ffd08a';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(ring.progress, 0, 1));
      ctx.stroke();
    }
    if (pointer && pointerStrength > 0.01) {
      const p = this.ndcToPx(pointer);
      const rad = 46;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      g.addColorStop(0, `rgba(255,214,150,${0.26 * pointerStrength})`);
      g.addColorStop(0.5, `rgba(255,190,110,${0.12 * pointerStrength})`);
      g.addColorStop(1, 'rgba(255,170,90,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
