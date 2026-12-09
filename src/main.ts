import './style.css';
import { Game } from './game';

const game = new Game();
(window as any).game = game;
(window as any).optic = game.optic;

window.addEventListener('resize', () => game.resize());

game.boot().catch((err) => {
  console.error('IRONFALL boot failed', err);
  const loadText = document.getElementById('load-text');
  if (loadText) loadText.textContent = 'BOOT FAILED — CHECK CONSOLE';
});
