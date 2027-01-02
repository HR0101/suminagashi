// 勢力の境目を，波打つ液体の境界線として描く．投票の競り合いや，水位の表示などに使う．
//
// 境界線の位置は弾まないばねで動かし，その上に「揺れ方」を数個足し合わせた波を重ねる．
// 1つの揺れ方は，両端が自由に動く水面の波 cos(nπs) で，それぞれを独立したばねとして厳密解で進める．
// どの揺れ方も境界線に沿った平均が0なので，波打っている間も，塗る面積は割合と一致する．

import { placeBackdrop, readPixelRatio, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { notifyListeners, startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { Spring } from "../core/springSolver.js";
import { SpringValue } from "../core/springValue.js";

export type TideAxis = "x" | "y";

export interface TideSettings {
  /** 勢力ごとの色．CanvasのfillStyleに渡せる値．勢力より少ない場合は，先頭から繰り返す． */
  colors?: readonly string[] | undefined;
  /**
   * 何も起きていない間も揺らし続ける強さ（0〜1）．既定は0で，静止すると描画も止まる．
   * 0より大きくすると，画面に見えている間は描画が続く．
   */
  sway?: number | undefined;
}

export interface TideOptions extends TideSettings {
  colors: readonly string[];
  /** 勢力ごとの量．票数でも比率でもよい．合計が0の場合は均等に分ける． */
  values: readonly number[];
  /** 勢力を並べる向き．"x" は左から右，"y" は上から下．既定は "x"． */
  axis?: TideAxis | undefined;
}

export interface TidePush {
  /** 押す強さ．既定は1． */
  strength?: number;
  /** 境界線のどこを押すか（0〜1）．省くと毎回変わる． */
  place?: number;
}

/** 表示している割合を，勢力の順に受け取る． */
export type TideListener = (shares: readonly number[]) => void;

/** 波の揺れ方1つ分．境界線の長さだけで決まるため，すべての境界線で共有する． */
interface WaveMode {
  /** 境界線の端から端までに進む角度（ラジアン）． */
  readonly angle: number;
  /** 揺れの速さ（ラジアン/秒）． */
  readonly omega: number;
  readonly spring: Spring;
  /** 長い波ほど小さくなる，揺れやすさ． */
  readonly weight: number;
  /** 境界線上の各点での，波の高さと傾き． */
  readonly heights: Float64Array;
  readonly slopes: Float64Array;
}

/** 隣り合う2つの勢力の境界線．position は，先頭の勢力からの割合の合計． */
interface Boundary {
  readonly position: SpringValue;
  readonly waves: SpringValue[];
}

// 弾まないばねでは，目標がすべて同じ側にある限り，途中で目標を変えてもその側から出ない．
// そのため，接戦で一瞬だけ逆転して見えることも，隣の境界線を追い越すこともない．弾みは波が受け持つ．
const POSITION_SPRING = { response: 0.6, dampingRatio: 1, restDistance: 0.0002, restSpeed: 0.002 };

// 波長によらず同じ速さで収まるようにする（1秒あたりの減衰）．長い波だけが残り続けるのを防ぐ．
const WAVE_DECAY = 1.5;
const WAVE_REST = { restDistance: 0.12, restSpeed: 1.5 };
// 深い水の波と同じく，長い波ほどゆっくり揺れる．値は見た目で決めた重力（px/秒²）．
const GRAVITY = 2600;
// この波長（px）より長い波は弱める．境界線全体が傾くと，どちらが優勢か読み取れなくなるため．
const LONGEST_WAVE = 230;
const MODE_SPACING = 26;
const MIN_MODE_COUNT = 2;
const MAX_MODE_COUNT = 9;
const SEGMENTS_PER_MODE = 3;

// 波の高さの上限．得票が続いても，揺れが際限なく大きくならないようにする．
const MAX_HEIGHT = 46;
const MAX_HEIGHT_RATIO = 0.13;
// 隣の境界線や端までの隙間が，高さの上限のこの倍率より狭い場合は，狭さに応じて波を抑える．
const ROOM_PER_HEIGHT = 3;
// 山が最も高く重なった場合でも，隙間はその高さのこの倍率を下回らない．
// 2より大きければ，隣り合う境界線が互いに近づく向きに揺れても交差しない．
const ROOM_PER_PEAK = 2.5;

const PUSH_SPEED = 520;
const PUSH_GAIN = 5;
const PUSH_WIDTH = 30;
const MAX_PUSH_WIDTH_RATIO = 0.3;
// 境界線が1px動くごとに，その向きへ加える波の速さ．
const PUSH_PER_TRAVEL = 4;

const SWAY_HEIGHT = 13;
const SWAY_HEIGHT_RATIO = 0.1;
// 揺れ方ごとの本来の速さに対する比率．一致させると共振して大きくなりすぎる．
const SWAY_PACE = 0.55;
const SWAY_PHASE_PER_BOUNDARY = 1.9;

const MAX_PIXEL_RATIO = 2;
// 塗る範囲をCanvasの外まで広げ，端ににじみが出るのを防ぐ．
const OVERSCAN = 1;

export class Tide {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #visibility: IntersectionObserver | undefined;
  readonly #stopReducedMotionWatch: () => void;
  readonly #axis: TideAxis;
  readonly #boundaries: Boundary[] = [];
  readonly #listeners = new Set<TideListener>();
  readonly #completion = new Completion(
    () => this.#boundaries.every(({ position }) => position.isAtRest()),
    // 揺らし続ける設定では波が消えないため，波が消えるのを待たない．
    () =>
      this.#sway === 0 &&
      this.#boundaries.some(({ waves }) => waves.some((wave) => !wave.isAtRest())),
  );
  #colors: readonly string[] = [];
  #sway = 0;
  #modes: WaveMode[] = [];
  /** 勢力が並ぶ向きの長さと，境界線に沿った長さ（px）． */
  #across = 0;
  #along = 0;
  #maxHeight = 0;
  #pixelRatio = 0;
  #elapsedSeconds = 0;
  #isVisible = true;
  #isDisposed = false;

  constructor(container: HTMLElement, { values, axis = "x", ...settings }: TideOptions) {
    const positions = toPositions(values);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，境界線を描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#axis = axis;
    this.#applySettings(settings);
    this.#jumpTo(positions);
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fitContainer());
    // 角の丸い要素では，液体も同じ形に切り取る．
    canvas.style.borderRadius = "inherit";
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#wake());
    if (typeof IntersectionObserver === "function") {
      this.#visibility = new IntersectionObserver((entries) => {
        this.#isVisible = entries.at(-1)?.isIntersecting ?? true;
        this.#resumeSway();
      });
      this.#visibility.observe(container);
    }
    // 作った直後の push も効くよう，大きさの通知を待たずに測っておく．
    this.#fitContainer();
    this.#wake();
  }

  /** 今，表示している割合．動いている間は，目標へ向かう途中の値になる． */
  get shares(): number[] {
    const edges = [...this.#boundaries.map(({ position }) => position.current), 1];
    return edges.map((edge, index) => edge - (edges[index - 1] ?? 0));
  }

  /**
   * 割合を変える．境界線は，動いた向きに波を立てながら新しい位置へ向かう．
   * 勢力の数を変えてもよい．増えた勢力は最後に加わり，幅0から広がる．
   */
  to(values: readonly number[]): void {
    if (this.#isDisposed) {
      return;
    }
    const positions = toPositions(values);
    // 同じ割合を渡されるたびに起こすと，通知の中から呼ばれたときに止まらなくなる．
    if (this.#isHeadingTo(positions)) {
      return;
    }
    this.#completion.begin();
    if (prefersReducedMotion()) {
      this.#jumpTo(positions);
    } else {
      this.#matchCount(positions.length);
      this.#boundaries.forEach((boundary, index) => {
        const { position } = boundary;
        const travel = (positions[index]! - position.target) * this.#across;
        position.target = positions[index]!;
        this.#disturb(boundary, Math.random(), clampMagnitude(travel * PUSH_PER_TRAVEL, PUSH_SPEED));
      });
    }
    this.#wake();
  }

  /** 動きを伴わずに割合を変える． */
  set(values: readonly number[]): void {
    if (this.#isDisposed) {
      return;
    }
    this.#jumpTo(toPositions(values));
    this.#wake();
  }

  /** index 番目の勢力の側から境界線を押し，波を立てる．割合は変わらない． */
  push(index: number, { strength = 1, place = Math.random() }: TidePush = {}): void {
    if (this.#isDisposed) {
      return;
    }
    assertFinite([strength, place], "push の値");
    if (prefersReducedMotion()) {
      return;
    }
    const after = this.#boundaries[index];
    const before = this.#boundaries[index - 1];
    if (after || before) {
      this.#completion.begin(true);
    }
    if (after) {
      this.#disturb(after, place, PUSH_SPEED * strength);
    }
    if (before) {
      this.#disturb(before, place, -PUSH_SPEED * strength);
    }
    this.#wake();
  }

  /** 色や揺らし続ける強さを変える．省いた項目は今の値のまま残る． */
  configure(settings: TideSettings): void {
    if (this.#isDisposed) {
      return;
    }
    this.#applySettings(settings);
    this.#wake();
  }

  /** 動いている間，フレームごとに呼ばれる関数を登録する．戻り値を呼ぶと登録を外す． */
  onUpdate(listener: TideListener): () => void {
    if (this.#isDisposed) {
      return () => {};
    }
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** 境界線を消し，要素のスタイルを元に戻す．以後の指示は無視される． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#stopReducedMotionWatch();
    this.#visibility?.disconnect();
    this.#backdrop.remove();
    this.#listeners.clear();
  }

  #applySettings({ colors, sway }: TideSettings): void {
    this.#colors = colors ?? this.#colors;
    if (sway !== undefined) {
      // NaN を受け付けると，いつまでも静止と判定されずループが止まらなくなる．
      assertFinite([sway], "sway");
      this.#sway = Math.min(Math.max(sway, 0), 1);
    }
  }

  #wake(): void {
    if (!this.#isDisposed) {
      startTask(this.#advance);
    }
  }

  /** 揺らし続ける設定なら，止まっていたループを動かす． */
  #resumeSway(): void {
    if (this.#sway > 0) {
      this.#wake();
    }
  }

  /** 揺らし続ける動きが，今見えるかどうか．大きさが0の間は，揺れ方を計算できない． */
  #canSway(): boolean {
    return this.#isVisible && this.#along > 0 && !prefersReducedMotion();
  }

  /** すでに同じ割合へ向かっているか，着いているかどうか． */
  #isHeadingTo(positions: readonly number[]): boolean {
    const boundaries = this.#boundaries;
    const isSnapping = prefersReducedMotion();
    return (
      boundaries.length === positions.length &&
      boundaries.every(
        ({ position }, index) =>
          position.target === positions[index] &&
          (!isSnapping || position.current === position.target),
      )
    );
  }

  #jumpTo(positions: readonly number[]): void {
    this.#matchCount(positions.length);
    this.#boundaries.forEach(({ position, waves }, index) => {
      position.jumpTo(positions[index]!);
      calmWaves(waves);
    });
  }

  /** 境界線の数をそろえる．増えた境界線は右端（下端）から現れる． */
  #matchCount(count: number): void {
    const boundaries = this.#boundaries;
    boundaries.length = Math.min(boundaries.length, count);
    while (boundaries.length < count) {
      const boundary = { position: new SpringValue(1, POSITION_SPRING), waves: [] };
      matchWaves(boundary, this.#modes);
      boundaries.push(boundary);
    }
  }

  /** 要素の大きさに合わせて，波の揺れ方とCanvasを作り直す． */
  #fitContainer(): void {
    const { clientWidth, clientHeight } = this.#container;
    const isHorizontal = this.#axis === "x";
    const across = isHorizontal ? clientWidth : clientHeight;
    const along = isHorizontal ? clientHeight : clientWidth;
    const isUnchanged = across === this.#across && along === this.#along;
    // 非表示の間は大きさが0になり，波を計算できない．再び表示されると，また呼ばれる．
    if (isUnchanged || across === 0 || along === 0) {
      return;
    }
    this.#across = across;
    this.#along = along;
    this.#maxHeight = Math.min(along * MAX_HEIGHT_RATIO, MAX_HEIGHT);
    this.#modes = createModes(along);
    for (const boundary of this.#boundaries) {
      matchWaves(boundary, this.#modes);
    }
    // Canvasの大きさを変えると中身が消えるため，次のフレームを待たずに描く．
    this.#fitCanvas(readDrawingRatio());
    this.#draw(0);
    this.#resumeSway();
  }

  #fitCanvas(pixelRatio: number): void {
    const isHorizontal = this.#axis === "x";
    const width = isHorizontal ? this.#across : this.#along;
    const height = isHorizontal ? this.#along : this.#across;
    this.#pixelRatio = pixelRatio;
    this.#canvas.width = Math.round(width * pixelRatio);
    this.#canvas.height = Math.round(height * pixelRatio);
    // 上下に並べる場合は座標の縦と横を入れ替え，左右に並べるときと同じ計算で描く．
    if (isHorizontal) {
      this.#context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    } else {
      this.#context.setTransform(0, pixelRatio, pixelRatio, 0, 0, 0);
    }
  }

  /** 境界線の1か所を押す．speed が正なら，後ろの勢力の側へ押し出す． */
  #disturb({ waves }: Boundary, place: number, speed: number): void {
    const modes = this.#modes;
    const width = Math.min(PUSH_WIDTH / this.#along, MAX_PUSH_WIDTH_RATIO);
    // 揺れの大きさ（位置と速度を合わせた振幅）の2乗を，位置の分と速度の分に分けて求める．
    let offsetPart = 0;
    let speedPart = 0;
    waves.forEach((wave, index) => {
      const { angle, omega, weight } = modes[index]!;
      const spread = Math.exp(-((angle * width) ** 2) / 2) * width * PUSH_GAIN;
      wave.velocity += speed * Math.cos(angle * place) * spread * weight;
      offsetPart += wave.current ** 2;
      speedPart += (wave.velocity / omega) ** 2;
    });
    // 上限を超える分は速度だけを縮める．位置を縮めると，境界線が飛んで見える．
    const allowance = Math.max(this.#maxHeight ** 2 - offsetPart, 0);
    if (speedPart > allowance) {
      const scale = Math.sqrt(allowance / speedPart);
      for (const wave of waves) {
        wave.velocity *= scale;
      }
    }
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    this.#elapsedSeconds += deltaSeconds;
    const sway = this.#canSway() ? this.#sway : 0;
    const isReduced = prefersReducedMotion();
    let isMoving = sway > 0;
    this.#boundaries.forEach(({ position, waves }, index) => {
      waves.forEach((wave, order) => {
        wave.target = sway > 0 ? sway * this.#computeSway(index, order) : 0;
      });
      if (isReduced) {
        // 動いている途中で設定が変わった場合も，残りの動きを省く．
        position.jumpTo(position.target);
        calmWaves(waves);
        return;
      }
      isMoving = position.step(deltaSeconds) || isMoving;
      for (const wave of waves) {
        isMoving = wave.step(deltaSeconds) || isMoving;
      }
    });
    startTask(this.#draw, "render");
    if (this.#listeners.size > 0) {
      notifyListeners(this.#listeners, this.shares);
    }
    return isMoving;
  };

  /** 揺らし続けるときの，揺れ方1つ分の目標の高さ． */
  #computeSway(boundaryIndex: number, order: number): number {
    const { omega, weight } = this.#modes[order]!;
    const height = Math.min(SWAY_HEIGHT, this.#along * SWAY_HEIGHT_RATIO);
    // 揺れ方ごとに位相を2乗でずらすと，山が1か所に集まらない．
    const phase = spreadPhase(order, this.#modes.length) + boundaryIndex * SWAY_PHASE_PER_BOUNDARY;
    return (
      ((height * weight) / Math.sqrt(order + 1)) *
      Math.sin(this.#elapsedSeconds * omega * SWAY_PACE + phase)
    );
  }

  readonly #draw: FrameTask = () => {
    if (this.#across <= 0 || this.#along <= 0) {
      return false;
    }
    // 画素の細かさは，別の画面へ移すと変わるため毎回確かめる．
    const pixelRatio = readDrawingRatio();
    if (pixelRatio !== this.#pixelRatio) {
      this.#fitCanvas(pixelRatio);
    }
    const context = this.#context;
    context.clearRect(0, 0, this.#across, this.#along);
    context.fillStyle = this.#getColor(this.#boundaries.length);
    context.fillRect(0, 0, this.#across, this.#along);
    for (let index = this.#boundaries.length - 1; index >= 0; index--) {
      this.#traceRegion(index);
      this.#replaceFill(this.#getColor(index));
    }
    return false;
  };

  #getColor(index: number): string {
    return this.#colors[index % this.#colors.length] ?? "transparent";
  }

  /** 今のパスの内側を消してから塗る．重ね塗りと違い，半透明や透明の色でも後ろの勢力が透けない． */
  #replaceFill(color: string): void {
    const context = this.#context;
    context.globalCompositeOperation = "destination-out";
    context.fillStyle = "#000";
    context.fill();
    // 足し合わせると，境目のにじみが2つの色の中間になり，継ぎ目が見えない．
    context.globalCompositeOperation = "lighter";
    context.fillStyle = color;
    context.fill();
    context.globalCompositeOperation = "source-over";
  }

  /** 先頭の端から index 番目の境界線までを囲むパスを作る． */
  #traceRegion(index: number): void {
    const context = this.#context;
    const { position, waves } = this.#boundaries[index]!;
    const center = position.current * this.#across;
    const calm = this.#computeCalm(index);
    const segmentCount = this.#modes.length * SEGMENTS_PER_MODE;
    const step = this.#along / segmentCount;
    let previousX = 0;
    let previousSlope = 0;
    context.beginPath();
    context.moveTo(-OVERSCAN, 0);
    for (let point = 0; point <= segmentCount; point++) {
      let height = 0;
      let slope = 0;
      for (let order = 0; order < waves.length; order++) {
        const { current } = waves[order]!;
        height += current * this.#modes[order]!.heights[point]!;
        slope += current * this.#modes[order]!.slopes[point]!;
      }
      const x = center + height * calm;
      const y = point * step;
      slope *= calm;
      if (point === 0) {
        context.lineTo(x, y);
      } else {
        // 両端の位置と傾きが分かっているので，1区間を1本のベジェ曲線で正確につなげる．
        context.bezierCurveTo(
          previousX + previousSlope / 3,
          y - (step * 2) / 3,
          x - slope / 3,
          y - step / 3,
          x,
          y,
        );
      }
      previousX = x;
      previousSlope = slope;
    }
    context.lineTo(-OVERSCAN, this.#along);
  }

  /** 端や隣の境界線に近いときに波を抑える倍率．線全体に同じ値を掛けるので，面積は変わらない． */
  #computeCalm(index: number): number {
    const boundaries = this.#boundaries;
    const { position, waves } = boundaries[index]!;
    const before = boundaries[index - 1]?.position.current ?? 0;
    const after = boundaries[index + 1]?.position.current ?? 1;
    const gap = Math.min(position.current - before, after - position.current);
    const room = Math.max(gap, 0) * this.#across;
    // すべての揺れ方の山が1か所に重なったときの高さ．実際の波がこれを超えることはない．
    const peak = waves.reduce((sum, { current }) => sum + Math.abs(current), 0);
    return room / Math.max(room, this.#maxHeight * ROOM_PER_HEIGHT, peak * ROOM_PER_PEAK);
  }
}

/** 波を，揺らし続けているときの高さ（揺らしていなければ0）でその場に静める． */
function calmWaves(waves: readonly SpringValue[]): void {
  for (const wave of waves) {
    wave.jumpTo(wave.target);
  }
}

/** 勢力ごとの量を，境界線の位置（先頭からの割合の合計）に直す． */
function toPositions(values: readonly number[]): number[] {
  assertFinite(values, "割合");
  if (values.length === 0 || values.some((value) => value < 0)) {
    throw new RangeError(`割合には0以上の数値を1つ以上指定してください（受け取った値: ${values}）`);
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  let sum = 0;
  return values.slice(0, -1).map((value, index) => {
    sum += value;
    return total > 0 ? sum / total : (index + 1) / values.length;
  });
}

function assertFinite(values: readonly number[], label: string): void {
  if (!values.every(Number.isFinite)) {
    throw new RangeError(`${label}には有限の数値を指定してください（受け取った値: ${values}）`);
  }
}

function clampMagnitude(value: number, limit: number): number {
  return Math.min(Math.max(value, -limit), limit);
}

function spreadPhase(order: number, count: number): number {
  return (Math.PI * order * order) / count;
}

/** 1px を何画素で描くか．細かすぎる画面では，見た目が変わらない範囲に抑える． */
function readDrawingRatio(): number {
  return Math.min(Math.max(readPixelRatio(), 1), MAX_PIXEL_RATIO);
}

/** 境界線の長さに合う揺れ方を，長い波から順に用意する． */
function createModes(along: number): WaveMode[] {
  const wanted = Math.round(along / MODE_SPACING);
  const modeCount = Math.min(Math.max(wanted, MIN_MODE_COUNT), MAX_MODE_COUNT);
  const segmentCount = modeCount * SEGMENTS_PER_MODE;
  return Array.from({ length: modeCount }, (_, order) => {
    const angle = (order + 1) * Math.PI;
    const omega = Math.sqrt((GRAVITY * angle) / along);
    const waveLength = (2 * along) / (order + 1);
    const sample = (read: (pointAngle: number) => number): Float64Array =>
      Float64Array.from({ length: segmentCount + 1 }, (_, point) =>
        read((angle * point) / segmentCount),
      );
    return {
      angle,
      omega,
      spring: new Spring({ response: (2 * Math.PI) / omega, dampingRatio: WAVE_DECAY / omega }),
      weight: 1 / (1 + (waveLength / LONGEST_WAVE) ** 2),
      heights: sample(Math.cos),
      slopes: sample((pointAngle) => (-Math.sin(pointAngle) * angle) / segmentCount),
    };
  });
}

/** 波の数と速さを揺れ方に合わせる．今の揺れはそのまま引き継ぐ． */
function matchWaves({ waves }: Boundary, modes: readonly WaveMode[]): void {
  waves.length = Math.min(waves.length, modes.length);
  modes.forEach(({ spring }, order) => {
    const wave = (waves[order] ??= new SpringValue(0, WAVE_REST));
    wave.setSpring(spring);
  });
}

/** container の背面に，勢力の割合と液体の境界線を描く． */
export function createTide(container: HTMLElement, options: TideOptions): Tide {
  return new Tide(container, options);
}
