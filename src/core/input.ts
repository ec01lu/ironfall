type KeyMap = Record<string, string>;

const DEFAULT_MAP: KeyMap = {};

/**
 * Keyboard / mouse / pointer-lock input with edge detection, wheel accumulation
 * and correct mouse deltas across lock changes.
 */
export class Input {
  keys = new Set<string>();
  pressedKeys = new Set<string>();
  mouse = [false, false, false];
  mousePressed = [false, false, false];
  released = [false, false, false];
  dx = 0;
  dy = 0;
  wheel = 0;
  locked = false;
  enabled = true;
  sensitivity = 1;
  invertY = false;
  onLockChange: ((locked: boolean) => void) | null = null;
  /** Called when the browser rejects a pointer-lock request. */
  onLockFail: (() => void) | null = null;

  private el: HTMLElement;
  private justWheel = 0;

  constructor(el: HTMLElement) {
    this.el = el;

    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      const code = e.code;
      if (!this.keys.has(code)) this.pressedKeys.add(code);
      this.keys.add(code);
      if (['Space', 'Tab', 'KeyC', 'KeyR', 'ControlLeft', 'AltLeft'].includes(code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouse = [false, false, false];
    });

    el.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button < 3) {
        if (!this.mouse[e.button]) this.mousePressed[e.button] = true;
        this.mouse[e.button] = true;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button < 3) {
        if (this.mouse[e.button]) this.released[e.button] = true;
        this.mouse[e.button] = false;
      }
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.locked) return;
        this.wheel += Math.sign(e.deltaY);
        this.justWheel += Math.sign(e.deltaY);
        e.preventDefault();
      },
      { passive: false }
    );

    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      const mx = e.movementX || 0;
      const my = e.movementY || 0;
      // Ignore the huge jump some browsers emit on the first frame of a lock.
      if (Math.abs(mx) > 260 || Math.abs(my) > 260) return;
      this.dx += mx;
      this.dy += my;
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      this.onLockChange?.(this.locked);
    });
    document.addEventListener('pointerlockerror', () => this.onLockFail?.());
  }

  lock() {
    try {
      const request = this.el.requestPointerLock?.() as Promise<void> | void;
      if (request && typeof (request as Promise<void>).catch === 'function') {
        (request as Promise<void>).catch(() => this.onLockFail?.());
      }
    } catch {
      this.onLockFail?.();
    }
  }

  unlock() {
    if (this.locked) document.exitPointerLock?.();
  }

  down(code: string) {
    return this.keys.has(code);
  }

  tapped(code: string) {
    return this.pressedKeys.has(code);
  }

  /** Consume one end-of-frame pass. */
  endFrame() {
    this.pressedKeys.clear();
    this.mousePressed = [false, false, false];
    this.released = [false, false, false];
    this.dx = 0;
    this.dy = 0;
    this.wheel = 0;
  }
}
