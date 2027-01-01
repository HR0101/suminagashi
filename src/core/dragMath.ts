// ドラッグの計算のうち，要素やイベントに依存しない部分．

export interface DragPoint {
  x: number;
  y: number;
}

/** 動かせる範囲．元の位置からのずれ（px）で指定し，省いた側には制限がない． */
export interface DragBounds {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

// 端を越えた直後に，指の動きに対して要素が動く割合．
const RUBBER_BAND_STIFFNESS = 0.55;
// 逆算のときに無限大にならないよう，伸びきる手前で止める．
const MAX_RUBBER_BAND_RATIO = 0.99;
const VELOCITY_WINDOW_MS = 80;
const MIN_VELOCITY_DURATION_MS = 1;
const SAMPLE_CAPACITY = 16;
const MILLISECONDS_PER_SECOND = 1000;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 範囲を越えた分を，引くほど重くなるように縮める．どれだけ引いても limit 以上は越えない． */
export function applyRubberBand(value: number, min: number, max: number, limit: number): number {
  const inside = clamp(value, min, max);
  const overshoot = value - inside;
  if (overshoot === 0 || limit <= 0) {
    return inside;
  }
  const distance = Math.abs(overshoot);
  const stretched = limit * (1 - 1 / ((distance * RUBBER_BAND_STIFFNESS) / limit + 1));
  return inside + Math.sign(overshoot) * stretched;
}

/** applyRubberBand の逆．範囲の外にある要素をつかみ直したとき，位置が飛ばないようにする． */
export function invertRubberBand(value: number, min: number, max: number, limit: number): number {
  const inside = clamp(value, min, max);
  const overshoot = value - inside;
  if (overshoot === 0 || limit <= 0) {
    return inside;
  }
  const ratio = Math.min(Math.abs(overshoot) / limit, MAX_RUBBER_BAND_RATIO);
  const distance = ((1 / (1 - ratio) - 1) * limit) / RUBBER_BAND_STIFFNESS;
  return inside + Math.sign(overshoot) * distance;
}

/** 候補のうち，指定した点に最も近いものを返す． */
export function findNearest(points: readonly DragPoint[], x: number, y: number): DragPoint {
  let nearest = points[0];
  let nearestDistance = Infinity;
  for (const point of points) {
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < nearestDistance) {
      nearest = point;
      nearestDistance = distance;
    }
  }
  return nearest ?? { x, y };
}

/** 直近の位置の記録から，離した瞬間の速度を求める． */
export class VelocityTracker {
  private readonly times = new Float64Array(SAMPLE_CAPACITY);
  private readonly xs = new Float64Array(SAMPLE_CAPACITY);
  private readonly ys = new Float64Array(SAMPLE_CAPACITY);
  private sampleCount = 0;

  reset(): void {
    this.sampleCount = 0;
  }

  add(timeMs: number, x: number, y: number): void {
    const index = this.sampleCount % SAMPLE_CAPACITY;
    this.times[index] = timeMs;
    this.xs[index] = x;
    this.ys[index] = y;
    this.sampleCount++;
  }

  /** releaseTimeMs の直前の動きから速度（px毎秒）を求める．止めてから離した場合は0になる． */
  estimate(releaseTimeMs: number): DragPoint {
    const available = Math.min(this.sampleCount, SAMPLE_CAPACITY);
    const newest = (this.sampleCount - 1) % SAMPLE_CAPACITY;
    let oldest = -1;
    for (let back = 0; back < available; back++) {
      const index = (this.sampleCount - 1 - back) % SAMPLE_CAPACITY;
      if (releaseTimeMs - this.times[index]! > VELOCITY_WINDOW_MS) {
        break;
      }
      oldest = index;
    }
    if (oldest < 0) {
      return { x: 0, y: 0 };
    }
    // 離した時刻までの長さで割ることで，直前に指を止めた分だけ遅く見積もる．
    const duration = releaseTimeMs - this.times[oldest]!;
    if (duration < MIN_VELOCITY_DURATION_MS) {
      return { x: 0, y: 0 };
    }
    const scale = MILLISECONDS_PER_SECOND / duration;
    return {
      x: (this.xs[newest]! - this.xs[oldest]!) * scale,
      y: (this.ys[newest]! - this.ys[oldest]!) * scale,
    };
  }
}
