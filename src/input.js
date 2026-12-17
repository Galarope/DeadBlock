import { settings } from './settings.js';

export class Input {
  constructor(el) {
    this.el = el;
    this.keys = new Set();
    this.pressed = new Set();
    this.mouse = { left: false, right: false, leftPressed: false, rightPressed: false, dx: 0, dy: 0, wheel: 0 };
    this.locked = false;
    this.kbLocked = false;
    this.onLockChange = null;
    this.onKey = null; // raw key callback (for menus)

    addEventListener('keydown', (e) => {
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code) && document.activeElement === document.body) e.preventDefault();
      // In play, the keys are the game's: no Ctrl+S / Ctrl+D / Ctrl+R / F5 / Alt menu etc. (F11 and F12 stay the browser's).
      // Ctrl+W / Ctrl+T / Ctrl+N can only be caught by the keyboard lock, which works in fullscreen.
      if (this.locked && e.code !== 'F11' && e.code !== 'F12') e.preventDefault();
      // under the keyboard lock Esc comes to the page instead of releasing the mouse: release it ourselves
      if (e.code === 'Escape' && this.locked) this.unlock();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      this.onKey?.(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button > 2) e.preventDefault(); // side buttons: no back / forward navigation
      this.keys.add('Mouse' + e.button);
      this.pressed.add('Mouse' + e.button);
      this.onKey?.('Mouse' + e.button);
      if (e.button === 0) { this.mouse.left = true; this.mouse.leftPressed = true; }
      if (e.button === 2) { this.mouse.right = true; this.mouse.rightPressed = true; }
    });
    addEventListener('mouseup', (e) => {
      if (this.locked && e.button > 2) e.preventDefault();
      this.keys.delete('Mouse' + e.button);
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // guard against occasional pointer-lock spikes
      if (Math.abs(e.movementX) > 500 || Math.abs(e.movementY) > 500) return;
      this.mouse.dx += e.movementX;
      this.mouse.dy += e.movementY;
    });
    addEventListener('wheel', (e) => {
      if (this.locked) this.mouse.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      if (!this.locked) this.releaseAll();
      this.syncKeyboardLock();
      this.onLockChange?.(this.locked);
    });
    document.addEventListener('fullscreenchange', () => this.syncKeyboardLock());
    addEventListener('blur', () => this.releaseAll());
  }

  releaseAll() {
    this.keys.clear();
    this.mouse.left = this.mouse.right = false;
  }

  /**
   * Keyboard lock (Chromium): while the mouse is captured in fullscreen, every key goes to the game,
   * Ctrl+W, Ctrl+T, Ctrl+Tab included. Released as soon as the mouse is (Esc, pause, shop),
   * so the menus behave like any page. Holding Esc leaves fullscreen.
   */
  syncKeyboardLock() {
    const kb = navigator.keyboard;
    if (!kb || !kb.lock) return;
    const want = this.locked && !!document.fullscreenElement;
    if (want === this.kbLocked) return;
    this.kbLocked = want;
    if (want) kb.lock().catch(() => { this.kbLocked = false; });
    else kb.unlock();
  }

  lock() {
    this.capturePointer();
    // fullscreen too, so the keyboard lock can take the browser's shortcuts (uses the click / key press that led here)
    const root = document.documentElement;
    if (settings.fullscreen && !document.fullscreenElement && root.requestFullscreen) {
      root.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
  }

  /** Leave fullscreen (back to the main menu). */
  exitFullscreen() {
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  }

  capturePointer() {
    try {
      const p = this.el.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) {
        p.catch(() => {
          try {
            const q = this.el.requestPointerLock();
            if (q && q.catch) q.catch(() => {});
          } catch (e) { /* ignore */ }
        });
      }
    } catch (e) {
      try { this.el.requestPointerLock(); } catch (e2) { /* ignore */ }
    }
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  down(code) { return this.keys.has(code); }
  /** Is a rebindable action held / just pressed this frame? */
  act(a) { const k = settings.keys[a]; return this.keys.has(k[0]) || this.keys.has(k[1]); }
  actHit(a) { const k = settings.keys[a]; return this.pressed.has(k[0]) || this.pressed.has(k[1]); }
  hit(code) { return this.pressed.has(code); }

  endFrame() {
    this.pressed.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    this.mouse.leftPressed = false;
    this.mouse.rightPressed = false;
    this.mouse.wheel = 0;
  }
}
