/**
 * 《向光而生》程序化氛围配乐（P2）
 *
 * 纯 WebAudio 合成，无外部音频文件：一条贯穿全程的“希望”主题动机 + 随阶段/季节缓慢
 * 交叉淡化的和声垫（pad）+ 长混响空间 + 风声底噪；保留取种/落地/确认/升华的柔和反馈。
 * 所有增益变化都经 setTargetAtTime 平滑过渡，不突响、不掩盖手势提示。
 * 浏览器自动播放限制下，首次用户点击后 start()，可静音。
 */

export type AudioMood =
  | 'barren'
  | 'spring'
  | 'summer'
  | 'autumn'
  | 'winter'
  | 'sublimation'
  | 'finale';

interface MoodSpec {
  chord: number[]; // pad 和弦频率
  padGain: number;
  scale: number[]; // 主题动机可用音阶
  motifGain: number;
  motifGap: number; // 动机间隔（秒）
}

// D 大调 / D 小调五声，音高围绕 D 调性，情绪由荒芜到温暖
const BRIGHT = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25];
const COLD = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33];

const MOODS: Record<AudioMood, MoodSpec> = {
  barren: { chord: [73.42, 110.0, 146.83], padGain: 0.045, scale: COLD, motifGain: 0.018, motifGap: 8.5 },
  spring: { chord: [146.83, 185.0, 220.0, 293.66], padGain: 0.055, scale: BRIGHT, motifGain: 0.026, motifGap: 6.5 },
  summer: { chord: [196.0, 246.94, 293.66, 369.99], padGain: 0.06, scale: BRIGHT, motifGain: 0.028, motifGap: 5.8 },
  autumn: { chord: [110.0, 164.81, 220.0, 277.18], padGain: 0.055, scale: BRIGHT, motifGain: 0.024, motifGap: 7.0 },
  winter: { chord: [73.42, 110.0, 174.61, 220.0], padGain: 0.05, scale: COLD, motifGain: 0.02, motifGap: 8.0 },
  sublimation: { chord: [146.83, 220.0, 293.66, 440.0], padGain: 0.07, scale: BRIGHT, motifGain: 0.032, motifGap: 4.6 },
  finale: { chord: [146.83, 185.0, 220.0, 369.99, 440.0], padGain: 0.075, scale: BRIGHT, motifGain: 0.03, motifGap: 5.2 },
};

/** 主题动机轮廓（音阶索引轮换，上行—回落，每次略变，避免机械重复） */
const MOTIF_SHAPES = [
  [0, 2, 3, 5],
  [5, 3, 2, 0],
  [0, 2, 4, 3, 5],
  [2, 3, 5, 4],
];

/**
 * 圣诞八音盒循环旋律（D 大调，原创舒缓琶音，0 表示休止）。
 * 纯 WebAudio 合成，用于终章与升华阶段，覆盖在暖色和声垫之上。
 */
const MUSIC_BOX_MELODY = [
  880.0, 739.99, 587.33, 0, 739.99, 880.0, 1174.66, 0,
  987.77, 880.0, 783.99, 0, 739.99, 659.25, 587.33, 0,
  739.99, 880.0, 987.77, 0, 880.0, 739.99, 659.25, 0,
  783.99, 987.77, 880.0, 0, 739.99, 659.25, 587.33, 0,
];
const MUSIC_BOX_STEP = 0.44;

export class AudioFx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: AudioNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private padGain: GainNode | null = null;
  private padOscs: OscillatorNode[] = [];
  private padFilter: BiquadFilterNode | null = null;

  private mood: AudioMood = 'barren';
  private motifTimer = 2.5;
  private motifIndex = 0;
  private musicBoxTimer = 0;
  private musicBoxIndex = 0;
  private windLevel = 0.15;
  muted = false;
  started = false;

  start() {
    if (this.started) {
      void this.ctx?.resume();
      return;
    }
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.55;
      master.connect(ctx.destination);
      this.master = master;

      const dryBus = ctx.createGain();
      dryBus.gain.value = 1;
      dryBus.connect(master);
      this.dryBus = dryBus;

      // 长混响（程序化脉冲响应，约 2.8 秒衰减），提供“空间”
      const reverb = ctx.createConvolver();
      reverb.buffer = this.makeImpulse(ctx, 2.8, 2.4);
      const wetBus = ctx.createGain();
      wetBus.gain.value = 0.34;
      reverb.connect(wetBus).connect(master);
      this.wetBus = reverb;

      // 风声：低通粉噪 → 带通，缓慢起伏
      const len = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 420;
      filter.Q.value = 0.6;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.02;
      src.connect(filter).connect(windGain).connect(dryBus);
      src.start();
      this.windGain = windGain;
      this.windFilter = filter;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 180;
      lfo.connect(lfoGain).connect(filter.frequency);
      lfo.start();

      // 持续和声垫：4 个轻微分音的振荡器 → 低通 → padGain → 干/湿两路
      const padGain = ctx.createGain();
      padGain.gain.value = 0.0001;
      const padFilter = ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.value = 1100;
      padFilter.Q.value = 0.4;
      padGain.connect(padFilter);
      padFilter.connect(dryBus);
      padFilter.connect(reverb);
      this.padGain = padGain;
      this.padFilter = padFilter;

      const chord0 = MOODS[this.mood].chord;
      for (let i = 0; i < 4; i++) {
        const osc = ctx.createOscillator();
        osc.type = i % 2 === 0 ? 'sine' : 'triangle';
        osc.frequency.value = chord0[i % chord0.length];
        osc.detune.value = (i - 1.5) * 3.5;
        const vg = ctx.createGain();
        vg.gain.value = 0.22 / Math.sqrt(chord0.length);
        osc.connect(vg).connect(padGain);
        osc.start();
        this.padOscs.push(osc);
      }

      this.started = true;
      this.setMood(this.mood);
      void ctx.resume();
    } catch (err) {
      console.warn('[向光而生] 音频初始化失败（不影响体验）：', err);
    }
  }

  private makeImpulse(ctx: AudioContext, duration: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * duration);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
      }
    }
    return buf;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.12);
    }
  }

  setWind(level: number) {
    this.windLevel = level;
    if (!this.windGain || !this.ctx) return;
    this.windGain.gain.setTargetAtTime(0.025 + level * 0.07, this.ctx.currentTime, 0.6);
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(330 + level * 380, this.ctx.currentTime, 0.7);
    }
  }

  /** 由体验层按阶段/季节设置情绪，和声与动机随之缓慢过渡 */
  setMood(mood: AudioMood) {
    if (this.mood === mood && this.started) return;
    this.mood = mood;
    if (!this.ctx || !this.padGain || !this.padOscs.length) return;
    const spec = MOODS[mood];
    const now = this.ctx.currentTime;
    this.padGain.gain.setTargetAtTime(spec.padGain, now, 1.6);
    if (this.padFilter) {
      this.padFilter.frequency.setTargetAtTime(mood === 'finale' || mood === 'sublimation' ? 1600 : 1050, now, 1.8);
    }
    this.padOscs.forEach((osc, i) => {
      const f = spec.chord[i % spec.chord.length];
      osc.frequency.setTargetAtTime(f, now, 1.8);
    });
  }

  /** 由主循环每帧调用，驱动主题动机与终章八音盒旋律（页面隐藏时体验层暂停，音乐随之停住） */
  tick(dt: number) {
    if (!this.started || !this.ctx || this.muted) return;
    const isFinale = this.mood === 'finale' || this.mood === 'sublimation';
    const spec = MOODS[this.mood];
    // 终章以八音盒为主，主题动机拉长间隔退居背景，避免旋律打架
    this.motifTimer -= dt;
    if (this.motifTimer <= 0) {
      this.motifTimer = spec.motifGap * (isFinale ? 2.0 : 1) * (0.9 + Math.random() * 0.25);
      const shape = MOTIF_SHAPES[this.motifIndex % MOTIF_SHAPES.length];
      this.motifIndex++;
      const now = this.ctx.currentTime + 0.02;
      const step = 0.42;
      shape.forEach((idx, i) => {
        const f = spec.scale[Math.min(idx, spec.scale.length - 1)];
        this.bell(f, now + i * step, 1.5, spec.motifGain * (i === shape.length - 1 ? 0.85 : 1));
      });
    }
    if (isFinale) {
      this.musicBoxTimer -= dt;
      if (this.musicBoxTimer <= 0) {
        this.musicBoxTimer += MUSIC_BOX_STEP;
        const f = MUSIC_BOX_MELODY[this.musicBoxIndex % MUSIC_BOX_MELODY.length];
        this.musicBoxIndex++;
        if (f > 0) this.musicBoxNote(f, this.ctx.currentTime + 0.01);
      }
    }
  }

  /** 八音盒金属齿音色：清亮基频 + 非谐波泛音，快速起音、温柔衰减 */
  private musicBoxNote(freq: number, t0: number) {
    if (!this.ctx || !this.dryBus || !this.wetBus) return;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.038, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.75);
    g.connect(this.dryBus);
    const wg = this.ctx.createGain();
    wg.gain.value = 0.65;
    g.connect(wg).connect(this.wetBus);
    for (const [mul, amp] of [[1, 1], [2.76, 0.18], [5.4, 0.06]] as const) {
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq * mul;
      og.gain.value = amp;
      osc.connect(og).connect(g);
      osc.start(t0);
      osc.stop(t0 + 1.8);
    }
  }

  private tone(freq: number, t0: number, dur: number, gain: number, type: OscillatorType = 'sine', wet = 0.55) {
    if (!this.ctx || !this.dryBus || !this.wetBus) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.05, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.dryBus);
    if (wet > 0) {
      const wg = this.ctx.createGain();
      wg.gain.value = wet;
      g.connect(wg).connect(this.wetBus);
    }
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  /** 钟琴音色：基频 + 微弱二次泛音，带混响 */
  private bell(freq: number, t0: number, dur: number, gain: number) {
    this.tone(freq, t0, dur, gain, 'sine', 0.85);
    this.tone(freq * 2, t0, dur * 0.42, gain * 0.16, 'sine', 0.5);
  }

  chime(freqs: number[], dur = 1.4, gain = 0.07, stagger = 0.06) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + 0.01;
    freqs.forEach((f, i) => this.bell(f, t0 + i * stagger, dur, gain));
  }

  pickup() {
    this.chime([587.33, 880.0], 0.7, 0.04, 0.05);
  }

  land() {
    if (!this.ctx || !this.dryBus || !this.wetBus) return;
    const t0 = this.ctx.currentTime + 0.01;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t0);
    osc.frequency.exponentialRampToValueAtTime(58, t0 + 0.28);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.14, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42);
    osc.connect(g).connect(this.dryBus);
    const wg = this.ctx.createGain();
    wg.gain.value = 0.3;
    g.connect(wg).connect(this.wetBus);
    osc.start(t0);
    osc.stop(t0 + 0.5);
  }

  yearWarm() {
    this.chime([392.0, 587.33, 739.99], 1.4, 0.038, 0.1);
  }

  yearDone() {
    this.chime([587.33, 880.0], 1.7, 0.03, 0.13);
  }

  finale() {
    this.chime([293.66, 369.99, 440.0, 587.33, 739.99, 880.0], 2.8, 0.042, 0.16);
  }

  spread() {
    this.chime([587.33, 880.0, 1174.66], 1.9, 0.028, 0.08);
  }

  gather() {
    this.chime([1174.66, 880.0, 587.33], 1.5, 0.026, 0.07);
  }

  /** 手势/动作切换的清脆星光音效：高频亮音 + 细碎上行泛音 */
  starlight() {
    this.chime([1174.66, 1567.98, 2093.0], 0.9, 0.024, 0.045);
  }
}
