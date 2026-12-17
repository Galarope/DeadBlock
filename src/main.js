import { Game } from './game.js';

const game = new Game();
game.init().catch((err) => {
  console.error(err);
  const p = document.querySelector('#loading p');
  if (p) p.textContent = 'Failed to start: ' + (err && err.message ? err.message : err);
});
