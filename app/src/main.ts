import * as THREE from 'three';
import './style.css';
import { Experience } from './experience';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { analyzeHand, GestureEngine } from './hands';

async function boot() {
  const canvas = document.getElementById('gl') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('缺少 WebGL 画布');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / Math.max(1, window.innerHeight), 0.02, 240);

  const exp = new Experience(renderer, camera);
  exp.start();
  (window as unknown as { __xiangguang?: Experience }).__xiangguang = exp;
  // 控制台调试入口：手势规则可脱离摄像头做离线验证
  (window as unknown as { __xgDebug?: unknown }).__xgDebug = { analyzeHand, GestureEngine, FilesetResolver, HandLandmarker };
}

boot().catch((err) => {
  console.error('[向光而生] 启动失败：', err);
  const mask = document.getElementById('loadingMask');
  const text = document.getElementById('loadingText');
  if (mask && text) {
    mask.classList.remove('hidden');
    text.textContent = `启动失败：${err instanceof Error ? err.message : String(err)}（请检查浏览器是否支持 WebGL2）`;
  }
});
