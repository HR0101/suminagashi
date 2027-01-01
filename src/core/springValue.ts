import { toSpring, type Spring, type SpringConfig } from "./springSolver.js";

/** 目標との差と速度がこれを下回ったら静止とみなす．単位は値そのもの（pxなど）． */
const DEFAULT_REST_DISTANCE = 0.01;
const DEFAULT_REST_SPEED = 0.1;

export interface SpringValueOptions extends Partial<SpringConfig> {
  restDistance?: number;
  restSpeed?: number;
}

/** ばねで動く1つの数値．目標を途中で変えても速度を引き継ぐ． */
export class SpringValue {
  current: number;
  velocity = 0;
  target: number;
  private spring: Spring;
  private readonly restDistance: number;
  private readonly restSpeed: number;

  constructor(initial: number, options: SpringValueOptions = {}) {
    this.current = initial;
    this.target = initial;
    this.spring = toSpring(options);
    this.restDistance = options.restDistance ?? DEFAULT_REST_DISTANCE;
    this.restSpeed = options.restSpeed ?? DEFAULT_REST_SPEED;
  }

  /** ばねの硬さと弾みを変える．位置と速度は変わらず，省いた項目は今の値のまま残る． */
  setSpring(config: Partial<SpringConfig>): void {
    this.spring = toSpring(config, this.spring);
  }

  /** 動きを伴わずに値を置き換える． */
  jumpTo(value: number): void {
    this.current = value;
    this.target = value;
    this.velocity = 0;
  }

  isAtRest(): boolean {
    return (
      Math.abs(this.current - this.target) < this.restDistance &&
      Math.abs(this.velocity) < this.restSpeed
    );
  }

  /** deltaSeconds だけ進める．まだ動いている場合は true を返す． */
  step(deltaSeconds: number): boolean {
    if (this.isAtRest()) {
      this.current = this.target;
      this.velocity = 0;
      return false;
    }
    const k = this.spring.prepare(deltaSeconds);
    const offset = this.current - this.target;
    const velocity = this.velocity;
    this.current = this.target + k.offsetFromOffset * offset + k.offsetFromVelocity * velocity;
    this.velocity = k.velocityFromOffset * offset + k.velocityFromVelocity * velocity;
    return true;
  }
}
