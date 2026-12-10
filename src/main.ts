import './style.css';
import { Game } from './game';
import { initPerfOverlay } from './perf/overlay';

const game = new Game();
(window as any).game = game;
(window as any).optic = game.optic;

window.addEventListener('resize', () => game.resize());

game
  .boot()
  .then(() => {
    // perf-hook: F3 / ?perf=1 overlay and frame probe (src/perf, GATE lane)
    initPerfOverlay(game);
  })
  .catch((err) => {
    console.error('IRONFALL boot failed', err);
    const loadText = document.getElementById('load-text');
    if (loadText) loadText.textContent = 'BOOT FAILED — CHECK CONSOLE';
  });
