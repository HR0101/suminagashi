// 格子の値から液体の輪郭を取り出し，なめらかな曲線としてパスに書き出す．
// 粗い格子でも形が崩れないよう，交点は元の式で補正し，接線も元の式から求める．

import {
  FAR_DISTANCE,
  fillField,
  sampleField,
  type FieldGrid,
  type FieldSample,
  type FluidScene,
} from "./field.js";

/** パスの書き出し先．CanvasRenderingContext2D と Path2D がこの形を満たす． */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(
    control1X: number,
    control1Y: number,
    control2X: number,
    control2Y: number,
    x: number,
    y: number,
  ): void;
  closePath(): void;
}

/** 輪郭を求める範囲（Canvas座標，px）． */
export interface ContourBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const INITIAL_CAPACITY = 512;
const CAPACITY_GROWTH = 2;
const NO_VERTEX = -1;
const REACH_CELLS = 2;
const MAX_REFINE_STEPS = 4;
const REFINE_TOLERANCE_PX = 0.02;
const MIN_GRADIENT = 1e-3;
const MIN_CHORD_PX = 1e-3;
// 接線と弦のなす角の余弦がこれを超えたら，直線とみなす（約0.5度）．
const STRAIGHT_COSINE = 0.99996;
// 1本の曲線にまとめる頂点の最大数と，まとめたときに許すずれ．
// 曲線の本数を減らすほど，Canvasに渡したあとの描画が軽くなる．
const MAX_SPAN = 16;
const MERGE_TOLERANCE_PX = 0.05;
// まとめる区間の曲がりを，弦に対しておよそ45度までに抑える．
const MAX_MERGE_TURN_COSINE = 0.7;
// 接線と弦のなす角の余弦がこれを下回る線分は，中央のずれを調べ，必要なら分割する（約10度）．
const CHECK_COSINE = 0.985;
const SPLIT_TOLERANCE_PX = 0.05;
const MAX_SPLIT_DEPTH = 3;
// 3次ベジェ曲線の中央に対する，制御点の重み．
const CURVE_MIDDLE_WEIGHT = 3 / 8;
// 中央から輪郭を探すときの歩幅（弦の長さに対する比率）と，探す回数，絞り込む回数．
const SEARCH_STEP_RATIO = 0.25;
const MAX_SEARCH_STEPS = 6;
const BISECTION_STEPS = 7;

// 格子のマスの四隅のうち，内側にあるものを表すビット．
const TOP_LEFT = 1;
const TOP_RIGHT = 2;
const BOTTOM_RIGHT = 4;
const BOTTOM_LEFT = 8;
const ALL_INSIDE = TOP_LEFT | TOP_RIGHT | BOTTOM_RIGHT | BOTTOM_LEFT;
// 対角の2点だけが内側にあるマスは，つながり方が2通りある．
const DIAGONAL = TOP_LEFT | BOTTOM_RIGHT;
const ANTI_DIAGONAL = TOP_RIGHT | BOTTOM_LEFT;
const OPPOSITE_CORNER_SHIFT = 2;

// 内側にある隅の組み合わせごとに，線分の始まりと終わりの辺を引く表（0上，1右，2下，3左）．
// 進行方向に対する内側の向きは，どのマスでもそろえてある．対角のマスの欄は使わない．
const LINK_FROM = [0, 3, 0, 3, 1, 0, 0, 3, 2, 2, 0, 2, 1, 1, 0];
const LINK_TO = [0, 0, 1, 1, 2, 0, 2, 2, 3, 0, 0, 1, 3, 0, 3];

// 作業用の領域．処理は途中で中断されないため，すべての描画面で使い回し，毎フレームの確保を避ける．
let field = new Float32Array(0);
let edgeAbove = new Int32Array(0);
let vertexX = new Float32Array(INITIAL_CAPACITY);
let vertexY = new Float32Array(INITIAL_CAPACITY);
let tangentX = new Float32Array(INITIAL_CAPACITY);
let tangentY = new Float32Array(INITIAL_CAPACITY);
let nextVertex = new Int32Array(INITIAL_CAPACITY);
let loopOrder = new Int32Array(INITIAL_CAPACITY + 1);
let vertexCount = 0;
let reach = 0;
let scene: FluidScene;
let sink: PathSink;
const sample: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
const grid: FieldGrid = { columns: 0, rows: 0, originX: 0, originY: 0, cellSize: 1 };
/** マスの上，右，下，左の辺にある頂点の番号． */
const cellEdges = new Int32Array(4);

/** 図形全体の輪郭を output に書き出す． */
export function traceContour(
  target: FluidScene,
  cellSize: number,
  bounds: ContourBounds,
  output: PathSink,
): void {
  if (
    !Number.isFinite(cellSize) ||
    cellSize <= 0 ||
    !Number.isFinite(bounds.left) ||
    !Number.isFinite(bounds.top) ||
    !Number.isFinite(bounds.right) ||
    !Number.isFinite(bounds.bottom) ||
    bounds.right <= bounds.left ||
    bounds.bottom <= bounds.top
  ) {
    return;
  }
  scene = target;
  sink = output;
  vertexCount = 0;
  // 格子のマスの中で輪郭に影響しうる距離．これより遠い図形は計算を省ける．
  reach = scene.blendRange + cellSize * REACH_CELLS;
  prepareGrid(bounds, cellSize);
  fillField(field, grid, scene);
  closeBorder();
  connectCells();
  emitLoops();
}

function prepareGrid(bounds: ContourBounds, cellSize: number): void {
  // 格子を絶対座標にそろえ，図形が動いても格子自体が動かないようにする．
  const firstColumn = Math.floor(bounds.left / cellSize) - 1;
  const firstRow = Math.floor(bounds.top / cellSize) - 1;
  grid.cellSize = cellSize;
  grid.originX = firstColumn * cellSize;
  grid.originY = firstRow * cellSize;
  grid.columns = Math.ceil(bounds.right / cellSize) + 2 - firstColumn;
  grid.rows = Math.ceil(bounds.bottom / cellSize) + 2 - firstRow;

  const nodeCount = grid.columns * grid.rows;
  if (field.length < nodeCount) {
    field = new Float32Array(nodeCount * CAPACITY_GROWTH);
  }
  if (edgeAbove.length < grid.columns) {
    edgeAbove = new Int32Array(grid.columns * CAPACITY_GROWTH);
  }
}

/** 外周を必ず外側にして，輪郭が途中で途切れないようにする． */
function closeBorder(): void {
  const { columns, rows } = grid;
  const lastRowStart = (rows - 1) * columns;
  field.fill(FAR_DISTANCE, 0, columns);
  field.fill(FAR_DISTANCE, lastRowStart, lastRowStart + columns);
  for (let index = 0; index <= lastRowStart; index += columns) {
    field[index] = FAR_DISTANCE;
    field[index + columns - 1] = FAR_DISTANCE;
  }
}

/** 各マスを通る線分を求め，頂点どうしを「次の頂点」でつなぐ． */
function connectCells(): void {
  const { columns, rows, originX, originY, cellSize } = grid;
  const values = field;
  for (let row = 0; row < rows - 1; row++) {
    const upperStart = row * columns;
    const lowerStart = upperStart + columns;
    const y = originY + row * cellSize;
    let topLeft = values[upperStart]!;
    let bottomLeft = values[lowerStart]!;
    let leftEdge = NO_VERTEX;

    for (let column = 0; column < columns - 1; column++) {
      const topRight = values[upperStart + column + 1]!;
      const bottomRight = values[lowerStart + column + 1]!;
      const mask =
        (topLeft < 0 ? TOP_LEFT : 0) |
        (topRight < 0 ? TOP_RIGHT : 0) |
        (bottomRight < 0 ? BOTTOM_RIGHT : 0) |
        (bottomLeft < 0 ? BOTTOM_LEFT : 0);

      if (mask !== 0 && mask !== ALL_INSIDE) {
        const x = originX + column * cellSize;
        let rightEdge = NO_VERTEX;
        let bottomEdge = NO_VERTEX;
        if (topRight < 0 !== bottomRight < 0) {
          rightEdge = addVertex(x + cellSize, y, 0, 1, topRight, bottomRight);
        }
        if (bottomLeft < 0 !== bottomRight < 0) {
          bottomEdge = addVertex(x, y + cellSize, 1, 0, bottomLeft, bottomRight);
        }
        cellEdges[0] = edgeAbove[column]!;
        cellEdges[1] = rightEdge;
        cellEdges[2] = bottomEdge;
        cellEdges[3] = leftEdge;
        linkCell(mask, x, y);
        edgeAbove[column] = bottomEdge;
        leftEdge = rightEdge;
      }
      topLeft = topRight;
      bottomLeft = bottomRight;
    }
  }
}

/** マスの形に応じて線分を張る． */
function linkCell(mask: number, x: number, y: number): void {
  if (mask !== DIAGONAL && mask !== ANTI_DIAGONAL) {
    linkEdges(mask);
    return;
  }
  // 対角のマスは，角が1つだけ違うマス2つに分けて考える．
  // 中央が内側なら外側の隅を，外側なら内側の隅を，1つずつ切り離す．
  const half = grid.cellSize / 2;
  sampleField(scene, x + half, y + half, reach, sample);
  const isCenterInside = sample.distance < 0;
  const corner = isCenterInside === (mask === DIAGONAL) ? TOP_RIGHT : TOP_LEFT;
  const base = isCenterInside ? mask : 0;
  linkEdges(base | corner);
  linkEdges(base | (corner << OPPOSITE_CORNER_SHIFT));
}

function linkEdges(mask: number): void {
  nextVertex[cellEdges[LINK_FROM[mask]!]!] = cellEdges[LINK_TO[mask]!]!;
}

/** 格子の辺と輪郭の交点を求める．辺の向きは (directionX, directionY)． */
function addVertex(
  startX: number,
  startY: number,
  directionX: number,
  directionY: number,
  startValue: number,
  endValue: number,
): number {
  const index = vertexCount++;
  if (index >= vertexX.length) {
    growVertices();
  }
  const isStartInside = startValue < 0;
  let low = 0;
  let high = grid.cellSize;
  let along = (high * startValue) / (startValue - endValue);
  for (let step = 0; ; step++) {
    sampleField(scene, startX + directionX * along, startY + directionY * along, reach, sample);
    if (Math.abs(sample.distance) < REFINE_TOLERANCE_PX || step === MAX_REFINE_STEPS) {
      break;
    }
    // 交点を挟む区間を狭めながらニュートン法で近づける．区間を出る場合は中央を試す．
    if (sample.distance < 0 === isStartInside) {
      low = along;
    } else {
      high = along;
    }
    const slope = sample.gradientX * directionX + sample.gradientY * directionY;
    const proposal = along - sample.distance / slope;
    along = proposal > low && proposal < high ? proposal : (low + high) / 2;
  }

  vertexX[index] = startX + directionX * along;
  vertexY[index] = startY + directionY * along;
  const scale = getTangentScale();
  tangentX[index] = sample.gradientY * scale;
  tangentY[index] = -sample.gradientX * scale;
  nextVertex[index] = NO_VERTEX;
  return index;
}

/** 直前に求めた勾配を長さ1の接線にする倍率．向きが決まらない点では0にして，直線で結ばせる． */
function getTangentScale(): number {
  const length = measureGradient();
  return length > MIN_GRADIENT ? 1 / length : 0;
}

function measureGradient(): number {
  const { gradientX, gradientY } = sample;
  return Math.sqrt(gradientX * gradientX + gradientY * gradientY);
}

function growVertices(): void {
  const capacity = vertexX.length * CAPACITY_GROWTH;
  const copy = (source: Float32Array): Float32Array<ArrayBuffer> => {
    const grown = new Float32Array(capacity);
    grown.set(source);
    return grown;
  };
  vertexX = copy(vertexX);
  vertexY = copy(vertexY);
  tangentX = copy(tangentX);
  tangentY = copy(tangentY);
  const grownNext = new Int32Array(capacity);
  grownNext.set(nextVertex);
  nextVertex = grownNext;
  // 並び順は輪郭を書き出すときに初めて使うため，中身を写す必要はない．
  loopOrder = new Int32Array(capacity + 1);
}

/** つながった頂点を一周ずつたどり，閉じたパスとして書き出す． */
function emitLoops(): void {
  for (let start = 0; start < vertexCount; start++) {
    if (nextVertex[start] === NO_VERTEX) {
      continue;
    }
    let segmentCount = 0;
    loopOrder[0] = start;
    let current = start;
    while (nextVertex[current] !== NO_VERTEX && segmentCount < vertexCount) {
      const following = nextVertex[current]!;
      // たどった頂点は印を消し，同じ輪郭を二度書き出さないようにする．
      nextVertex[current] = NO_VERTEX;
      loopOrder[++segmentCount] = following;
      current = following;
    }

    sink.moveTo(vertexX[start]!, vertexY[start]!);
    let position = 0;
    while (position < segmentCount) {
      let span = MAX_SPAN;
      while (span > 1 && (position + span > segmentCount || !canMerge(position, span))) {
        span /= 2;
      }
      const from = loopOrder[position]!;
      position += span;
      const to = loopOrder[position]!;
      emitCurve(
        vertexX[from]!,
        vertexY[from]!,
        tangentX[from]!,
        tangentY[from]!,
        vertexX[to]!,
        vertexY[to]!,
        tangentX[to]!,
        tangentY[to]!,
        MAX_SPLIT_DEPTH,
      );
    }
    sink.closePath();
  }
}

/** position から span 個先までを1本の曲線にしても，途中の頂点から外れないかを調べる． */
function canMerge(position: number, span: number): boolean {
  const from = loopOrder[position]!;
  const to = loopOrder[position + span]!;
  const fromX = vertexX[from]!;
  const fromY = vertexY[from]!;
  const chordX = vertexX[to]! - fromX;
  const chordY = vertexY[to]! - fromY;
  const chord = Math.sqrt(chordX * chordX + chordY * chordY);
  if (chord < MIN_CHORD_PX) {
    return false;
  }
  // 弦の向きを横軸にとり，曲線と頂点の高さを比べる．
  const unitX = chordX / chord;
  const unitY = chordY / chord;
  const startCosine = tangentX[from]! * unitX + tangentY[from]! * unitY;
  const endCosine = tangentX[to]! * unitX + tangentY[to]! * unitY;
  if (startCosine < MAX_MERGE_TURN_COSINE || endCosine < MAX_MERGE_TURN_COSINE) {
    return false;
  }
  const startSine = tangentY[from]! * unitX - tangentX[from]! * unitY;
  const endSine = tangentY[to]! * unitX - tangentX[to]! * unitY;
  const handle = computeHandle(chord, startCosine * endCosine + startSine * endSine);
  const control1Along = startCosine * handle;
  const control1Across = startSine * handle;
  const control2Along = chord - endCosine * handle;
  const control2Across = -endSine * handle;

  for (let offset = 1; offset < span; offset++) {
    const vertex = loopOrder[position + offset]!;
    const relativeX = vertexX[vertex]! - fromX;
    const relativeY = vertexY[vertex]! - fromY;
    const along = relativeX * unitX + relativeY * unitY;
    const across = relativeY * unitX - relativeX * unitY;
    let t = along / chord;
    // 横方向の位置が頂点と合うよう，媒介変数を1回だけ補正する．
    let u = 1 - t;
    const error =
      3 * u * u * t * control1Along + 3 * u * t * t * control2Along + t * t * t * chord - along;
    t = Math.min(Math.max(t - error / chord, 0), 1);
    u = 1 - t;
    const curveAcross = 3 * u * u * t * control1Across + 3 * u * t * t * control2Across;
    if (Math.abs(curveAcross - across) > MERGE_TOLERANCE_PX) {
      return false;
    }
  }
  return true;
}

/** 2点を両端の接線に沿った曲線で結ぶ．急に曲がる場所では，輪郭上の点を足して分割する． */
function emitCurve(
  fromX: number,
  fromY: number,
  startX: number,
  startY: number,
  toX: number,
  toY: number,
  endX: number,
  endY: number,
  depth: number,
): void {
  const chordX = toX - fromX;
  const chordY = toY - fromY;
  const chord = Math.sqrt(chordX * chordX + chordY * chordY);
  if (chord < MIN_CHORD_PX) {
    return;
  }
  const unitX = chordX / chord;
  const unitY = chordY / chord;
  const sharpness = Math.min(startX * unitX + startY * unitY, endX * unitX + endY * unitY);
  // 接線が弦と直角以上に開くと曲線では結べないため，分割できなければ直線にする．
  const isUnreliable = sharpness <= 0;
  const handle = isUnreliable ? 0 : computeHandle(chord, startX * endX + startY * endY);

  if (sharpness < CHECK_COSINE && depth > 0) {
    const middleX = (fromX + toX) / 2 + CURVE_MIDDLE_WEIGHT * handle * (startX - endX);
    const middleY = (fromY + toY) / 2 + CURVE_MIDDLE_WEIGHT * handle * (startY - endY);
    sampleField(scene, middleX, middleY, reach, sample);
    const isOff =
      Math.abs(sample.distance) > SPLIT_TOLERANCE_PX * Math.max(measureGradient(), MIN_GRADIENT);
    if (isUnreliable || isOff) {
      const stepX = unitY * chord * SEARCH_STEP_RATIO;
      const stepY = -unitX * chord * SEARCH_STEP_RATIO;
      const steps = findContour(middleX, middleY, stepX, stepY);
      if (steps !== 0) {
        const x = middleX + stepX * steps;
        const y = middleY + stepY * steps;
        sampleField(scene, x, y, reach, sample);
        const scale = getTangentScale();
        const splitX = sample.gradientY * scale;
        const splitY = -sample.gradientX * scale;
        emitCurve(fromX, fromY, startX, startY, x, y, splitX, splitY, depth - 1);
        emitCurve(x, y, splitX, splitY, toX, toY, endX, endY, depth - 1);
        return;
      }
    }
  }
  if (isUnreliable || sharpness > STRAIGHT_COSINE) {
    sink.lineTo(toX, toY);
  } else {
    sink.bezierCurveTo(
      fromX + startX * handle,
      fromY + startY * handle,
      toX - endX * handle,
      toY - endY * handle,
      toX,
      toY,
    );
  }
}

/**
 * (x, y) から法線に沿って最も近い輪郭を探し，そこまでの歩数を返す．見つからなければ0を返す．
 * (stepX, stepY) は液体の内側へ向かう1歩．直前の sample が (x, y) の値であることを前提とする．
 */
function findContour(x: number, y: number, stepX: number, stepY: number): number {
  const isOutside = sample.distance >= 0;
  const direction = isOutside ? 1 : -1;
  let low = 0;
  let high = 0;
  do {
    low = high;
    high += direction;
    if (Math.abs(high) > MAX_SEARCH_STEPS) {
      return 0;
    }
    sampleField(scene, x + stepX * high, y + stepY * high, reach, sample);
  } while (sample.distance >= 0 === isOutside);

  for (let step = 0; step < BISECTION_STEPS; step++) {
    const middle = (low + high) / 2;
    sampleField(scene, x + stepX * middle, y + stepY * middle, reach, sample);
    if (sample.distance >= 0 === isOutside) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return high;
}

/** 両端の接線がなす角から，円弧を最もよく近似する制御点までの距離を求める． */
function computeHandle(chord: number, turnCosine: number): number {
  const halfTurnCosine = Math.sqrt((1 + Math.min(Math.max(turnCosine, -1), 1)) / 2);
  return (2 * chord) / (3 * (1 + halfTurnCosine));
}
