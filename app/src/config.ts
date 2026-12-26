/** 全局配置：所有可校准的成长参数集中在这里 */

export const FIXED_SEED = 20261224;

/** 各年年末目标高度（米），取自需求文档 5.2 / Demo 提示词，作为动画参照 */
export const YEAR_HEIGHT_M = [0, 0.065, 0.15, 0.3, 0.52, 0.78, 1.05, 1.3, 1.55, 1.8, 2.02];

/** 各年树冠半径（米） */
export const YEAR_CROWN_R_M = [0, 0.03, 0.048, 0.095, 0.155, 0.22, 0.29, 0.365, 0.44, 0.51, 0.58];

/** 各年主干基部半径参照（米），与 tree.ts 的 trunkBaseRadius 幂函数一致（第 10 年 4.2 cm 半径 / 8.4 cm 直径） */
export const YEAR_TRUNK_R_M = [0, 0.0026, 0.0052, 0.0092, 0.0141, 0.0195, 0.0249, 0.0295, 0.0339, 0.0383, 0.042];

export const MAX_YEAR = 10;

/** 每年完整动画时长（秒）与跳年时被快速蒙太奇带过的中间年份时长 */
export const YEAR_DURATION = 4.8;
export const SKIP_YEAR_DURATION = 1.3;
/** 第十年完成后的停顿，再自动进入升华 */
export const POST_YEAR10_PAUSE = 1.1;

/** 手势稳定确认参数（毫秒） */
export const TIMING = {
  pinchDown: 0.42, // 拇食指距离/手掌尺度 小于此值视为合拢（手部尺度归一化 + 迟滞）
  pinchUp: 0.62, // 大于此值视为松开
  pinchEnter: 220,
  pinchExitGrace: 140,
  throwWindowMs: 420,
  throwDownSpeed: 0.42, // 屏幕归一化高度 / 秒，向下为负
  throwDrop: 0.09, // 松手前 0.36s 内至少向下移动 9% 屏幕高度
  yearStableMs: 680,
  yearCandidateGraceMs: 220,
  finalePoseStableMs: 320,
  stageNoHandMs: 500,
  lockBreakMs: 360,
  trackingGraceMs: 320,
  releaseConfirmMs: 100,
};

export type QualityKey = 'high' | 'medium' | 'low';

export interface QualityPreset {
  key: QualityKey;
  label: string;
  maxPixelRatio: number;
  particleCount: number;
  snowCount: number;
  bloom: boolean;
  bloomStrength: number;
  shadows: boolean;
  shadowMapSize: number;
  detectIntervalFrames: number;
  needleShadow: boolean;
}

export const QUALITY: Record<QualityKey, QualityPreset> = {
  high: {
    key: 'high',
    label: '高',
    maxPixelRatio: 2,
    particleCount: 36000,
    snowCount: 2200,
    bloom: true,
    bloomStrength: 0.4,
    shadows: true,
    shadowMapSize: 2048,
    detectIntervalFrames: 1,
    needleShadow: true,
  },
  medium: {
    key: 'medium',
    label: '中',
    maxPixelRatio: 1.5,
    particleCount: 36000,
    snowCount: 1400,
    bloom: true,
    bloomStrength: 0.36,
    shadows: true,
    shadowMapSize: 1024,
    detectIntervalFrames: 2,
    needleShadow: false,
  },
  low: {
    key: 'low',
    label: '低',
    maxPixelRatio: 1,
    particleCount: 22000,
    snowCount: 700,
    bloom: false,
    bloomStrength: 0,
    shadows: false,
    shadowMapSize: 1024,
    detectIntervalFrames: 3,
    needleShadow: false,
  },
};

export const SEED_SPAWN_NDC = { x: 0, y: 0.46 };
export const MOUND_POS = [0, 0, 0] as const;
export const SEED_INTERACTION_PLANE_Z = 0.16;
