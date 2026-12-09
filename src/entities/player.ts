import * as THREE from 'three';
import { CollisionWorld, Surface } from '../core/collision';
import { Input } from '../core/input';
import { Heightfield, PLAY_RADIUS } from '../world/heightfield';
import { clamp, clamp01, damp, lerp, Spring, smoothstep5 } from '../core/utils';

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _flat = new THREE.Vector3();

export class Player {
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  radius = 0.34;
  eyeHeight = 1.66;
  crouchEye = 1.05;
  curEye = 1.66;
  onGround = false;
  wasGround = false;
  sprinting = false;
  crouching = false;
  sliding = false;
  slideT = 0;
  scoped = false;
  adsT = 0;
  stamina = 100;
  maxStamina = 100;
  health = 100;
  maxHealth = 100;
  dead = false;
  lastDamage = -99;
  lastSprint = 0;
  holdingBreath = false;

  bobPhase = 0;
  bobAmp = 0;
  bobOffset = new THREE.Vector3();
  landSpring = new Spring(0, 120, 14);
  stepDist = 0;
  coyote = 0;
  jumpBuf = 0;
  airTime = 0;
  tilt = 0;
  shake = 0;
  shakeSeed = Math.random() * 100;
  recoilPitch = 0;
  recoilYaw = 0;
  recoilVelPitch = 0;
  recoilVelYaw = 0;
  lookRecoilX = 0;
  lookRecoilY = 0;
  swayYaw = 0;
  swayPitch = 0;
  /** Incoming-fire suppression, 0..1: raises sway and weapon spread. */
  suppression = 0;
  baseFov = 80;
  fov = 80;
  time = 0;

  onFootstep: ((surface: Surface, vol: number) => void) | null = null;
  onLand: ((vol: number) => void) | null = null;
  onDamage: ((amount: number) => void) | null = null;
  onDeath: (() => void) | null = null;

  constructor(
    private hf: Heightfield,
    private world: CollisionWorld,
    public camera: THREE.PerspectiveCamera
  ) {
    this.camera.rotation.order = 'YXZ';
  }

  spawn(x: number, z: number, yaw = 0) {
    this.pos.set(x, this.hf.height(x, z) + 0.1, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.health = this.maxHealth;
    this.stamina = 100;
    this.dead = false;
    this.onGround = true;
    this.curEye = this.eyeHeight;
    this.lastDamage = -99;
    // A fresh spawn is never shaken: every deployment and respawn starts calm.
    this.suppression = 0;
    this.updateCamera(0);
  }

  applyLook(dx: number, dy: number, sens: number, invert = false) {
    if (this.dead) return;
    const s = 0.0022 * sens;
    this.yaw -= dx * s;
    this.pitch -= dy * s * (invert ? -1 : 1);
    this.pitch = clamp(this.pitch, -1.5, 1.5);
    // Weapon recoil is visually subtracted so the shot ray can use the true aim.
    this.lookRecoilX = clamp(this.lookRecoilX + dx * 0.00022, -0.05, 0.05);
    this.lookRecoilY = clamp(this.lookRecoilY + dy * 0.00022, -0.05, 0.05);
  }

  addRecoil(pitch: number, yaw: number) {
    this.recoilVelPitch += pitch;
    this.recoilVelYaw += yaw;
  }

  damage(amount: number) {
    if (this.dead) return;
    this.health -= amount;
    this.lastDamage = this.time;
    this.shake = Math.max(this.shake, Math.min(0.7, amount * 0.035));
    this.onDamage?.(amount);
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.onDeath?.();
    }
  }

  /** Incoming fire rattles the aim; the game loop fades it out. */
  suppress(amount: number) {
    this.suppression = Math.min(1, this.suppression + amount);
  }

  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  aimDirection(out = new THREE.Vector3()) {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }

  surface(): Surface {
    const near = this.world.near(this.pos.x, this.pos.z, 2);
    for (const c of near) {
      if (Math.abs(this.pos.y - c.y1) < 0.12) {
        if (c.kind === 'box') {
          if (Math.abs(this.pos.x - c.x) < c.hx + 0.35 && Math.abs(this.pos.z - c.z) < c.hz + 0.35) return c.mat;
        } else {
          const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
          if (dx * dx + dz * dz < (c.r + 0.35) ** 2) return c.mat;
        }
      }
    }
    return 'sand';
  }

  update(dt: number, input: Input, enabled: boolean, speedScale = 1) {
    this.time += dt;
    const wasGround = this.onGround;
    this.shake = damp(this.shake, 0, 9, dt);

    // Recoil spring (substepped so it cannot explode on a slow frame).
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.recoilVelPitch += (-this.recoilPitch * 190 - this.recoilVelPitch * 22) * h;
      this.recoilVelYaw += (-this.recoilYaw * 190 - this.recoilVelYaw * 22) * h;
      this.recoilPitch += this.recoilVelPitch * h;
      this.recoilYaw += this.recoilVelYaw * h;
    }
    this.lookRecoilX = damp(this.lookRecoilX, 0, 12, dt);
    this.lookRecoilY = damp(this.lookRecoilY, 0, 12, dt);

    if (!enabled || this.dead) {
      this.updateCamera(dt);
      return;
    }

    const fwdIn = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
    const sideIn = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    const wantCrouch = input.down('ControlLeft');
    const wantSprint =
      input.down('ShiftLeft') &&
      fwdIn > 0 &&
      !wantCrouch &&
      this.stamina > 1 &&
      !this.scoped &&
      this.adsT < 0.5 &&
      !this.sliding;

    // A downed player can only crawl: no sprint, no slide, forced low profile.
    this.sprinting = wantSprint && this.onGround && speedScale >= 1;
    this.crouching = wantCrouch || this.sliding || speedScale < 1;

    // Slide entry.
    if (
      wantCrouch && this.onGround && !this.sliding &&
      this.vel.length() > 5.2 && (input.down('ShiftLeft') || this.sprinting)
    ) {
      this.sliding = true;
      this.slideT = 0;
      const sp = this.vel.length();
      const dir = _flat.copy(this.vel).setY(0).normalize();
      this.vel.x = dir.x * Math.max(sp, 8.4);
      this.vel.z = dir.z * Math.max(sp, 8.4);
    }
    if (this.sliding) {
      this.slideT += dt;
      if (this.slideT > 0.85 || !this.onGround || this.vel.length() < 3.2) {
        this.sliding = false;
      }
    }

    // Stamina.
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - 15 * dt);
      this.lastSprint = this.time;
    } else if (this.time - this.lastSprint > 1.1) {
      this.stamina = Math.min(this.maxStamina, this.stamina + 19 * dt);
    }

    // Target speed.
    let speed = 5.5;
    if (this.sprinting) speed = 8.4;
    if (this.crouching) speed = this.sliding ? 9.2 : 2.65;
    if (this.adsT > 0.5) speed = Math.min(speed, 3.1);
    if (this.scoped) speed = Math.min(speed, 2.2);
    if (this.holdingBreath) speed = Math.min(speed, 2.2);
    speed *= speedScale;

    // Wish direction.
    this.forward(_fwd);
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    _wish.set(0, 0, 0).addScaledVector(_fwd, fwdIn).addScaledVector(_right, sideIn);
    if (_wish.lengthSq() > 1) _wish.normalize();
    const wishSpeed = _wish.length() * speed;

    // Ground / air acceleration (Quake-flavoured, with a little air steer).
    const accel = this.onGround ? (this.sliding ? 14 : 62) : 14;
    const friction = this.onGround ? (this.sliding ? 1.4 : 9.5) : 0.25;

    if (this.onGround && !this.sliding) {
      const hor = _flat.set(this.vel.x, 0, this.vel.z);
      const sp = hor.length();
      if (sp > 0.001) {
        const drop = Math.max(sp, 2.2) * friction * dt;
        const k = Math.max(0, sp - drop) / sp;
        this.vel.x *= k;
        this.vel.z *= k;
      }
    }
    if (this.sliding) {
      const sp = Math.hypot(this.vel.x, this.vel.z);
      if (sp > 0.001) {
        const drop = 3.4 * dt;
        const k = Math.max(0, sp - drop) / sp;
        this.vel.x *= k;
        this.vel.z *= k;
      }
    }

    if (wishSpeed > 0.01) {
      const cur = this.vel.x * _wish.x + this.vel.z * _wish.z;
      const add = Math.min(accel * wishSpeed * dt, Math.max(0, wishSpeed - cur));
      this.vel.x += _wish.x * add;
      this.vel.z += _wish.z * add;
    }

    // Gravity.
    this.vel.y -= 25.5 * dt;

    // Jump buffer + coyote time. Holding Space keeps the buffer topped up, so
    // the player auto-hops on every landing instead of mashing the key.
    if (input.down('Space')) this.jumpBuf = 0.14;
    this.jumpBuf -= dt;
    this.coyote = this.onGround ? 0.12 : Math.max(0, this.coyote - dt);

    if (speedScale >= 1 && this.jumpBuf > 0 && this.coyote > 0 && !this.sliding) {
      this.vel.y = 7.9;
      this.onGround = false;
      this.coyote = 0;
      this.jumpBuf = 0;
    }

    // Integrate horizontal + vertical.
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y += this.vel.y * dt;

    // Keep inside the playable area.
    const rad = Math.hypot(this.pos.x, this.pos.z);
    if (rad > PLAY_RADIUS) {
      const k = PLAY_RADIUS / rad;
      this.pos.x *= k;
      this.pos.z *= k;
    }

    this.world.resolve(this.pos, this.radius, this.crouching ? 1.2 : 1.8, this.vel, 0.55);

    // Ground support.
    const terrain = this.hf.height(this.pos.x, this.pos.z);
    const support = this.world.supportHeight(this.pos.x, this.pos.z, this.pos.y, 0.55);
    const ground = Math.max(terrain, support);

    if (this.pos.y <= ground + 0.02 && this.vel.y <= 0.2) {
      if (!this.onGround) {
        const impact = -this.vel.y;
        this.landSpring.vel -= clamp(impact, 0, 12) * 0.055;
        if (impact > 4.5) this.onLand?.(clamp01((impact - 4.5) / 8));
      }
      this.pos.y = ground;
      this.vel.y = 0;
      this.onGround = true;
      this.airTime = 0;
    } else if (this.onGround && this.vel.y <= 0.3 && this.pos.y - ground < 0.45) {
      // Walk down slopes without going airborne.
      this.pos.y = ground;
      this.vel.y = 0;
    } else {
      this.onGround = false;
      this.airTime += dt;
    }

    // Steep slopes slide the player down.
    if (this.onGround && !this.sliding) {
      const slope = this.hf.slope(this.pos.x, this.pos.z);
      if (slope > 0.62) {
        const n = this.hf.normal(this.pos.x, this.pos.z);
        this.vel.x += n.x * 18 * dt;
        this.vel.z += n.z * 18 * dt;
      }
    }

    // Crouch eye height easing + slide extra dip.
    const targetEye = this.crouching ? this.crouchEye : this.eyeHeight;
    this.curEye = damp(this.curEye, targetEye, 11, dt);

    // Head bob.
    const hspeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && hspeed > 0.4 && !this.sliding) {
      this.bobPhase += dt * (this.sprinting ? 9.6 : 7.2) * clamp(hspeed / 5.5, 0.4, 1.35);
      this.bobAmp = damp(this.bobAmp, clamp01(hspeed / 8) * (this.scoped ? 0.12 : this.adsT > 0.4 ? 0.3 : 1), 8, dt);
    } else {
      this.bobAmp = damp(this.bobAmp, 0, 7, dt);
      this.bobPhase += dt * 1.4;
    }
    const amp = this.bobAmp * (this.sprinting ? 0.052 : 0.032);
    const bobX = Math.cos(this.bobPhase) * amp * 0.7;
    const bobY = Math.sin(this.bobPhase * 2) * amp;
    this.bobOffset.set(bobX, bobY, 0);

    // Landing spring.
    this.landSpring.update(0, dt);
    const landY = clamp(this.landSpring.value, -0.25, 0.12);

    // Camera tilt from strafe + sprint + slide.
    const strafe = this.vel.dot(_right);
    let targetTilt = -strafe * 0.006;
    if (this.sprinting) targetTilt -= 0.012;
    if (this.sliding) targetTilt += 0.03;
    if (this.scoped) targetTilt *= 0.2;
    this.tilt = damp(this.tilt, targetTilt, 7, dt);

    // Footsteps.
    if (this.onGround && hspeed > 0.7 && !this.sliding) {
      this.stepDist += hspeed * dt;
      const interval = this.sprinting ? 2.5 : this.crouching ? 2.1 : 1.95;
      if (this.stepDist > interval) {
        this.stepDist = 0;
        this.onFootstep?.(this.surface(), this.crouching ? 0.45 : this.sprinting ? 1 : 0.75);
      }
    } else if (this.sliding && this.onGround) {
      this.stepDist += hspeed * dt;
      if (this.stepDist > 1.4) {
        this.stepDist = 0;
        this.onFootstep?.('sand', 0.5);
      }
    }

    // Health regen after a quiet spell.
    if (!this.dead && this.time - this.lastDamage > 6.5 && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + 14 * dt);
    }

    this.updateCamera(dt);
    this.wasGround = wasGround;
  }

  updateCamera(dt: number) {
    const bobScale = 1 - this.adsT * 0.82;
    const bobX = this.bobOffset.x * bobScale;
    const bobY = this.bobOffset.y * bobScale;
    const sx = (Math.sin(this.time * 37.1 + this.shakeSeed) + Math.sin(this.time * 61.7)) * 0.5;
    const sy = (Math.cos(this.time * 43.3 + this.shakeSeed) + Math.sin(this.time * 71.9)) * 0.5;
    const shake = this.shake * this.shake * 0.045;
    // Suppressed aim wanders on top of the recoil sway.
    const sup = this.suppression * this.suppression;
    const supYaw = Math.sin(this.time * 21.7 + this.shakeSeed) * 0.013 * sup;
    const supPitch = Math.cos(this.time * 27.3 + this.shakeSeed * 1.3) * 0.01 * sup;

    this.camera.position.set(
      this.pos.x + Math.cos(this.yaw) * bobX,
      this.pos.y + this.curEye + bobY + this.landSpring.value,
      this.pos.z - Math.sin(this.yaw) * bobX
    );
    this.camera.rotation.set(
      this.pitch + this.recoilPitch + this.lookRecoilY + this.swayPitch + supPitch + sy * shake,
      this.yaw + this.recoilYaw + this.lookRecoilX + this.swayYaw + supYaw + sx * shake,
      this.tilt + sx * shake * 0.5,
      'YXZ'
    );
    if (dt > 0) this.camera.fov = damp(this.camera.fov, this.fov, 16, dt);
    this.camera.updateProjectionMatrix();
  }
}
