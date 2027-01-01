// 融合とコアのAPIを確かめるデモ．背景は液体が描き，文字は通常のDOMのまま重なる．
import {
  animate,
  enableDrag,
  isLoopRunning,
  type DragPoint,
  type DragRelease,
  type SpringConfig,
} from "../src/core/index.js";
import { createFluid } from "../src/fluid/index.js";
import { createFlow } from "../src/flow/index.js";
import { createRipple } from "../src/ripple/index.js";
import { createTide } from "../src/tide/index.js";
import { createVeil } from "../src/veil/index.js";

const DROP_SPRING: SpringConfig = { response: 0.5, dampingRatio: 0.7 };
const MENU_SPRING: SpringConfig = { response: 0.46, dampingRatio: 0.68 };
const DETACHED_OFFSET = { x: 20, y: 130 };
// 丸いボタンを離した先が，カードの脇からこの距離（px）以内なら吸い付く．
const MAGNET_DISTANCE = 90;
const MENU_RADIUS = 128;
const MENU_START_ANGLE = Math.PI * 1.1;
const MENU_ANGLE_STEP = Math.PI * 0.267;
const CLOSED_ITEM_SCALE = 0.35;
const COST_SMOOTHING = 0.1;

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`#${id} が見つかりません`);
  }
  return element as T;
}

const stage = getElement("stage");
const menuButton = getElement("menu");
const distanceInput = getElement<HTMLInputElement>("distance");
const stretchInput = getElement<HTMLInputElement>("stretch");
const cellSizeInput = getElement<HTMLInputElement>("cellSize");
const costOutput = getElement("cost");
const loopOutput = getElement("loop");

const card = animate(getElement("card"), DROP_SPRING);
const ball = animate(getElement("ball"), DROP_SPRING);
const items = [...document.querySelectorAll<HTMLElement>(".item")].map((element) =>
  animate(element, MENU_SPRING),
);
/** 吸い付く位置の計算に使う配置．表示領域の大きさが変わったときだけ読み取る． */
const layout = { stageWidth: 0, stageHeight: 0, cardX: 0, ballX: 0, ballY: 0, ballHalf: 0 };
let isBallAttached = true;

function readLayout(): void {
  const { offsetLeft, offsetTop, offsetWidth } = ball.element;
  layout.stageWidth = stage.clientWidth;
  layout.stageHeight = stage.clientHeight;
  layout.cardX = card.element.offsetLeft + card.element.offsetWidth / 2;
  layout.ballHalf = offsetWidth / 2;
  layout.ballX = offsetLeft + layout.ballHalf;
  layout.ballY = offsetTop + layout.ballHalf;
}

/** 1フレームの処理時間を測り，下の欄に表示する． */
function watchFrameCost(): void {
  const requestFrame = window.requestAnimationFrame.bind(window);
  let smoothedCost = 0;
  window.requestAnimationFrame = (callback) =>
    requestFrame((timestamp) => {
      const startedAt = performance.now();
      callback(timestamp);
      smoothedCost += (performance.now() - startedAt - smoothedCost) * COST_SMOOTHING;
      costOutput.textContent = `${smoothedCost.toFixed(2)}ms`;
      loopOutput.textContent = isLoopRunning() ? "動作中" : "停止";
    });
}

/** カードの脇の位置を求める．右側に入りきらない場合は，左右を反転した左側にする． */
function getAttachPoint(): DragPoint {
  const x = card.get("x");
  const isRightOutside = layout.ballX + x + layout.ballHalf > layout.stageWidth;
  const mirrorShift = (layout.ballX - layout.cardX) * 2;
  return keepBallInside(isRightOutside ? x - mirrorShift : x, card.get("y"));
}

/** 丸いボタンが表示領域からはみ出さない位置に直す． */
function keepBallInside(x: number, y: number): DragPoint {
  const { ballX, ballY, ballHalf, stageWidth, stageHeight } = layout;
  const limit = (home: number, offset: number, size: number): number =>
    Math.min(Math.max(home + offset, ballHalf), size - ballHalf) - home;
  return { x: limit(ballX, x, stageWidth), y: limit(ballY, y, stageHeight) };
}

/** 離した先がカードの脇に近ければ吸い付き，遠ければそのまま滑る． */
function chooseBallTarget(release: Readonly<DragRelease>): DragPoint {
  const attach = getAttachPoint();
  const distance = Math.hypot(release.projectedX - attach.x, release.projectedY - attach.y);
  setBallAttached(distance < MAGNET_DISTANCE);
  return isBallAttached ? attach : { x: release.projectedX, y: release.projectedY };
}

function setBallAttached(isAttached: boolean): void {
  isBallAttached = isAttached;
  ball.element.textContent = isAttached ? "離す" : "戻す";
}

function toggleBall(): void {
  setBallAttached(!isBallAttached);
  const attach = getAttachPoint();
  ball.to(
    isBallAttached
      ? attach
      : keepBallInside(attach.x + DETACHED_OFFSET.x, attach.y + DETACHED_OFFSET.y),
  );
}

function setMenuOpen(isOpen: boolean): void {
  menuButton.setAttribute("aria-expanded", String(isOpen));
  menuButton.textContent = isOpen ? "閉じる" : "追加";
  items.forEach((item, index) => {
    const angle = MENU_START_ANGLE + MENU_ANGLE_STEP * index;
    item.to({
      x: isOpen ? Math.cos(angle) * MENU_RADIUS : 0,
      y: isOpen ? Math.sin(angle) * MENU_RADIUS : 0,
      scale: isOpen ? 1 : CLOSED_ITEM_SCALE,
      opacity: isOpen ? 1 : 0,
    });
    item.element.tabIndex = isOpen ? 0 : -1;
    item.element.style.pointerEvents = isOpen ? "auto" : "none";
  });
}

watchFrameCost();
for (const item of items) {
  item.set({ scale: CLOSED_ITEM_SCALE, opacity: 0 });
  item.element.style.pointerEvents = "none";
}

const fluid = createFluid(stage, { mergeDistance: Number(distanceInput.value) });
for (const element of [card.element, ball.element, menuButton]) {
  fluid.add(element);
}
for (const item of items) {
  fluid.add(item.element, { bondTo: [menuButton] });
}

enableDrag(card, { bounds: stage });
const ballDrag = enableDrag(ball, { bounds: stage, snapTo: chooseBallTarget });
// くっついている間は，カードの動きに合わせて目標を更新し続ける．
card.onUpdate(() => {
  if (isBallAttached && !ballDrag.isDragging) {
    ball.to(getAttachPoint());
  }
});
ball.element.addEventListener("click", toggleBall);
menuButton.addEventListener("click", () => {
  setMenuOpen(menuButton.getAttribute("aria-expanded") !== "true");
});
distanceInput.addEventListener("input", () => {
  fluid.configure({ mergeDistance: Number(distanceInput.value) });
  getElement("distanceValue").textContent = `${distanceInput.value}px`;
});
stretchInput.addEventListener("input", () => {
  fluid.configure({ stretch: Number(stretchInput.value) });
  getElement("stretchValue").textContent = `${Number(stretchInput.value).toFixed(1)}x`;
});
cellSizeInput.addEventListener("input", () => {
  fluid.configure({ cellSize: Number(cellSizeInput.value) });
  getElement("cellSizeValue").textContent = `${cellSizeInput.value}px`;
});
new ResizeObserver(readLayout).observe(stage);

// Flow：選択タブ間を流れる液体インジケータ
const flowBar = getElement("flowBar");
const flowTabs = [...flowBar.querySelectorAll<HTMLButtonElement>(".flow-tab")];
const flow = createFlow(flowBar, { fill: "#14181c", viscosity: 0.68 });
if (flowTabs[0]) {
  flow.select(flowTabs[0], { immediate: true });
}
for (const tab of flowTabs) {
  tab.addEventListener("click", () => {
    for (const other of flowTabs) {
      other.setAttribute("aria-selected", String(other === tab));
    }
    flow.select(tab);
  });
}

// Ripple：ink / ring / fill の3スタイル
createRipple(getElement("rippleInk"), { style: "ink", fill: "rgba(20, 24, 28, 0.2)" });
createRipple(getElement("rippleRing"), { style: "ring", fill: "#1f4b73", lineWidth: 3 });
createRipple(getElement("rippleFill"), { style: "fill", fill: "rgba(199, 62, 43, 0.26)" });

// Veil：上辺から引いて離す弾性液体幕
const veilCard = getElement("veilCard");
const veil = createVeil(veilCard, { edge: "top", fill: "rgba(20, 24, 28, 0.85)", tension: 0.55 });
let veilStartY: number | undefined;
veilCard.addEventListener("pointerdown", (event) => {
  veilStartY = event.clientY;
  veilCard.setPointerCapture(event.pointerId);
});
veilCard.addEventListener("pointermove", (event) => {
  if (veilStartY === undefined) {
    return;
  }
  const rect = veilCard.getBoundingClientRect();
  const place = (event.clientX - rect.left) / Math.max(rect.width, 1);
  veil.pull(Math.max(event.clientY - veilStartY, 0), Math.min(Math.max(place, 0), 1));
});
const releaseVeil = (): void => {
  if (veilStartY !== undefined) {
    veilStartY = undefined;
    veil.release();
  }
};
veilCard.addEventListener("pointerup", releaseVeil);
veilCard.addEventListener("pointercancel", releaseVeil);
getElement("veilOpen").addEventListener("click", () => veil.open());
getElement("veilClose").addEventListener("click", () => veil.close());

// Tide：2勢力の投票バー
const tideCounts = [5, 5];
const tide = createTide(getElement("tideBar"), {
  colors: ["#c73e2b", "#1f4b73"],
  values: tideCounts,
});
getElement("tideLeft").addEventListener("click", () => {
  tideCounts[0]!++;
  tide.to(tideCounts);
  tide.push(0);
});
getElement("tideRight").addEventListener("click", () => {
  tideCounts[1]!++;
  tide.to(tideCounts);
  tide.push(1);
});
