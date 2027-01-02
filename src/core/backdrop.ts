// 要素の背面にCanvasを1枚置く．すべてのパターンから使う．

export interface Backdrop {
  /** 大きさの変化を見張る．container のほかに監視したい要素があれば，これに加える． */
  readonly observer: ResizeObserver;
  /** Canvasを取り除き，container のスタイルを元に戻す． */
  remove(): void;
}

/** Canvasを置いている間だけ変えるスタイルの，元の値．1つの要素に複数のCanvasを置くことがある． */
interface HeldStyle {
  canvasCount: number;
  readonly original: { position: string; isolation: string };
}

// 要素の背後に置くため，重なりの順番を負にする．margin は，利用者側のCSSに影響されないように消す．
const CANVAS_STYLE =
  "position:absolute;inset:0;width:100%;height:100%;margin:0;z-index:-1;pointer-events:none";

const heldStyles = new WeakMap<HTMLElement, HeldStyle>();

/** onResize は，監視を始めた直後にも1回呼ばれる． */
export function placeBackdrop(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  onResize: () => void,
): Backdrop {
  canvas.style.cssText = CANVAS_STYLE;
  canvas.setAttribute("aria-hidden", "true");
  holdStyle(container);
  container.append(canvas);
  const observer = new ResizeObserver(onResize);
  observer.observe(container);
  return {
    observer,
    remove() {
      observer.disconnect();
      canvas.remove();
      releaseStyle(container);
    },
  };
}

/**
 * 画面上の位置を，背面のCanvasの左上からの位置（px）に直す．
 * Canvasは枠線の内側から始まり，中身と一緒にスクロールする．
 */
export function toLocalPoint(
  container: HTMLElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const { left, top } = container.getBoundingClientRect();
  return {
    x: clientX - left - (container.clientLeft ?? 0) + (container.scrollLeft ?? 0),
    y: clientY - top - (container.clientTop ?? 0) + (container.scrollTop ?? 0),
  };
}

function holdStyle(container: HTMLElement): void {
  const { style } = container;
  const held = heldStyles.get(container) ?? {
    canvasCount: 0,
    original: { position: style.position, isolation: style.isolation },
  };
  held.canvasCount++;
  heldStyles.set(container, held);
  if (getComputedStyle(container).position === "static") {
    style.position = "relative";
  }
  // 重なりの順番を container の中で完結させ，Canvasが container の背景より奥に隠れるのを防ぐ．
  style.isolation = "isolate";
}

/** 最後の1枚が取り除かれたときに，元のスタイルへ戻す． */
function releaseStyle(container: HTMLElement): void {
  const held = heldStyles.get(container);
  if (held && --held.canvasCount === 0) {
    Object.assign(container.style, held.original);
    heldStyles.delete(container);
  }
}
