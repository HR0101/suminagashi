// 融合とコアのAPIを確かめるデモ．背景は液体が描き，文字は通常のDOMのまま重なる．
import { createBead } from "../src/bead/index.js";
import { createBridge } from "../src/bridge/index.js";
import { createBrim } from "../src/brim/index.js";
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
import { createPlume, type PlumeStyle } from "../src/plume/index.js";
import { createRipple } from "../src/ripple/index.js";
import { createSplash, type SplashStyle } from "../src/splash/index.js";
import { createSwell, type SwellStyle } from "../src/swell/index.js";
import { createSwirl, type SwirlStyle } from "../src/swirl/index.js";
import { createTide } from "../src/tide/index.js";
import { createVeil } from "../src/veil/index.js";
import { createWake, type WakeStyle } from "../src/wake/index.js";
import { createBleed } from "../src/bleed/index.js";
import { createBlot } from "../src/blot/index.js";
import { createCrest } from "../src/crest/index.js";
import { attachLiquid } from "../src/recipes/index.js";
import { createWell } from "../src/well/index.js";
import { createLens } from "../src/lens/index.js";
import { createWeir } from "../src/weir/index.js";
import { createDrip } from "../src/drip/index.js";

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
const TIDE_VOTE_STEP = 30;
const TIDE_PUSH_STRENGTH = 0.8;
const TIDE_AUTO_INTERVAL_MS = 420;
const TIDE_AUTO_VOTES = { min: 10, max: 70 };
const LENS_COUNT = 5;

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
// 監視の最初の通知より先に操作されても正しい位置へ動くよう，ここでも1回測る．
readLayout();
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

// Tide：2勢力の投票
const tideVotes = [1204, 1187];
const tideLabels = [
  { share: getElement("tideShareLeft"), votes: getElement("tideVotesLeft") },
  { share: getElement("tideShareRight"), votes: getElement("tideVotesRight") },
];
const tideAutoButton = getElement("tideAuto");
const tideSwayInput = getElement<HTMLInputElement>("tideSway");
const tide = createTide(getElement("tideDuel"), {
  colors: ["#c73e2b", "#1f4b73"],
  values: tideVotes,
});
let tideAutoTimer: number | undefined;

/** 数字には，動いている途中の境界線の位置ではなく，実際の得票率を出す． */
function showTideVotes(): void {
  const total = tideVotes.reduce((sum, votes) => sum + votes, 0);
  tideLabels.forEach((label, side) => {
    const votes = tideVotes[side]!;
    label.share.textContent = `${((votes / total) * 100).toFixed(1)}%`;
    label.votes.textContent = `${votes.toLocaleString("ja-JP")}票`;
  });
}

function voteTide(side: number, votes = TIDE_VOTE_STEP): void {
  tideVotes[side]! += votes;
  showTideVotes();
  tide.to(tideVotes);
  tide.push(side, { strength: TIDE_PUSH_STRENGTH });
}

/** どちらかの組に，ばらつきのある票を入れる． */
function voteTideRandomly(): void {
  const { min, max } = TIDE_AUTO_VOTES;
  voteTide(Math.random() < 0.5 ? 0 : 1, min + Math.round(Math.random() * (max - min)));
}

function toggleTideAuto(): void {
  if (tideAutoTimer === undefined) {
    voteTideRandomly();
    tideAutoTimer = window.setInterval(voteTideRandomly, TIDE_AUTO_INTERVAL_MS);
  } else {
    window.clearInterval(tideAutoTimer);
    tideAutoTimer = undefined;
  }
  tideAutoButton.setAttribute("aria-pressed", String(tideAutoTimer !== undefined));
}

showTideVotes();
getElement("tideVoteLeft").addEventListener("click", () => voteTide(0));
getElement("tideVoteRight").addEventListener("click", () => voteTide(1));
tideAutoButton.addEventListener("click", toggleTideAuto);
tideSwayInput.addEventListener("input", () => {
  tide.configure({ sway: Number(tideSwayInput.value) });
});

function setPressedGroup(buttons: readonly HTMLButtonElement[], activeButton: HTMLButtonElement): void {
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(button === activeButton));
  }
}

// Swirl：ring / orb / shimmer ローダー
const swirl = createSwirl(getElement("swirlBox"), { style: "ring", fill: "#14181c", radius: 32 });
const swirlStyleButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-swirl-style]")];
const swirlToggle = getElement<HTMLButtonElement>("swirlToggle");
const swirlIndeterminate = getElement<HTMLButtonElement>("swirlIndeterminate");
const swirlProgress = getElement<HTMLInputElement>("swirlProgress");
const swirlValue = getElement("swirlValue");
for (const button of swirlStyleButtons) {
  button.addEventListener("click", () => {
    setPressedGroup(swirlStyleButtons, button);
    swirl.configure({ style: button.dataset["swirlStyle"] as SwirlStyle });
  });
}
getElement("swirlPulse").addEventListener("click", () => swirl.pulse(1.3));
swirlToggle.addEventListener("click", () => {
  if (swirl.active) {
    swirl.stop();
    swirlToggle.textContent = "開始";
  } else {
    swirl.start();
    swirlToggle.textContent = "停止";
  }
});
swirlIndeterminate.addEventListener("click", () => {
  swirlIndeterminate.setAttribute("aria-pressed", "true");
  swirl.setProgress(null);
  swirlValue.textContent = "回転";
});
swirlProgress.addEventListener("input", () => {
  const ratio = Number(swirlProgress.value) / 100;
  swirlIndeterminate.setAttribute("aria-pressed", "false");
  swirl.setProgress(ratio);
  swirlValue.textContent = `${swirlProgress.value}%`;
});

// Bead：トグルと 1D トラック
const beadToggleButton = getElement<HTMLButtonElement>("beadToggle");
const beadToggle = createBead(beadToggleButton, {
  style: "toggle",
  fill: "#14181c",
  trackFill: "rgba(20, 24, 28, 0.14)",
  padding: 3,
  value: 0,
});
let isBeadOn = false;
beadToggleButton.addEventListener("click", () => {
  isBeadOn = !isBeadOn;
  beadToggleButton.setAttribute("aria-checked", String(isBeadOn));
  beadToggle.to(isBeadOn ? 1 : 0);
});

const beadTrackElement = getElement("beadTrack");
const beadValueOutput = getElement("beadValue");
const beadTrack = createBead(beadTrackElement, {
  style: "track",
  fill: "#14181c",
  trackFill: "rgba(20, 24, 28, 0.12)",
  padding: 4,
  showKnob: true,
  value: 0.35,
});
let isScrubbingBead = false;
const scrubBead = (clientX: number): void => {
  const rect = beadTrackElement.getBoundingClientRect();
  const ratio = Math.min(Math.max((clientX - rect.left) / Math.max(rect.width, 1), 0), 1);
  beadTrack.to(ratio);
  beadValueOutput.textContent = `${Math.round(ratio * 100)}%`;
};
beadTrackElement.addEventListener("pointerdown", (event) => {
  isScrubbingBead = true;
  beadTrackElement.setPointerCapture(event.pointerId);
  scrubBead(event.clientX);
});
beadTrackElement.addEventListener("pointermove", (event) => {
  if (isScrubbingBead) {
    scrubBead(event.clientX);
  }
});
const releaseBead = (): void => {
  if (isScrubbingBead) {
    isScrubbingBead = false;
    beadTrack.nudge(0.8);
  }
};
beadTrackElement.addEventListener("pointerup", releaseBead);
beadTrackElement.addEventListener("pointercancel", releaseBead);

// Wake：航跡・マグネットスポット
const wake = createWake(getElement("wakePad"), {
  style: "trail",
  fill: "rgba(20, 24, 28, 0.25)",
  radius: 18,
});
const wakeStyleButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-wake-style]")];
for (const button of wakeStyleButtons) {
  button.addEventListener("click", () => {
    setPressedGroup(wakeStyleButtons, button);
    wake.configure({ style: button.dataset["wakeStyle"] as WakeStyle });
  });
}

// Brim：角丸外周のフォーカス・ホバー発光
const brimField = createBrim(getElement("brimField"), {
  fill: "#14181c",
  lineWidth: 2.5,
  radius: 12,
  swell: 4,
});
const brimButton = createBrim(getElement("brimBtn"), {
  fill: "#1f4b73",
  lineWidth: 2.5,
  swell: 4,
});
getElement("brimPulse").addEventListener("click", () => {
  brimField.pulse(1.3);
  brimButton.pulse(1.3);
});

// Plume：吹き出し首・湧き出し分離
const plumePanel = getElement("plumePanel");
const plumeAnchor = getElement<HTMLButtonElement>("plumeAnchor");
const plume = createPlume(getElement("plumeStage"), {
  panel: plumePanel,
  anchor: plumeAnchor,
  style: "callout",
  fill: "#14181c",
});
let isPlumeOpen = false;
plumeAnchor.addEventListener("click", () => {
  isPlumeOpen = !isPlumeOpen;
  plumeAnchor.setAttribute("aria-expanded", String(isPlumeOpen));
  plumeAnchor.textContent = isPlumeOpen ? "閉じる" : "開く";
  plumePanel.classList.toggle("is-open", isPlumeOpen);
  if (isPlumeOpen) {
    plume.open();
  } else {
    plume.close();
  }
});
const plumeStyleButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-plume-style]")];
for (const button of plumeStyleButtons) {
  button.addEventListener("click", () => {
    setPressedGroup(plumeStyleButtons, button);
    plume.configure({ style: button.dataset["plumeStyle"] as PlumeStyle });
  });
}
getElement("plumePulse").addEventListener("click", () => plume.pulse(1.2));

// Bridge：毛管液橋ステッパー
const bridgeButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-bridge-step]")];
const bridge = createBridge(getElement("bridgeStage"), {
  steps: bridgeButtons,
  step: 0,
  fill: "#14181c",
  trackFill: "rgba(20, 24, 28, 0.14)",
  lineWidth: 6,
});
let isBridgeSag = false;
const syncBridgeSteps = (activeStep: number): void => {
  bridgeButtons.forEach((button, index) => {
    button.classList.toggle("is-reached", index <= activeStep);
  });
};
bridgeButtons.forEach((button, index) => {
  button.addEventListener("click", () => {
    bridge.toStep(index);
    bridge.pulse();
    syncBridgeSteps(index);
  });
});
getElement("bridgePulse").addEventListener("click", () => bridge.pulse(undefined, { strength: 1.4 }));
const bridgeSagButton = getElement<HTMLButtonElement>("bridgeSag");
bridgeSagButton.addEventListener("click", () => {
  isBridgeSag = !isBridgeSag;
  bridgeSagButton.setAttribute("aria-pressed", String(isBridgeSag));
  bridge.configure({ sag: isBridgeSag ? 0.85 : 0 });
});

// Swell：スクロール・メニスカス・マーブル・オーバースクロール
const swellBox = getElement("swellBox");
const swellStyleButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-swell-style]")];
let currentSwellStyle: SwellStyle = "meniscus";
let swellProgress = 0.42;
let swell = createSwell(swellBox, {
  style: "meniscus",
  edge: "bottom",
  fill: "rgba(31, 75, 115, 0.28)",
  source: null,
  progress: swellProgress,
});
const mountSwell = (style: SwellStyle): void => {
  swell.dispose();
  currentSwellStyle = style;
  if (style === "marble") {
    swell = createSwell(swellBox, {
      style: "marble",
      fill: ["rgba(20, 24, 28, 0.26)", "rgba(31, 75, 115, 0.24)", "rgba(199, 62, 43, 0.18)"],
      sway: 0.25,
      source: null,
      progress: swellProgress,
    });
  } else if (style === "overscroll") {
    swell = createSwell(swellBox, {
      style: "overscroll",
      edge: "both",
      fill: "rgba(20, 24, 28, 0.78)",
      source: null,
    });
  } else {
    swell = createSwell(swellBox, {
      style,
      edge: "bottom",
      fill: "rgba(31, 75, 115, 0.28)",
      source: null,
      progress: swellProgress,
    });
  }
};
for (const button of swellStyleButtons) {
  button.addEventListener("click", () => {
    setPressedGroup(swellStyleButtons, button);
    mountSwell(button.dataset["swellStyle"] as SwellStyle);
  });
}
let swellDragStartY: number | undefined;
let swellBaseProgress = swellProgress;
swellBox.addEventListener("pointerdown", (event) => {
  swellDragStartY = event.clientY;
  swellBaseProgress = swellProgress;
  swellBox.setPointerCapture(event.pointerId);
});
swellBox.addEventListener("pointermove", (event) => {
  if (swellDragStartY === undefined) {
    return;
  }
  const rect = swellBox.getBoundingClientRect();
  const deltaY = event.clientY - swellDragStartY;
  const place = Math.min(Math.max((event.clientX - rect.left) / Math.max(rect.width, 1), 0), 1);
  if (currentSwellStyle === "overscroll") {
    swell.pull(deltaY, place);
  } else {
    swellProgress = Math.min(Math.max(swellBaseProgress - deltaY / Math.max(rect.height, 1), 0), 1);
    swell.scroll(-deltaY, swellProgress);
  }
});
const releaseSwell = (): void => {
  if (swellDragStartY !== undefined) {
    swellDragStartY = undefined;
    if (currentSwellStyle === "overscroll") {
      swell.release();
    }
  }
};
swellBox.addEventListener("pointerup", releaseSwell);
swellBox.addEventListener("pointercancel", releaseSwell);
getElement("swellPush").addEventListener("click", () => swell.push(1.2, 0.5));

// Splash：粘性飛沫・吸引着水
const splashPad = getElement("splashPad");
const splash = createSplash(splashPad, {
  style: "burst",
  trigger: "click",
  fill: "rgba(20, 24, 28, 0.78)",
  bleed: 14,
});
const splashStyleButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-splash-style]")];
for (const button of splashStyleButtons) {
  button.addEventListener("click", () => {
    setPressedGroup(splashStyleButtons, button);
    splash.configure({ style: button.dataset["splashStyle"] as SplashStyle });
  });
}
const splashAttractButton = getElement("splashAttract");
let isSplashAttracting = false;
const toSplashLocal = (clientX: number, clientY: number): [number, number] => {
  const rect = splashPad.getBoundingClientRect();
  return [clientX - rect.left, clientY - rect.top];
};
splashAttractButton.addEventListener("pointerdown", (event) => {
  event.stopPropagation();
  isSplashAttracting = true;
  splashAttractButton.setPointerCapture(event.pointerId);
  const [x, y] = toSplashLocal(event.clientX, event.clientY);
  splash.attract(x, y);
});
splashAttractButton.addEventListener("pointermove", (event) => {
  if (!isSplashAttracting) {
    return;
  }
  const [x, y] = toSplashLocal(event.clientX, event.clientY);
  splash.attract(x, y);
});
splashAttractButton.addEventListener("pointerup", (event) => {
  if (!isSplashAttracting) {
    return;
  }
  event.stopPropagation();
  isSplashAttracting = false;
  const [x, y] = toSplashLocal(event.clientX, event.clientY);
  splash.absorb(x, y);
});
splashAttractButton.addEventListener("pointercancel", () => {
  if (isSplashAttracting) {
    isSplashAttracting = false;
    splash.release();
  }
});
splashAttractButton.addEventListener("click", (event) => event.stopPropagation());

// Bleed：文章の滲み
const bleed = createBleed(getElement("bleedBox"), {
  target: getElement("bleedText"),
  style: "marker",
});
getElement("bleedReveal").addEventListener("click", () => bleed.reveal());
getElement("bleedClear").addEventListener("click", () => bleed.clear());
const bleedRedact = getElement("bleedRedact");
bleedRedact.addEventListener("click", () => {
  const isRedacted = bleedRedact.getAttribute("aria-pressed") !== "true";
  bleedRedact.setAttribute("aria-pressed", String(isRedacted));
  bleed.configure({ style: isRedacted ? "redact" : "marker" });
  bleed.reveal();
});

// Blot：覆う墨
const blotBox = getElement("blotBox");
const blot = createBlot(blotBox);
blotBox.addEventListener("click", ({ offsetX, offsetY }) => {
  const origin = { x: offsetX / blotBox.offsetWidth, y: offsetY / blotBox.offsetHeight };
  if (blot.getSnapshot().progress < 0.5) {
    blot.spread(origin);
  } else {
    blot.retract(origin);
  }
});
getElement("blotSpread").addEventListener("click", () => blot.spread({ x: 0.28, y: 0.42 }));
getElement("blotRetract").addEventListener("click", () => blot.retract());

// Crest：波形
const crest = createCrest(getElement("crestBox"), { style: "bars", fill: "#1f4b73", bands: 20 });
getElement("crestPulse").addEventListener("click", () => {
  crest.setValues([0.2, 0.52, 0.86, 0.64, 0.92, 0.72, 0.42, 0.3]);
});
getElement("crestClear").addEventListener("click", () => crest.clear());

// Seam：たわむ境目．つかんで引く操作は，recipes の連動を使う．
const seam = attachLiquid(getElement("seamBox"), "split-pane", { value: 0.5, fill: "#14181c" });
const seamButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-seam-ratio]")];
for (const button of seamButtons) {
  button.addEventListener("click", () => {
    setPressedGroup(seamButtons, button);
    seam.update({ value: Number(button.dataset["seamRatio"]) });
  });
}

// Well：注目させる照明
const well = createWell(getElement("wellBox"), { style: "spotlight", fill: "rgba(20, 24, 28, 0.5)" });
const wellTargetA = getElement("wellTargetA");
const wellTargetB = getElement("wellTargetB");
wellTargetA.addEventListener("click", () => well.focusElement(wellTargetA));
wellTargetB.addEventListener("click", () => well.focusElement(wellTargetB));
getElement("wellClear").addEventListener("click", () => well.clear());

// Lens：位置を示す点．ポインタに近い点は大きくする．
const lensBox = getElement("lensBox");
const lens = createLens(lensBox, { style: "worm", count: LENS_COUNT, fill: "#14181c" });
const lensButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-lens-index]")];
for (const button of lensButtons) {
  button.addEventListener("click", () => {
    setPressedGroup(lensButtons, button);
    lens.setActive(Number(button.dataset["lensIndex"]));
  });
}
lensBox.addEventListener("pointermove", ({ offsetX }) => {
  // 点は，要素の幅を「点の数＋1」で分けた位置に並ぶ．
  const interval = lensBox.clientWidth / (LENS_COUNT + 1);
  lens.setFocus(offsetX / interval - 1);
});
lensBox.addEventListener("pointerleave", () => lens.setFocus(null));

// Weir：小さなグラフ
const weir = createWeir(getElement("weirBox"), {
  style: "bars",
  fill: "#1f4b73",
  values: [24, 58, 42, 76, 61],
  maxValue: 100,
});
getElement("weirPresetA").addEventListener("click", () => weir.setValues([24, 58, 42, 76, 61]));
getElement("weirPresetB").addEventListener("click", () => weir.setValues([82, 34, 91, 48, 70]));

// Drip：雫
const drip = createDrip(getElement("dripBox"), { style: "badge", fill: "#c73e2b" });
const dripTypingButton = getElement("dripTyping");
getElement("dripDrop").addEventListener("click", () => drip.drop(0.25 + Math.random() * 0.5));
dripTypingButton.addEventListener("click", () => {
  const isTyping = !drip.getSnapshot().typing;
  drip.setTyping(isTyping);
  dripTypingButton.setAttribute("aria-pressed", String(isTyping));
});
