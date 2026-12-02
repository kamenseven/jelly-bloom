import './style.css';
import { Game } from './core/Game';

const bootstrap = async (): Promise<void> => {
  const game = new Game();
  await game.init();

  // A tiny live handle for local visual QA without polluting production builds.
  if (import.meta.env.DEV) {
    (window as unknown as { __JELLY_GAME__: Game }).__JELLY_GAME__ = game;
  }
};

void bootstrap().catch((error) => {
  console.error('[Jelly Bloom] Unhandled boot error.', error);
  const app = document.getElementById('app');
  if (!app) return;
  const fallback = document.createElement('div');
  fallback.className = 'webgl-fallback';
  fallback.style.zIndex = '400';
  fallback.innerHTML = '<div><strong>果冻融化了…</strong>请刷新页面再试一次。</div>';
  app.appendChild(fallback);
});
