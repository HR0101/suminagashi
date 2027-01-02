// 減衰ばねの運動方程式 x'' = -ω²(x - target) - 2ζω x' を厳密解で進める．
// 近似の積分ではないため，フレームレートが違っても同じ軌道になる．

export interface SpringConfig {
  /** 目標へ届くまでのおおよその時間（秒）．小さいほど速い． */
  response: number;
  /** 減衰比．1で行き過ぎなし，1未満で弾む，1を超えるとゆっくり収まる． */
  dampingRatio: number;
}

/** 1フレーム分の係数．同じ設定と経過時間なら，すべての値で使い回せる． */
export interface StepCoefficients {
  offsetFromOffset: number;
  offsetFromVelocity: number;
  velocityFromOffset: number;
  velocityFromVelocity: number;
}

/** 一般的な物理ばね設定（stiffness / damping / mass）． */
export interface PhysicalSpringConfig {
  stiffness: number;
  damping: number;
  /** 質量．省いた場合は 1． */
  mass?: number | undefined;
}

export const DEFAULT_SPRING: Readonly<SpringConfig> = {
  response: 0.4,
  dampingRatio: 0.82,
};

/** 用途別のばねプリセット． */
export const SPRING_PRESETS: Readonly<
  Record<"default" | "snappy" | "gentle" | "bouncy" | "stiff" | "smooth", Readonly<SpringConfig>>
> = {
  default: DEFAULT_SPRING,
  snappy: { response: 0.25, dampingRatio: 0.85 },
  gentle: { response: 0.55, dampingRatio: 0.9 },
  bouncy: { response: 0.42, dampingRatio: 0.55 },
  stiff: { response: 0.18, dampingRatio: 0.95 },
  smooth: { response: 0.45, dampingRatio: 1 },
};

const MIN_RESPONSE_SECONDS = 0.001;
const CRITICAL_ZETA_EPSILON = 1e-6;
const LARGE_ZETA_THRESHOLD = 1e150;

export function createStepCoefficients(): StepCoefficients {
  return {
    offsetFromOffset: 1,
    offsetFromVelocity: 0,
    velocityFromOffset: 0,
    velocityFromVelocity: 1,
  };
}

export function assertSpringConfig(config: SpringConfig): void {
  if (!Number.isFinite(config.response) || config.response <= 0) {
    throw new RangeError(
      `response は0より大きい秒数で指定してください（受け取った値: ${config.response}）`,
    );
  }
  if (!Number.isFinite(config.dampingRatio) || config.dampingRatio <= 0) {
    throw new RangeError(
      `dampingRatio は0より大きい値で指定してください（受け取った値: ${config.dampingRatio}）`,
    );
  }
}

/** 経過時間 deltaSeconds だけ進める係数を求め，out に書き込む． */
export function computeStepCoefficients(
  config: SpringConfig,
  deltaSeconds: number,
  out: StepCoefficients,
): void {
  const response = Math.max(config.response, MIN_RESPONSE_SECONDS);
  const omega = (2 * Math.PI) / response;
  const zeta = config.dampingRatio;
  const decayRate = zeta * omega;

  // cosTerm と sinTerm は，減衰の種類ごとに異なる基本解の値を表す．
  let cosTerm: number;
  let sinTerm: number;
  if (Math.abs(zeta - 1) < CRITICAL_ZETA_EPSILON) {
    // sin(wt) / w は w が0に近づくと t になる．臨界減衰付近の桁落ちを避ける．
    const decay = Math.exp(-decayRate * deltaSeconds);
    cosTerm = decay;
    sinTerm = decay * deltaSeconds;
  } else if (zeta < 1) {
    const decay = Math.exp(-decayRate * deltaSeconds);
    const dampedOmega = omega * Math.sqrt(1 - zeta * zeta);
    cosTerm = decay * Math.cos(dampedOmega * deltaSeconds);
    sinTerm = (decay * Math.sin(dampedOmega * deltaSeconds)) / dampedOmega;
  } else {
    // cosh と減衰を別々に求めると，硬いばねで無限大と0の積になる．指数をまとめて避ける．
    const dampedOmega =
      zeta > LARGE_ZETA_THRESHOLD
        ? omega * zeta
        : omega * Math.sqrt((zeta - 1) * (zeta + 1));
    // dampedOmega - decayRate の桁落ちを，有理化した式で防ぐ．
    const slowRate = -(omega * omega) / (decayRate + dampedOmega);
    const slowDecay = Math.exp(slowRate * deltaSeconds);
    const difference = -Math.expm1(-2 * dampedOmega * deltaSeconds);
    cosTerm = slowDecay * (1 - difference / 2);
    sinTerm = (slowDecay * difference) / (2 * dampedOmega);
  }

  out.offsetFromOffset = cosTerm + decayRate * sinTerm;
  out.offsetFromVelocity = sinTerm;
  out.velocityFromOffset = -omega * omega * sinTerm;
  out.velocityFromVelocity = cosTerm - decayRate * sinTerm;
}

/** ばねの設定と，直前に求めた係数の組．複数の値で共有すると計算が1回で済む． */
export class Spring implements SpringConfig {
  readonly response: number;
  readonly dampingRatio: number;
  readonly #coefficients = createStepCoefficients();
  #preparedSeconds = 0;

  constructor(config: Partial<SpringConfig> = {}) {
    this.response = config.response ?? DEFAULT_SPRING.response;
    this.dampingRatio = config.dampingRatio ?? DEFAULT_SPRING.dampingRatio;
    assertSpringConfig(this);
  }

  /** deltaSeconds だけ進める係数を返す．返した値は次の呼び出しまで有効． */
  prepare(deltaSeconds: number): Readonly<StepCoefficients> {
    if (deltaSeconds !== this.#preparedSeconds) {
      computeStepCoefficients(this, deltaSeconds, this.#coefficients);
      this.#preparedSeconds = deltaSeconds;
    }
    return this.#coefficients;
  }
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} は0より大きい値で指定してください（受け取った値: ${value}）`);
  }
}

/**
 * stiffness / damping / mass から response / dampingRatio へ変換する．
 * @param config 物理ばねパラメータ．
 * @returns suminagashi で利用できる SpringConfig．
 */
export function fromPhysicalSpring(config: PhysicalSpringConfig): SpringConfig {
  const mass = config.mass ?? 1;
  assertPositiveFinite(config.stiffness, "stiffness");
  assertPositiveFinite(config.damping, "damping");
  assertPositiveFinite(mass, "mass");
  const omega = Math.sqrt(config.stiffness / mass);
  return {
    response: (2 * Math.PI) / omega,
    dampingRatio: config.damping / (2 * Math.sqrt(config.stiffness * mass)),
  };
}

/**
 * response / dampingRatio から stiffness / damping / mass へ変換する．
 * @param config suminagashi のばね設定．
 * @param mass 質量（既定は 1）．
 * @returns 物理ばねパラメータ．
 */
export function toPhysicalSpring(
  config: SpringConfig,
  mass = 1,
): Required<PhysicalSpringConfig> {
  assertSpringConfig(config);
  assertPositiveFinite(mass, "mass");
  const omega = (2 * Math.PI) / config.response;
  return {
    stiffness: mass * omega * omega,
    damping: 2 * config.dampingRatio * omega * mass,
    mass,
  };
}

/** 設定だけが渡された場合に，計算用のばねへ変換する．省いた項目は base の値を使う． */
export function toSpring(
  config: Partial<SpringConfig>,
  base: SpringConfig = DEFAULT_SPRING,
): Spring {
  if (config instanceof Spring) {
    return config;
  }
  return new Spring({
    response: config.response ?? base.response,
    dampingRatio: config.dampingRatio ?? base.dampingRatio,
  });
}
