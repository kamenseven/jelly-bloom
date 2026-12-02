import './style.css';
import { Game2D } from './game2d/Game2D';

const bootstrap = async (): Promise<void> => {
  try {
    await document.fonts.ready;
  } catch {
    // The game works with the system font if the bundled font is unavailable.
  }
  const game = new Game2D();
  if (import.meta.env.DEV) {
    (window as unknown as { __JELLY_GAME__: Game2D }).__JELLY_GAME__ = game;
  }
};

void bootstrap().catch((error) => {
  console.error('[Jelly Bloom] Unhandled boot error.', error);
  const app = document.getElementById('app');
  if (!app) return;
  const fallback = document.createElement('div');
  fallback.className = 'webgl-fallback';
  fallback.style.zIndex = '400';
  fallback.innerHTML =
    '<div><strong>水球花园暂时没有装满</strong>请刷新页面再试一次，或换一个支持 Canvas 2D 的浏览器。</div>';
  app.appendChild(fallback);
});
