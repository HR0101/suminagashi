// 画面のない Node で，Canvas・要素・大きさや表示の監視を模擬する．
// 描画の結果や重なりは確かめられないため，test/browser で実際のブラウザを使って確かめる．

export interface MockGradient {
  addColorStop: (offset: number, color: string) => void;
}

export interface MockCanvasContext {
  calls: string[];
  globalAlpha: number;
  globalCompositeOperation: string;
  fillStyle: string | MockGradient;
  strokeStyle: string | MockGradient;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  lineDashOffset: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  filter: string;
  font: string;
  setTransform: (...args: number[]) => void;
  resetTransform: () => void;
  transform: (...args: number[]) => void;
  translate: (x: number, y: number) => void;
  scale: (x: number, y: number) => void;
  rotate: (angle: number) => void;
  clearRect: (...args: number[]) => void;
  save: () => void;
  restore: () => void;
  clip: (rule?: string) => void;
  beginPath: () => void;
  closePath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  quadraticCurveTo: (cpx: number, cpy: number, x: number, y: number) => void;
  bezierCurveTo: (
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ) => void;
  arcTo: (x1: number, y1: number, x2: number, y2: number, radius: number) => void;
  arc: (...args: number[]) => void;
  ellipse: (...args: number[]) => void;
  rect: (...args: number[]) => void;
  roundRect: (...args: unknown[]) => void;
  fillRect: (...args: number[]) => void;
  strokeRect: (...args: number[]) => void;
  fill: (rule?: string) => void;
  stroke: () => void;
  setLineDash: (segments: number[]) => void;
  getLineDash: () => number[];
  createLinearGradient: (...args: number[]) => MockGradient;
  createRadialGradient: (...args: number[]) => MockGradient;
  drawImage: (...args: unknown[]) => void;
}

export interface MockElement {
  width: number;
  height: number;
  style: Record<string, string>;
  attributes: Record<string, string>;
  children: MockElement[];
  /** 置かれた先の要素．Canvasの表示サイズは，この要素と同じになる． */
  parent: MockElement | null;
  readonly clientWidth: number;
  readonly clientHeight: number;
  scrollLeft: number;
  scrollTop: number;
  setAttribute: (k: string, v: string) => void;
  append: (...nodes: MockElement[]) => void;
  appendChild: (child: MockElement) => MockElement;
  remove: () => void;
  getBoundingClientRect: () => DOMRect;
  getClientRects: () => DOMRect[];
  getContext: (type: string) => MockCanvasContext | null;
  addEventListener: (type: string, listener: EventListener, options?: { signal?: AbortSignal }) => void;
  removeEventListener: (type: string, listener: EventListener) => void;
  tagName: string;
  dataset: Record<string, string>;
  matches: (selector: string) => boolean;
  querySelector: (selector: string) => MockElement | null;
  querySelectorAll: (selector: string) => MockElement[];
  /** 登録されている処理を呼ぶ． */
  emit: (type: string, event?: object) => void;
  /** 登録されている処理の数．types を渡すと，その種類だけを数える． */
  listenerCount: (types?: readonly string[]) => number;
}

export function createMockContext(): MockCanvasContext {
  const calls: string[] = [];
  let lineDash: number[] = [];
  const makeGradient = (): MockGradient => ({
    addColorStop: () => calls.push("addColorStop"),
  });
  return {
    calls,
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    lineDashOffset: 0,
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    filter: "none",
    font: "10px sans-serif",
    setTransform: () => calls.push("setTransform"),
    resetTransform: () => calls.push("resetTransform"),
    transform: () => calls.push("transform"),
    translate: () => calls.push("translate"),
    scale: () => calls.push("scale"),
    rotate: () => calls.push("rotate"),
    clearRect: () => calls.push("clearRect"),
    save: () => calls.push("save"),
    restore: () => calls.push("restore"),
    clip: (rule?: string) => calls.push(rule ? `clip:${rule}` : "clip"),
    beginPath: () => calls.push("beginPath"),
    closePath: () => calls.push("closePath"),
    moveTo: () => calls.push("moveTo"),
    lineTo: () => calls.push("lineTo"),
    quadraticCurveTo: () => calls.push("quadraticCurveTo"),
    bezierCurveTo: () => calls.push("bezierCurveTo"),
    arcTo: () => calls.push("arcTo"),
    arc: () => calls.push("arc"),
    ellipse: () => calls.push("ellipse"),
    rect: () => calls.push("rect"),
    roundRect: () => calls.push("roundRect"),
    fillRect: () => calls.push("fillRect"),
    strokeRect: () => calls.push("strokeRect"),
    fill: (rule?: string) => calls.push(rule ? `fill:${rule}` : "fill"),
    stroke: () => calls.push("stroke"),
    setLineDash: (segments: number[]) => {
      lineDash = segments.slice();
      calls.push("setLineDash");
    },
    getLineDash: () => lineDash.slice(),
    createLinearGradient: () => {
      calls.push("createLinearGradient");
      return makeGradient();
    },
    createRadialGradient: () => {
      calls.push("createRadialGradient");
      return makeGradient();
    },
    drawImage: () => calls.push("drawImage"),
  };
}

export function createMockRect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({ x, y, width, height }),
  } as DOMRect;
}

export function createMockElement(
  width = 320,
  height = 180,
  clientRects?: DOMRect[],
): MockElement {
  const ctx = createMockContext();
  const listeners = new Map<string, Set<EventListener>>();
  const el: MockElement = {
    tagName: "DIV",
    dataset: {},
    matches: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
    parent: null,
    scrollLeft: 0,
    scrollTop: 0,
    get clientWidth() {
      return this.parent?.width ?? this.width;
    },
    get clientHeight() {
      return this.parent?.height ?? this.height;
    },
    addEventListener(type, listener, options) {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
      options?.signal?.addEventListener("abort", () => listeners.get(type)?.delete(listener));
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type, event = {}) {
      for (const listener of listeners.get(type) ?? []) {
        listener(event as Event);
      }
    },
    listenerCount(types = [...listeners.keys()]) {
      return types.reduce((total, type) => total + (listeners.get(type)?.size ?? 0), 0);
    },
    width,
    height,
    style: { position: "", isolation: "", cssText: "" },
    attributes: {},
    children: [],
    setAttribute(k: string, v: string) {
      this.attributes[k] = v;
    },
    append(...nodes: MockElement[]) {
      this.children.push(...nodes);
      for (const node of nodes) {
        node.parent = this;
      }
    },
    appendChild(child: MockElement) {
      this.append(child);
      return child;
    },
    remove() {
      const siblings = this.parent?.children;
      siblings?.splice(siblings.indexOf(this), 1);
      this.parent = null;
    },
    getBoundingClientRect() {
      return createMockRect(0, 0, this.clientWidth, this.clientHeight);
    },
    getClientRects() {
      return clientRects ?? [createMockRect(12, 12, Math.max(0, this.width - 24), 22)];
    },
    getContext() {
      return ctx;
    },
  };
  return el;
}

/** グローバルに最小限のDOM/Observerモックをインストールする． */
export function installDomMocks(): {
  triggerIntersect: (isIntersecting: boolean) => void;
  restore: () => void;
} {
  const g = globalThis as Record<string, unknown>;
  const prevDocument = g["document"];
  const prevWindow = g["window"];
  const prevDPR = g["devicePixelRatio"];
  const prevIO = g["IntersectionObserver"];
  const prevRO = g["ResizeObserver"];
  const prevGetComputedStyle = g["getComputedStyle"];
  const prevNodeFilter = g["NodeFilter"];

  let ioCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;

  g["document"] = {
    createElement: () => createMockElement(0, 0),
    // 文字の位置は模擬できないため，要素の枠（getClientRects）が使われる．
    createTreeWalker: () => ({ nextNode: () => null }),
    createRange: () => ({}),
  };
  g["NodeFilter"] = { SHOW_TEXT: 4 };
  g["window"] = Object.assign(new EventTarget(), { devicePixelRatio: 2 });
  g["devicePixelRatio"] = 2;
  g["getComputedStyle"] = () => ({ position: "static" });
  g["ResizeObserver"] = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g["IntersectionObserver"] = class {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      ioCallback = cb;
    }
    observe() {}
    disconnect() {
      ioCallback = null;
    }
  };

  return {
    triggerIntersect(isIntersecting: boolean) {
      ioCallback?.([{ isIntersecting }]);
    },
    restore() {
      g["document"] = prevDocument;
      g["window"] = prevWindow;
      g["devicePixelRatio"] = prevDPR;
      g["IntersectionObserver"] = prevIO;
      g["ResizeObserver"] = prevRO;
      g["getComputedStyle"] = prevGetComputedStyle;
      g["NodeFilter"] = prevNodeFilter;
    },
  };
}

/** 模擬のDOMを用意して body を実行し，終わったら元に戻す． */
export function withDom(
  body: (dom: { triggerIntersect: (isIntersecting: boolean) => void }) => void,
): void {
  const dom = installDomMocks();
  try {
    body(dom);
  } finally {
    dom.restore();
  }
}

export function asElement(mock: MockElement): HTMLElement {
  return mock as unknown as HTMLElement;
}

/** 最後に消去してから，Canvasに対して行われた操作の名前． */
export function readLastDrawing(container: MockElement): string[] {
  const calls = container.children[0]!.getContext("2d")!.calls;
  return calls.slice(calls.lastIndexOf("clearRect") + 1);
}
