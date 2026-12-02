import './lab.css';
import { SoftBodyLab } from './softbody/LabApp';

const boot = async (): Promise<void> => {
  try {
    await document.fonts.ready;
  } catch {
    // System fonts are a safe fallback for the numeric labels.
  }
  const canvas = document.getElementById('labCanvas');
  const stage = canvas?.parentElement;
  if (!(canvas instanceof HTMLCanvasElement) || !stage) {
    throw new Error('SoftBody Lab: canvas or stage is missing.');
  }
  const lab = new SoftBodyLab(canvas, stage);
  (window as unknown as { __SOFTBODY_LAB__: SoftBodyLab }).__SOFTBODY_LAB__ = lab;
};

void boot().catch((error) => {
  console.error('[SoftBody Lab] Failed to start.', error);
  const stage = document.querySelector('.lab-stage');
  if (stage) {
    const fallback = document.createElement('div');
    fallback.style.cssText =
      'position:absolute;inset:0;display:grid;place-items:center;padding:20px;text-align:center;color:#f2e7f2;font-size:12px;line-height:1.7;background:#1c1522;z-index:4;';
    fallback.textContent = 'SoftBody Lab 无法启动。请确认浏览器支持 Canvas 2D。';
    stage.appendChild(fallback);
  }
});
