// 液体の形を「輪郭までの符号付き距離」で表し，なめらかな最小値で混ぜ合わせる．
// 値が負なら液体の内側，0なら輪郭，正なら外側になる．

/** 液体の本体になる角丸の四角形．半径を辺の半分にすると円やカプセル形になる． */
export interface FluidShape {
  centerX: number;
  centerY: number;
  halfWidth: number;
  halfHeight: number;
  radius: number;
  /** ほかの図形との混ざりやすさ．0なら混ざらず，1なら最大限に混ざる． */
  blend: number;
  /** 同じグループ同士を自動結合するための識別子．未指定時は未指定同士が結合される． */
  group?: string | number | undefined;
}

/** 本体から伸びる液体の糸．両端の太さが違う丸い棒で表す． */
export interface FluidStrand {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  startRadius: number;
  endRadius: number;
  blend: number;
  /** 以下は prepareStrand が求める値．点ごとの計算で繰り返さないために持つ． */
  length: number;
  unitX: number;
  unitY: number;
  /** 側面の傾きの正弦と余弦． */
  slope: number;
  cosine: number;
}

/** 1回の描画で扱う液体の全体． */
export interface FluidScene {
  shapes: FluidShape[];
  /** 使い回すため，先頭から strandCount 本だけが有効． */
  strands: FluidStrand[];
  strandCount: number;
  /** 混ぜ合わせる幅（px）．輪郭どうしの間隔がこの1/3を下回るとつながる． */
  blendRange: number;
}

/** 1点での距離と，距離が最も増える向き． */
export interface FieldSample {
  distance: number;
  gradientX: number;
  gradientY: number;
}

/** 格子の配置．原点はCanvas座標（px）で表す． */
export interface FieldGrid {
  columns: number;
  rows: number;
  originX: number;
  originY: number;
  cellSize: number;
}

/** どの図形からも遠い点に入れる値． */
export const FAR_DISTANCE = 1e6;

// 2つの距離が等しい点で，3次のなめらかな最小値は幅の1/6だけ小さくなる．
// 2次式と違って曲率も連続するため，つなぎ目が角張って見えない．
const BLEND_DEPTH_RATIO = 1 / 6;

const scratch: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };

export function createStrand(): FluidStrand {
  return {
    startX: 0,
    startY: 0,
    endX: 0,
    endY: 0,
    startRadius: 0,
    endRadius: 0,
    blend: 0,
    length: 0,
    unitX: 1,
    unitY: 0,
    slope: 0,
    cosine: 1,
  };
}

/** 両端の位置と太さを決めたあとに呼び，計算に使う値をそろえる． */
export function prepareStrand(strand: FluidStrand): void {
  const axisX = strand.endX - strand.startX;
  const axisY = strand.endY - strand.startY;
  const length = Math.sqrt(axisX * axisX + axisY * axisY);
  if (length > 0 && Number.isFinite(length)) {
    strand.length = length;
    strand.unitX = axisX / length;
    strand.unitY = axisY / length;
    // 側面は両端の円の共通接線になる．片方の円がもう片方を含む場合は1以上になる．
    strand.slope = (strand.startRadius - strand.endRadius) / length;
    strand.cosine = Math.sqrt(Math.max(1 - strand.slope * strand.slope, 0));
  } else {
    strand.length = 0;
    strand.slope = 0;
    strand.cosine = 1;
  }
}

export function clampRadius(shape: FluidShape): number {
  return Math.max(0, Math.min(shape.radius, shape.halfWidth, shape.halfHeight));
}

export function clampBlend(blend: number): number {
  return Number.isFinite(blend) ? Math.min(Math.max(blend, 0), 1) : 0;
}

/** 格子の各点に距離を書き込む．図形ごとに影響が届く範囲だけを計算する． */
export function fillField(field: Float32Array, grid: FieldGrid, scene: FluidScene): void {
  field.fill(FAR_DISTANCE, 0, grid.columns * grid.rows);
  for (const shape of scene.shapes) {
    addShapeToField(field, grid, shape, scene.blendRange * clampBlend(shape.blend));
  }
  for (let index = 0; index < scene.strandCount; index++) {
    const strand = scene.strands[index]!;
    addStrandToField(field, grid, strand, scene.blendRange * clampBlend(strand.blend));
  }
}

function addShapeToField(
  field: Float32Array,
  grid: FieldGrid,
  shape: FluidShape,
  range: number,
): void {
  if (
    !Number.isFinite(shape.centerX) ||
    !Number.isFinite(shape.centerY) ||
    !Number.isFinite(shape.halfWidth) ||
    !Number.isFinite(shape.halfHeight) ||
    !Number.isFinite(shape.radius)
  ) {
    return;
  }
  const { columns, rows, originX, originY, cellSize } = grid;
  const reach = range + cellSize * Math.SQRT2;
  const radius = clampRadius(shape);
  const innerWidth = shape.halfWidth - radius;
  const innerHeight = shape.halfHeight - radius;
  const left = shape.centerX - shape.halfWidth - reach;
  const right = shape.centerX + shape.halfWidth + reach;
  const top = shape.centerY - shape.halfHeight - reach;
  const bottom = shape.centerY + shape.halfHeight + reach;
  const firstColumn = Math.max(0, Math.ceil((left - originX) / cellSize));
  const lastColumn = Math.min(columns - 1, Math.floor((right - originX) / cellSize));
  const firstRow = Math.max(0, Math.ceil((top - originY) / cellSize));
  const lastRow = Math.min(rows - 1, Math.floor((bottom - originY) / cellSize));

  for (let row = firstRow; row <= lastRow; row++) {
    const outsideY = Math.abs(originY + row * cellSize - shape.centerY) - innerHeight;
    const rowStart = row * columns;
    for (let column = firstColumn; column <= lastColumn; column++) {
      const outsideX = Math.abs(originX + column * cellSize - shape.centerX) - innerWidth;
      const distance =
        outsideX > 0 && outsideY > 0
          ? Math.sqrt(outsideX * outsideX + outsideY * outsideY) - radius
          : Math.max(outsideX, outsideY) - radius;
      const index = rowStart + column;
      field[index] = blendDistance(field[index]!, distance, range);
    }
  }
}

function addStrandToField(
  field: Float32Array,
  grid: FieldGrid,
  strand: FluidStrand,
  range: number,
): void {
  if (
    !Number.isFinite(strand.startX) ||
    !Number.isFinite(strand.startY) ||
    !Number.isFinite(strand.endX) ||
    !Number.isFinite(strand.endY) ||
    !Number.isFinite(strand.startRadius) ||
    !Number.isFinite(strand.endRadius)
  ) {
    return;
  }
  const { columns, rows, originX, originY, cellSize } = grid;
  const reach = Math.max(strand.startRadius, strand.endRadius) + range + cellSize * Math.SQRT2;
  const left = Math.min(strand.startX, strand.endX) - reach;
  const right = Math.max(strand.startX, strand.endX) + reach;
  const top = Math.min(strand.startY, strand.endY) - reach;
  const bottom = Math.max(strand.startY, strand.endY) + reach;
  const firstColumn = Math.max(0, Math.ceil((left - originX) / cellSize));
  const lastColumn = Math.min(columns - 1, Math.floor((right - originX) / cellSize));
  const firstRow = Math.max(0, Math.ceil((top - originY) / cellSize));
  const lastRow = Math.min(rows - 1, Math.floor((bottom - originY) / cellSize));

  for (let row = firstRow; row <= lastRow; row++) {
    const y = originY + row * cellSize;
    const rowStart = row * columns;
    for (let column = firstColumn; column <= lastColumn; column++) {
      const distance = strandDistance(strand, originX + column * cellSize, y);
      const index = rowStart + column;
      field[index] = blendDistance(field[index]!, distance, range);
    }
  }
}

/** 勾配計算を省いた糸の符号付き距離．格子塗りつぶしの高速化に使う． */
function strandDistance(strand: FluidStrand, x: number, y: number): number {
  const { startX, startY, endX, endY, startRadius, endRadius } = strand;
  const { length, unitX, unitY, slope, cosine } = strand;
  if (length <= Math.abs(startRadius - endRadius)) {
    const centerX = startRadius >= endRadius ? startX : endX;
    const centerY = startRadius >= endRadius ? startY : endY;
    const radius = startRadius >= endRadius ? startRadius : endRadius;
    return Math.hypot(x - centerX, y - centerY) - radius;
  }
  const relativeX = x - startX;
  const relativeY = y - startY;
  const along = relativeX * unitX + relativeY * unitY;
  const across = Math.abs(relativeY * unitX - relativeX * unitY);
  const position = along * cosine - across * slope;
  if (position < 0) {
    return Math.hypot(relativeX, relativeY) - startRadius;
  }
  if (position > cosine * length) {
    return Math.hypot(x - endX, y - endY) - endRadius;
  }
  return across * cosine + along * slope - startRadius;
}

/** 2つの距離をなめらかにつなぐ．差が range 以上なら小さい方をそのまま返す． */
function blendDistance(previous: number, distance: number, range: number): number {
  const nearest = previous < distance ? previous : distance;
  const closeness = range - Math.abs(previous - distance);
  if (closeness <= 0) {
    return nearest;
  }
  const ratio = closeness / range;
  return nearest - ratio * ratio * ratio * range * BLEND_DEPTH_RATIO;
}

/**
 * 任意の1点で，格子を介さずに距離と勾配を求める．
 * reach より遠いことが明らかな図形は省く．輪郭の近くでは結果がほぼ変わらない．
 */
export function sampleField(
  scene: FluidScene,
  x: number,
  y: number,
  reach: number,
  out: FieldSample,
): void {
  out.distance = FAR_DISTANCE;
  out.gradientX = 0;
  out.gradientY = 0;
  for (const shape of scene.shapes) {
    if (
      !Number.isFinite(shape.centerX) ||
      !Number.isFinite(shape.centerY) ||
      !Number.isFinite(shape.halfWidth) ||
      !Number.isFinite(shape.halfHeight) ||
      !Number.isFinite(shape.radius) ||
      Math.abs(x - shape.centerX) > shape.halfWidth + reach ||
      Math.abs(y - shape.centerY) > shape.halfHeight + reach
    ) {
      continue;
    }
    sampleShape(shape, x, y, scratch);
    blendSample(out, scratch, scene.blendRange * clampBlend(shape.blend));
  }
  for (let index = 0; index < scene.strandCount; index++) {
    const strand = scene.strands[index]!;
    if (
      !Number.isFinite(strand.startX) ||
      !Number.isFinite(strand.startY) ||
      !Number.isFinite(strand.endX) ||
      !Number.isFinite(strand.endY) ||
      !Number.isFinite(strand.startRadius) ||
      !Number.isFinite(strand.endRadius) ||
      isFarFromStrand(strand, x, y, reach)
    ) {
      continue;
    }
    sampleStrand(strand, x, y, scratch);
    blendSample(out, scratch, scene.blendRange * clampBlend(strand.blend));
  }
}

function isFarFromStrand(strand: FluidStrand, x: number, y: number, reach: number): boolean {
  const { startX, startY, endX, endY } = strand;
  const margin = reach + Math.max(strand.startRadius, strand.endRadius);
  return (
    (x < startX - margin && x < endX - margin) ||
    (x > startX + margin && x > endX + margin) ||
    (y < startY - margin && y < endY - margin) ||
    (y > startY + margin && y > endY + margin)
  );
}

function blendSample(total: FieldSample, added: FieldSample, range: number): void {
  const closeness = range - Math.abs(total.distance - added.distance);
  const ratio = closeness > 0 ? closeness / range : 0;
  const isCloser = added.distance <= total.distance;
  // 3次のなめらかな最小値を微分すると，遠い方の勾配が ratio² / 2 の重みで混ざる．
  const farWeight = (ratio * ratio) / 2;
  const addedWeight = isCloser ? 1 - farWeight : farWeight;
  total.gradientX += (added.gradientX - total.gradientX) * addedWeight;
  total.gradientY += (added.gradientY - total.gradientY) * addedWeight;
  const nearest = isCloser ? added.distance : total.distance;
  total.distance = nearest - ratio * ratio * ratio * range * BLEND_DEPTH_RATIO;
}

function sampleShape(shape: FluidShape, x: number, y: number, out: FieldSample): void {
  const radius = clampRadius(shape);
  const relativeX = x - shape.centerX;
  const relativeY = y - shape.centerY;
  const signX = relativeX < 0 ? -1 : 1;
  const signY = relativeY < 0 ? -1 : 1;
  const outsideX = Math.abs(relativeX) - (shape.halfWidth - radius);
  const outsideY = Math.abs(relativeY) - (shape.halfHeight - radius);

  if (outsideX > 0 && outsideY > 0) {
    const length = Math.sqrt(outsideX * outsideX + outsideY * outsideY);
    out.distance = length - radius;
    out.gradientX = (signX * outsideX) / length;
    out.gradientY = (signY * outsideY) / length;
  } else if (outsideX > outsideY) {
    out.distance = outsideX - radius;
    out.gradientX = signX;
    out.gradientY = 0;
  } else {
    out.distance = outsideY - radius;
    out.gradientX = 0;
    out.gradientY = signY;
  }
}

function sampleStrand(strand: FluidStrand, x: number, y: number, out: FieldSample): void {
  const { startX, startY, endX, endY, startRadius, endRadius } = strand;
  const { length, unitX, unitY, slope, cosine } = strand;
  // 片方の円がもう片方を含む場合は，大きい方の円だけが見える．
  if (length <= Math.abs(startRadius - endRadius)) {
    if (startRadius >= endRadius) {
      sampleCircle(startX, startY, startRadius, x, y, out);
    } else {
      sampleCircle(endX, endY, endRadius, x, y, out);
    }
    return;
  }

  const relativeX = x - startX;
  const relativeY = y - startY;
  const along = relativeX * unitX + relativeY * unitY;
  const signedAcross = relativeY * unitX - relativeX * unitY;
  const side = signedAcross < 0 ? -1 : 1;
  const across = Math.abs(signedAcross);
  const position = along * cosine - across * slope;
  if (position < 0) {
    sampleCircle(startX, startY, startRadius, x, y, out);
  } else if (position > cosine * length) {
    sampleCircle(endX, endY, endRadius, x, y, out);
  } else {
    out.distance = across * cosine + along * slope - startRadius;
    out.gradientX = -unitY * side * cosine + unitX * slope;
    out.gradientY = unitX * side * cosine + unitY * slope;
  }
}

function sampleCircle(
  centerX: number,
  centerY: number,
  radius: number,
  x: number,
  y: number,
  out: FieldSample,
): void {
  const relativeX = x - centerX;
  const relativeY = y - centerY;
  const length = Math.sqrt(relativeX * relativeX + relativeY * relativeY);
  out.distance = length - radius;
  out.gradientX = length > 0 ? relativeX / length : 0;
  out.gradientY = length > 0 ? relativeY / length : 0;
}
