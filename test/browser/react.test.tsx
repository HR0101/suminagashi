import { StrictMode, useRef, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { isLoopRunning } from "../../src/core/index.js";
import type { Fluid } from "../../src/fluid/index.js";
import type { Tide } from "../../src/tide/index.js";
import {
  useBead,
  useBleed,
  useBlot,
  useBridge,
  useBrim,
  useCrest,
  useDrag,
  useDrip,
  useFlow,
  useFluid,
  useFluidShape,
  useLens,
  useLiquid,
  useMotion,
  usePlume,
  useSeam,
  useSplash,
  useSwell,
  useSwirl,
  useTide,
  useVeil,
  useWake,
  useWeir,
  useWell,
} from "../../src/react/index.js";
import type { Veil } from "../../src/veil/index.js";
import type { Bleed } from "../../src/bleed/index.js";
import type { Blot } from "../../src/blot/index.js";
import type { Crest } from "../../src/crest/index.js";
import type { Drip } from "../../src/drip/index.js";
import type { Flow } from "../../src/flow/index.js";
import type { Lens } from "../../src/lens/index.js";
import type { LiquidAttachment } from "../../src/recipes/index.js";
import type { Seam } from "../../src/seam/index.js";
import type { Weir } from "../../src/weir/index.js";
import type { Well } from "../../src/well/index.js";
import type { Swell } from "../../src/swell/index.js";
import type { Swirl } from "../../src/swirl/index.js";
import type { Bead } from "../../src/bead/index.js";
import type { Wake } from "../../src/wake/index.js";
import type { Brim } from "../../src/brim/index.js";
import type { Plume } from "../../src/plume/index.js";
import type { Bridge } from "../../src/bridge/index.js";
import type { Splash } from "../../src/splash/index.js";
import {
  copyCanvas,
  createBox,
  expect,
  expectClose,
  expectInkMatches,
  findInk,
  getCanvas,
  test,
  waitFrames,
  waitUntilIdle,
} from "./harness.js";

type Mount = (element: ReactElement) => Root;

/**
 * StrictMode と通常の両方で確かめる．StrictMode は準備と後始末を2回繰り返すため，
 * 後始末の漏れが見つかる一方，登録の漏れは2回目の準備で隠れてしまう．
 * renderCalls は，1回の更新で描画の関数が呼ばれる回数．
 */
function testReact(name: string, run: (mount: Mount, renderCalls: number) => Promise<void>): void {
  const mountWith = (wrap: (element: ReactElement) => ReactElement): Mount => (element) => {
    const root = createRoot(createBox(""));
    flushSync(() => root.render(wrap(element)));
    return root;
  };
  test(name, () => run(mountWith((element) => element), 1));
  test(`${name}（StrictMode）`, () =>
    run(mountWith((element) => <StrictMode>{element}</StrictMode>), 2));
}

function find(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`#${id} が見つかりません`);
  }
  return element;
}

const CIRCLE = { position: "absolute", width: 60, height: 60, borderRadius: "50%" } as const;

testReact("最初は動かずに表示し，値が変わると再レンダリングなしで動く", async (mount, renderCalls) => {
  let renderCount = 0;
  let move = (_x: number): void => {};
  function Box(): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const [x, setX] = useState(40);
    move = setX;
    renderCount++;
    useMotion(ref, { x }, { response: 0.3 });
    return <div id="box" ref={ref} style={CIRCLE} />;
  }
  const root = mount(<Box />);
  await waitFrames(2);
  expectClose(find("box").getBoundingClientRect().left, 40, 0.1, "最初の位置");
  renderCount = 0;
  flushSync(() => move(300));
  await waitFrames(6);
  const middle = find("box").getBoundingClientRect().left;
  expect(middle > 41 && middle < 299, `途中の位置: ${middle}`);
  await waitUntilIdle();
  expectClose(find("box").getBoundingClientRect().left, 300, 0.1, "最後の位置");
  expect(renderCount === renderCalls, `描画の関数の呼び出し: ${renderCount}回`);
  root.unmount();
});

function Shape({ fluid, id, left }: { fluid: Fluid; id: string; left: number }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useFluidShape(fluid, ref);
  return <div id={id} ref={ref} style={{ ...CIRCLE, left, top: 100 }} />;
}

testReact("子の要素が液体になり，着脱しても図形やCanvasが残らない", async (mount) => {
  let setCount = (_count: number): void => {};
  function Stage(): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const fluid = useFluid(ref, { mergeDistance: 20 });
    const [count, update] = useState(1);
    setCount = update;
    return (
      <div id="stage" ref={ref} style={{ width: 800, height: 300 }}>
        {Array.from({ length: count }, (_, index) => (
          <Shape key={index} fluid={fluid} id={`shape${index}`} left={40 + index * 150} />
        ))}
      </div>
    );
  }
  const root = mount(<Stage />);
  await waitUntilIdle();
  expectInkMatches(find("shape0"));
  const canvas = getCanvas();
  for (const count of [4, 2, 0, 5, 1]) {
    flushSync(() => setCount(count));
    await waitUntilIdle();
    const found = findInk("row", 130).length;
    expect(found === count, `要素${count}個に対して液体が${found}個`);
  }
  expect(getCanvas() === canvas, "着脱でCanvasを作り直している");
  root.unmount();
  await waitUntilIdle();
  expect(document.querySelector("canvas") === null, "Canvasが残っている");
});

testReact("描く場所の要素が入れ替わっても，子の液体が残る", async (mount) => {
  let setSection = (_isSection: boolean): void => {};
  function Stage(): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const fluid = useFluid(ref);
    const [isSection, update] = useState(false);
    setSection = update;
    const Container = isSection ? "section" : "div";
    return (
      <Container ref={ref} style={{ width: 500, height: 300 }}>
        <Shape fluid={fluid} id="inner" left={isSection ? 260 : 80} />
      </Container>
    );
  }
  const root = mount(<Stage />);
  await waitUntilIdle();
  expectInkMatches(find("inner"));
  flushSync(() => setSection(true));
  await waitUntilIdle();
  expectInkMatches(find("inner"));
  root.unmount();
});

testReact("あとに並ぶ要素や親の要素も，bondTo の相手に指定できる", async (mount) => {
  function Item({ fluid, left, menu }: {
    fluid: Fluid;
    left: number;
    menu: React.RefObject<HTMLElement | null>;
  }): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    useFluidShape(fluid, ref, { bondTo: [menu] });
    return <div ref={ref} style={{ ...CIRCLE, left, top: 100 }} />;
  }
  function Menu(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const menu = useRef<HTMLDivElement>(null);
    const fluid = useFluid(stage, { mergeDistance: 26 });
    useFluidShape(fluid, menu);
    return (
      <div ref={stage} style={{ width: 800, height: 300 }}>
        <Item fluid={fluid} left={100} menu={menu} />
        <Item fluid={fluid} left={180} menu={menu} />
        <div ref={menu} style={{ ...CIRCLE, left: 260, top: 100 }} />
      </div>
    );
  }
  const root = mount(<Menu />);
  await waitUntilIdle();
  const ranges = findInk("row", 130);
  expect(ranges.length === 2, `液体の数: ${ranges.length}`);
  expectClose(ranges[1]!.start, 180, 3, "2つ目の項目は親とつながる");
  root.unmount();
});

testReact("再レンダリングしてもドラッグが続き，最新の関数が呼ばれ，位置が戻らない", async (mount) => {
  const ended: number[] = [];
  let setVersion = (_version: number): void => {};
  function Card(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const ref = useRef<HTMLDivElement>(null);
    const [version, update] = useState(1);
    setVersion = update;
    const fluid = useFluid(stage);
    useMotion(ref, { x: 0, y: 0, scale: version === 1 ? 1 : 0.9 });
    useDrag(ref, { bounds: stage, glide: 0, onEnd: () => ended.push(version) });
    useFluidShape(fluid, ref);
    return (
      <div ref={stage} style={{ width: 500, height: 300 }}>
        <div id="card" ref={ref} style={{ ...CIRCLE, left: 40, top: 100 }} />
      </div>
    );
  }
  const root = mount(<Card />);
  await waitUntilIdle();
  await window.sendMouse("move", 70, 130);
  await window.sendMouse("down");
  await window.sendMouse("move", 90, 130);
  await window.sendMouse("move", 190, 130);
  flushSync(() => setVersion(2));
  await window.sendMouse("move", 290, 130);
  await waitFrames(2);
  expectInkMatches(find("card"));
  await window.sendMouse("move", 900, 130);
  await window.sendMouse("up");
  await waitUntilIdle();
  expect(ended.join() === "2", `onEnd の呼び出し: ${ended.join()}`);
  // 範囲は ref で渡した要素の右端（500px）になる．
  const atEdge = find("card").getBoundingClientRect();
  expectClose(atEdge.right, 500, 6, "右端で止まる");
  flushSync(() => setVersion(3));
  await waitUntilIdle();
  expectClose(find("card").getBoundingClientRect().right, atEdge.right, 0.1, "位置が保たれる");
  expectInkMatches(find("card"));
  root.unmount();
  await waitUntilIdle();
});

testReact("要素が入れ替わると，新しい要素に付け替える", async (mount) => {
  let toggle = (_isLink: boolean): void => {};
  function Swap(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const ref = useRef<HTMLElement>(null);
    const [isLink, update] = useState(false);
    toggle = update;
    const fluid = useFluid(stage);
    useMotion(ref, { x: 60 });
    useFluidShape(fluid, ref);
    return (
      <div ref={stage} style={{ width: 500, height: 300 }}>
        {isLink ? (
          <a id="swap" ref={ref as React.RefObject<HTMLAnchorElement>} style={{ ...CIRCLE, left: 200, top: 100 }} />
        ) : (
          <div id="swap" ref={ref as React.RefObject<HTMLDivElement>} style={{ ...CIRCLE, left: 40, top: 100 }} />
        )}
      </div>
    );
  }
  const root = mount(<Swap />);
  await waitUntilIdle();
  expectInkMatches(find("swap"));
  flushSync(() => toggle(true));
  await waitUntilIdle();
  expectClose(find("swap").getBoundingClientRect().left, 260, 0.1, "新しい要素の位置");
  expectInkMatches(find("swap"));
  root.unmount();
});

testReact("票数が変わると境界線が動き，中身が同じ再レンダリングでは動かない", async (mount) => {
  let setVotes = (_votes: number[]): void => {};
  let tide: React.RefObject<Tide | null> | undefined;
  function Poll(): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const [votes, update] = useState([60, 40]);
    setVotes = update;
    // 色の一覧は，再レンダリングのたびに新しい配列になる．
    tide = useTide(ref, votes, { colors: ["#ff0000", "#0000ff", "#00ff00"] });
    return <div ref={ref} style={{ width: 400, height: 120 }} />;
  }
  const readShares = (): string =>
    tide!.current!.shares.map((share) => (share * 100).toFixed(1)).join("/");
  const root = mount(<Poll />);
  await waitUntilIdle();
  expect(readShares() === "60.0/40.0", `最初の割合: ${readShares()}`);
  const handle = tide!.current;

  flushSync(() => setVotes([60, 40]));
  await waitFrames(4);
  expect(!isLoopRunning(), "同じ票数なら，ループは動き続けない");

  flushSync(() => setVotes([30, 70]));
  await waitFrames(6);
  const middle = tide!.current!.shares[0]!;
  expect(middle < 0.599 && middle > 0.301, `途中の割合: ${middle}`);
  await waitUntilIdle();
  expect(readShares() === "30.0/70.0", `最後の割合: ${readShares()}`);

  // 選択肢が増えても，作り直さずに続けて動く．
  flushSync(() => setVotes([30, 50, 20]));
  await waitUntilIdle();
  expect(readShares() === "30.0/50.0/20.0", `勢力を増やしたあと: ${readShares()}`);
  expect(tide!.current === handle, "境界線を作り直している");

  root.unmount();
  await waitFrames(3);
  expect(document.querySelector("canvas") === null && !isLoopRunning(), "片付けが終わっていない");
});

testReact("新8パターンのReactフックがStrictModeで同期更新・静止停止・破棄できる", async (mount) => {
  let setPhase = (_phase: number): void => {};
  let swirlRefObj: React.RefObject<Swirl | null> | undefined;
  let beadRefObj: React.RefObject<Bead | null> | undefined;
  let wakeRefObj: React.RefObject<Wake | null> | undefined;
  let brimRefObj: React.RefObject<Brim | null> | undefined;
  let plumeRefObj: React.RefObject<Plume | null> | undefined;
  let bridgeRefObj: React.RefObject<Bridge | null> | undefined;
  let swellRefObj: React.RefObject<Swell | null> | undefined;
  let splashRefObj: React.RefObject<Splash | null> | undefined;

  function Showcase(): ReactElement {
    const [phase, update] = useState(0);
    setPhase = update;

    const swirlEl = useRef<HTMLDivElement>(null);
    const beadEl = useRef<HTMLDivElement>(null);
    const wakeEl = useRef<HTMLDivElement>(null);
    const brimEl = useRef<HTMLDivElement>(null);
    const plumeStage = useRef<HTMLDivElement>(null);
    const plumePanel = useRef<HTMLDivElement>(null);
    const plumeAnchor = useRef<HTMLDivElement>(null);
    const bridgeStage = useRef<HTMLDivElement>(null);
    const step1 = useRef<HTMLDivElement>(null);
    const step2 = useRef<HTMLDivElement>(null);
    const swellEl = useRef<HTMLDivElement>(null);
    const splashEl = useRef<HTMLDivElement>(null);

    swirlRefObj = useSwirl(swirlEl, {
      style: "ring",
      progress: phase === 0 ? 0.25 : 0.8,
      active: phase < 2,
    });
    beadRefObj = useBead(beadEl, phase === 0 ? 0 : 1, { style: "toggle" });
    wakeRefObj = useWake(wakeEl, { style: "trail", trigger: "manual" });
    brimRefObj = useBrim(brimEl, { trigger: "manual" });
    plumeRefObj = usePlume(plumeStage, phase === 1, {
      panel: plumePanel,
      anchor: plumeAnchor,
      style: "callout",
    });
    bridgeRefObj = useBridge(bridgeStage, {
      steps: [step1, step2],
      step: phase === 0 ? 0 : 1,
    });
    swellRefObj = useSwell(swellEl, {
      style: "meniscus",
      source: null,
      progress: phase === 0 ? 0.2 : 0.7,
    });
    splashRefObj = useSplash(splashEl, { style: "burst", trigger: "manual" });

    return (
      <div>
        <div ref={swirlEl} style={{ width: 80, height: 80 }} />
        <div ref={beadEl} style={{ width: 120, height: 32 }} />
        <div ref={wakeEl} style={{ width: 160, height: 80 }} />
        <div ref={brimEl} style={{ width: 120, height: 40, borderRadius: 12 }} />
        <div ref={plumeStage} style={{ position: "relative", width: 240, height: 140 }}>
          <div ref={plumePanel} style={{ position: "absolute", left: 20, top: 10, width: 180, height: 60 }} />
          <div ref={plumeAnchor} style={{ position: "absolute", left: 90, top: 100, width: 40, height: 24 }} />
        </div>
        <div ref={bridgeStage} style={{ display: "flex", gap: 40, width: 200, height: 60 }}>
          <div ref={step1} style={{ width: 24, height: 24 }} />
          <div ref={step2} style={{ width: 24, height: 24 }} />
        </div>
        <div ref={swellEl} style={{ width: 160, height: 80 }} />
        <div ref={splashEl} style={{ width: 120, height: 80 }} />
      </div>
    );
  }

  const root = mount(<Showcase />);
  await waitUntilIdle();
  expect(swirlRefObj!.current?.progress === 0.25, "useSwirl の初期 progress が一致しません");
  expect(beadRefObj!.current?.value === 0, "useBead の初期値が一致しません");
  expect(!plumeRefObj!.current?.isOpen, "usePlume の初期開閉が一致しません");
  expect(bridgeRefObj!.current?.step === 0, "useBridge の初期 step が一致しません");
  expect(Math.abs(swellRefObj!.current!.progress - 0.2) < 0.01, "useSwell の初期 progress が一致しません");

  flushSync(() => setPhase(1));
  wakeRefObj!.current?.move(80, 40);
  brimRefObj!.current?.focus(0.5);
  splashRefObj!.current?.burst(60, 40);
  await waitUntilIdle();

  expect(Math.abs((swirlRefObj!.current?.progress ?? 0) - 0.8) < 0.01, "useSwirl 更新後の progress が一致しません");
  expect((beadRefObj!.current?.value ?? 0) > 0.99, "useBead 更新後の値が一致しません");
  expect(plumeRefObj!.current!.isOpen && plumeRefObj!.current!.progress > 0.99, "usePlume が開いていません");
  expect(bridgeRefObj!.current?.step === 1, "useBridge の step が更新されていません");
  expect(Math.abs(swellRefObj!.current!.progress - 0.7) < 0.01, "useSwell 更新後の progress が一致しません");

  flushSync(() => setPhase(2));
  wakeRefObj!.current?.leave();
  brimRefObj!.current?.blur();
  await waitUntilIdle();
  expect(!plumeRefObj!.current?.isOpen && plumeRefObj!.current!.progress < 0.01, "usePlume が閉じていません");

  root.unmount();
  await waitFrames(3);
  expect(document.querySelectorAll("canvas").length === 0 && !isLoopRunning(), "アンマウント後に Canvas またはループが残っています");
});

type Handle<T> = React.RefObject<T | null>;

testReact("墨のパターンも，渡した値が変わると続けて動き，同じ値なら手元の変化を戻さない", async (mount) => {
  const handles = {} as {
    bleed: Handle<Bleed>;
    blot: Handle<Blot>;
    seam: Handle<Seam>;
    lens: Handle<Lens>;
    weir: Handle<Weir>;
  };
  let setPhase = (_phase: number): void => {};
  let rerender = (_count: number): void => {};
  function Showcase(): ReactElement {
    const [phase, updatePhase] = useState(0);
    const [count, updateCount] = useState(0);
    setPhase = updatePhase;
    rerender = updateCount;
    const refs = [useRef(null), useRef(null), useRef(null), useRef(null), useRef(null)] as const;
    const isFirst = phase === 0;
    handles.bleed = useBleed(refs[0], { progress: isFirst ? 0 : 0.6 });
    handles.blot = useBlot(refs[1], { progress: isFirst ? 0 : 0.4, origin: { x: 0.1, y: 0.1 } });
    handles.seam = useSeam(refs[2], { ratio: isFirst ? 0.5 : 0.8 });
    handles.lens = useLens(refs[3], { count: isFirst ? 3 : 6, activeIndex: isFirst ? 0 : 5 });
    handles.weir = useWeir(refs[4], { values: [isFirst ? 10 : 90], maxValue: 100 });
    return (
      <div data-count={count}>
        {refs.map((ref, index) => (
          <div key={index} ref={ref} style={{ width: 240, height: 60 }}>墨</div>
        ))}
      </div>
    );
  }
  const read = (): string => {
    const { bleed, blot, seam, lens, weir } = handles;
    return [
      bleed.current!.getSnapshot().progress,
      blot.current!.getSnapshot().progress,
      seam.current!.getSnapshot().ratio,
      lens.current!.getSnapshot().activeIndex,
      weir.current!.getSnapshot().values[0]!,
    ].map((value) => value.toFixed(1)).join();
  };
  const root = mount(<Showcase />);
  await waitUntilIdle();
  expect(read() === "0.0,0.0,0.5,0.0,0.1", `最初: ${read()}`);
  const first = handles.weir.current;
  flushSync(() => setPhase(1));
  await waitFrames(3);
  const middle = handles.weir.current!.getSnapshot().values[0]!;
  expect(middle > 0.1 && middle < 0.9, `途中の値: ${middle}`);
  await waitUntilIdle();
  expect(read() === "0.6,0.4,0.8,5.0,0.9", `変えたあと: ${read()}`);
  expect(handles.weir.current === first, "作り直されています");

  // 戻り値から直接動かしたあと，値を変えずに再レンダリングする．
  handles.bleed.current!.reveal();
  handles.blot.current!.spread({ x: 1, y: 1 });
  handles.seam.current!.pull(12);
  handles.lens.current!.setActive(2);
  handles.weir.current!.setValues([50]);
  await waitUntilIdle();
  flushSync(() => rerender(1));
  await waitUntilIdle();
  expect(read() === "1.0,1.0,0.8,2.0,0.5", `再レンダリングのあと: ${read()}`);
  expectClose(handles.seam.current!.getSnapshot().deflection, 12, 0.1, "引いたままのたわみ");
  root.unmount();
  await waitFrames(3);
  expect(document.querySelector("canvas") === null && !isLoopRunning(), "片付けが終わっていない");
});

testReact("照明は，open と target の ref に合わせて開き，移り，閉じる", async (mount) => {
  let well: Handle<Well> | undefined;
  let update = (_state: { open: boolean; step: number }): void => {};
  function Tour(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const first = useRef<HTMLDivElement>(null);
    const second = useRef<HTMLDivElement>(null);
    const [{ open, step }, setState] = useState({ open: false, step: 0 });
    update = setState;
    well = useWell(stage, { open, target: step === 0 ? first : second, padding: 0 });
    return (
      <div ref={stage} style={{ position: "relative", width: 400, height: 200 }}>
        <div ref={first} style={{ position: "absolute", left: 20, top: 30, width: 50, height: 40 }} />
        <div ref={second} style={{ position: "absolute", left: 300, top: 90, width: 80, height: 60 }} />
      </div>
    );
  }
  const read = (): string => {
    const { depth, rect } = well!.current!.getSnapshot();
    return [depth, rect.x, rect.y, rect.width, rect.height].map(Math.round).join();
  };
  const root = mount(<Tour />);
  await waitUntilIdle();
  expect(read().startsWith("0,"), `最初から開いています: ${read()}`);
  flushSync(() => update({ open: true, step: 0 }));
  await waitUntilIdle();
  expect(read() === "1,20,30,50,40", `1つ目: ${read()}`);
  flushSync(() => update({ open: true, step: 1 }));
  await waitUntilIdle();
  expect(read() === "1,300,90,80,60", `2つ目: ${read()}`);
  flushSync(() => update({ open: false, step: 1 }));
  await waitUntilIdle();
  expect(read().startsWith("0,"), `閉じていません: ${read()}`);
  root.unmount();
});

testReact("useLiquid は，値と項目が変わると続けて動き，名前が変わると付け直す", async (mount) => {
  let graph: Handle<LiquidAttachment> | undefined;
  let tabs: Handle<LiquidAttachment> | undefined;
  let update = (_state: { value: number; count: number; design: string }): void => {};
  function Page(): ReactElement {
    const graphRef = useRef<HTMLDivElement>(null);
    const tabsRef = useRef<HTMLDivElement>(null);
    const [{ value, count, design }, setState] = useState({
      value: 10,
      count: 2,
      design: "kpi-stat-card",
    });
    update = setState;
    graph = useLiquid(graphRef, design, { values: [value, 40], max: 100 });
    tabs = useLiquid(tabsRef, "tabs", { items: "button", value: count - 1 });
    return (
      <div>
        <div ref={graphRef} style={{ width: 240, height: 80 }} />
        <div ref={tabsRef} style={{ width: 400, height: 40 }}>
          {Array.from({ length: count }, (_, index) => <button key={index} id={`tab${index}`}>{index}</button>)}
        </div>
      </div>
    );
  }
  const root = mount(<Page />);
  await waitUntilIdle();
  const first = graph!.current!;
  const readValue = (): number => (graph!.current!.instance as Weir).getSnapshot().values[0]!;
  expectClose(readValue(), 0.1, 0.01, "最初の値");
  expect((tabs!.current!.instance as Flow).activeElement === find("tab1"), "最初のタブ");

  flushSync(() => update({ value: 90, count: 3, design: "kpi-stat-card" }));
  await waitUntilIdle();
  expectClose(readValue(), 0.9, 0.01, "変えたあとの値");
  expect(graph!.current === first, "値が変わっただけで，付け直されています");
  // 同じセレクタでも，増えた項目を見つける．
  expect((tabs!.current!.instance as Flow).activeElement === find("tab2"), "増えたタブ");

  first.trigger(0);
  await waitUntilIdle();
  flushSync(() => update({ value: 90, count: 3, design: "kpi-stat-card" }));
  await waitUntilIdle();
  expectClose(readValue(), 0, 0.01, "同じ値での再レンダリング");

  flushSync(() => update({ value: 90, count: 3, design: "progress" }));
  await waitUntilIdle();
  expect(graph!.current !== first && graph!.current!.pattern === "tide", "付け直されていません");
  expect(document.querySelectorAll("canvas").length === 2, "前のCanvasが残っています");
  root.unmount();
  await waitFrames(3);
  expect(document.querySelector("canvas") === null && !isLoopRunning(), "片付けが終わっていない");
});

testReact("usePlume は，閉じると同時にパネルとアンカーが外れても，その場所で縮む", async (mount) => {
  let update = (_isOpen: boolean): void => {};
  let plume: Handle<Plume> | undefined;
  function Popover(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const anchor = useRef<HTMLDivElement>(null);
    const [isOpen, setOpen] = useState(true);
    update = setOpen;
    plume = usePlume(stage, isOpen, { panel, anchor, fill: "#000", padding: 0, wobble: 0 });
    return (
      <div ref={stage} style={{ position: "relative", width: 500, height: 300 }}>
        {isOpen && (
          <>
            <div ref={panel} style={{ position: "absolute", left: 60, top: 80, width: 120, height: 60 }} />
            <div ref={anchor} style={{ position: "absolute", left: 100, top: 200, width: 40, height: 20 }} />
          </>
        )}
      </div>
    );
  }
  const root = mount(<Popover />);
  await waitUntilIdle();
  for (let round = 0; round < 2; round++) {
    const { left, top } = getCanvas().getBoundingClientRect();
    expectClose(findInk("row", top + 110)[0]!.start, left + 60, 1.5, "開いたときの左端");
    flushSync(() => update(false));
    for (let frame = 0; frame < 10; frame++) {
      await waitFrames(1);
      // パネルは横60〜180px，縦80〜140px，アンカーは縦200〜220pxにある．
      const columns = [20, 40, 120, 200, 260].map((x) => findInk("column", left + x));
      const isOutside = columns.some((ranges, index) => index !== 2 && ranges.length > 0);
      expect(!isOutside, "閉じる途中で，パネルの左右へはみ出しました");
      const ranges = columns[2]!.map(({ start, end }) => [start - top, end - top] as const);
      expect(
        ranges.every(([start, end]) => start >= 76 && end <= 224),
        `閉じる途中で，パネルとアンカーの間から上下へ外れました: ${ranges.join(" / ")}`,
      );
      expect(frame > 2 || ranges.length > 0, "縮む途中を見せずに消えています");
    }
    await waitUntilIdle();
    expect(plume!.current!.progress === 0, "閉じていません");
    flushSync(() => update(true));
    await waitUntilIdle();
  }
  root.unmount();
});

testReact("usePlume は，閉じている間にパネルを省くと，次は要素の全体に開く", async (mount) => {
  let update = (_state: { isOpen: boolean; hasPanel: boolean }): void => {};
  function Popover(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const [{ isOpen, hasPanel }, setState] = useState({ isOpen: false, hasPanel: true });
    update = setState;
    usePlume(stage, isOpen, {
      fill: "#000",
      padding: 0,
      wobble: 0,
      ...(hasPanel && { panel: { x: 20, y: 20, width: 60, height: 40 } }),
    });
    return <div ref={stage} style={{ position: "relative", width: 300, height: 160 }} />;
  }
  const root = mount(<Popover />);
  await waitUntilIdle();
  flushSync(() => update({ isOpen: true, hasPanel: false }));
  await waitUntilIdle();
  const { left, top } = getCanvas().getBoundingClientRect();
  const [ink] = findInk("row", top + 80);
  expectClose(ink!.start, left, 1.5, "左端");
  expectClose(ink!.end, left + 300, 1.5, "右端");
  root.unmount();
});

testReact("useWell は，target や open がどの順に変わっても，渡した内容に合わせる", async (mount) => {
  interface TourState {
    open: boolean | undefined;
    target: "first" | "none";
    isMounted: boolean;
  }
  let update = (_state: TourState): void => {};
  let well: Handle<Well> | undefined;
  function Tour(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const first = useRef<HTMLDivElement>(null);
    const [state, setState] = useState<TourState>({ open: true, target: "first", isMounted: true });
    update = setState;
    well = useWell(stage, {
      open: state.open,
      target: state.target === "first" ? first : null,
      padding: 0,
    });
    return (
      <div ref={stage} style={{ position: "relative", width: 400, height: 200 }}>
        {state.isMounted && (
          <div ref={first} style={{ position: "absolute", left: 20, top: 30, width: 50, height: 40 }} />
        )}
      </div>
    );
  }
  const readRect = (): string => {
    const { rect } = well!.current!.getSnapshot();
    return [rect.x, rect.y, rect.width, rect.height].map(Math.round).join();
  };
  const show = async (state: Partial<TourState>): Promise<void> => {
    flushSync(() => update({ open: true, target: "first", isMounted: true, ...state }));
    await waitUntilIdle();
  };
  const isOpen = (): boolean => well!.current!.getSnapshot().depth === 1;
  const root = mount(<Tour />);
  await waitUntilIdle();
  expect(isOpen() && readRect() === "20,30,50,40", `最初: ${readRect()}`);

  await show({ target: "none" });
  expect(isOpen() && readRect().endsWith(",0,0"), `対象を省いたあと: ${readRect()}`);
  await show({});
  expect(readRect() === "20,30,50,40", `対象を戻したあと: ${readRect()}`);
  await show({ open: false });
  await show({ target: "none" });
  expect(isOpen() && readRect().endsWith(",0,0"), `閉じてから省いたとき: ${readRect()}`);

  // 閉じると同時に対象が外れても，穴はその場所に残ったまま薄くなる．
  await show({});
  flushSync(() => update({ open: false, target: "first", isMounted: false }));
  for (let frame = 0; frame < 6; frame++) {
    await waitFrames(1);
    expect(readRect() === "20,30,50,40", `閉じる途中: ${readRect()}`);
  }
  await waitUntilIdle();

  // open を省いている間に手元で閉じても，次に true を渡すと開く．
  await show({});
  await show({ open: undefined });
  well!.current!.clear();
  await waitUntilIdle();
  await show({});
  expect(isOpen() && readRect() === "20,30,50,40", "手元で閉じたあとに開いていません");
  await show({ open: undefined });
  await show({ open: false });
  expect(well!.current!.getSnapshot().depth === 0, "open を省いたあとに閉じられていません");
  root.unmount();
});

testReact("useCrest と useDrip は，戻り値から動かせて，再レンダリングでは途中の状態を戻さない", async (mount) => {
  let crest: Handle<Crest> | undefined;
  let drip: Handle<Drip> | undefined;
  let update = (_color: string): void => {};
  function Player(): ReactElement {
    const meter = useRef<HTMLDivElement>(null);
    const badge = useRef<HTMLDivElement>(null);
    const [fill, setFill] = useState("#000");
    update = setFill;
    crest = useCrest(meter, { bands: 4, fill });
    drip = useDrip(badge, { style: "typing", fill });
    return (
      <div>
        <div ref={meter} style={{ width: 200, height: 60 }} />
        <div ref={badge} style={{ width: 200, height: 60 }} />
      </div>
    );
  }
  const root = mount(<Player />);
  await waitUntilIdle();
  const first = [crest!.current, drip!.current];
  expect(document.querySelectorAll("canvas").length === 2, "Canvasが2枚ではありません");
  crest!.current!.setValues([0.2, 0.8, 0.4, 0.1]);
  drip!.current!.setTyping(true);
  flushSync(() => update("#f00"));
  await waitFrames(30);
  expectClose(crest!.current!.getSnapshot().peak, 0.8, 0.01, "波形の最大値");
  expect(drip!.current!.getSnapshot().typing, "入力中の点が消えています");
  expect(crest!.current === first[0] && drip!.current === first[1], "作り直されています");
  root.unmount();
  await waitFrames(2);
  expect(crest!.current === null && drip!.current === null, "戻り値が残っています");
  expect(document.querySelectorAll("canvas").length === 0, "Canvasが残っています");
  expect(!isLoopRunning(), "ループが残っています");
});

/** props を差し替えて描き直せるように，コンポーネントを置く． */
function mountWithProps<Props extends object>(
  mount: Mount,
  Component: (props: Props) => ReactElement,
  initial: Props,
): { update(props: Props): void; unmount(): void } {
  let update!: (props: Props) => void;
  function Host(): ReactElement {
    const [props, setProps] = useState(initial);
    update = (next) => flushSync(() => setProps(next));
    return <Component {...props} />;
  }
  const root = mount(<Host />);
  return {
    update: (props) => update({ ...props }),
    unmount: () => root.unmount(),
  };
}

type ElementHolder = { readonly current: HTMLElement | null };

/** 要素に付いたCanvasの，上半分と下半分のどちらに墨があるか． */
function readInkHalves(id: string): string {
  const canvas = find(id).querySelector("canvas")!;
  const { data } = copyCanvas(canvas).getImageData(0, 0, canvas.width, canvas.height);
  const middle = data.length / 2;
  const isInk = (value: number, index: number): boolean => index % 4 === 3 && value > 128;
  const hasTop = data.subarray(0, middle).some(isInk);
  const hasBottom = data.subarray(middle).some(isInk);
  return `${hasTop ? "上" : ""}${hasBottom ? "下" : ""}`;
}

const PANEL = { position: "relative", width: 240, height: 80 } as const;

testReact("項目や点があとから増えると，足りずに止まっていた位置まで進む", async (mount) => {
  let bridge: Handle<Bridge>;
  let lens: Handle<Lens>;
  function Steps({ count, step }: { count: number; step: number }): ReactElement {
    const box = useRef<HTMLDivElement>(null);
    const dots = useRef<HTMLDivElement>(null);
    const items = [useRef(null), useRef(null), useRef(null), useRef(null)];
    bridge = useBridge(box, { steps: items.slice(0, count), step });
    lens = useLens(dots, { count, activeIndex: step });
    return (
      <div>
        <div ref={box} style={PANEL}>
          {items.slice(0, count).map((item, index) => (
            <i key={index} ref={item} style={{ ...CIRCLE, width: 20, height: 20, left: index * 60 }} />
          ))}
        </div>
        <div ref={dots} style={PANEL} />
      </div>
    );
  }
  const read = (): string => [bridge!.current!.step, lens!.current!.getSnapshot().activeIndex].join();
  const view = mountWithProps(mount, Steps, { count: 1, step: 2 });
  await waitUntilIdle();
  expect(read() === "0,0", `最初: ${read()}`);
  view.update({ count: 4, step: 2 });
  await waitUntilIdle();
  expect(read() === "2,2", `増やしたあと: ${read()}`);

  // 足りている間に手元で動かした位置は，項目の数が変わっても戻さない．
  bridge!.current!.toStep(1);
  lens!.current!.setActive(1);
  view.update({ count: 3, step: 2 });
  await waitUntilIdle();
  expect(read() === "1,1", `減らしたあと: ${read()}`);

  // 途中の位置を小数で示したときも，足りずに止まっていれば合わせ直す．
  view.update({ count: 2, step: 1.5 });
  await waitUntilIdle();
  expect(read() === "1,1", `足りない間: ${read()}`);
  view.update({ count: 4, step: 1.5 });
  await waitUntilIdle();
  expect(read() === "1.5,1.5", `小数の位置: ${read()}`);
  view.unmount();
});

testReact("useSwell は，source の ref があとから決まったり替わったりしても付いていく", async (mount) => {
  let swell: Handle<Swell>;
  function Surface({ source }: { source: ElementHolder }): ReactElement {
    const box = useRef<HTMLDivElement>(null);
    swell = useSwell(box, { style: "meniscus", source });
    return <div ref={box} style={PANEL} />;
  }
  // 囲む要素の ref は，中のコンポーネントの準備が終わったあとに決まる．
  function Page({ which }: { which: "first" | "second" | "none" }): ReactElement {
    const first = useRef<HTMLDivElement>(null);
    const second = useRef<HTMLDivElement>(null);
    const empty = useRef<HTMLDivElement>(null);
    const scroller = { height: 60, overflow: "auto" } as const;
    return (
      <div>
        <div id="first" ref={first} style={scroller}>
          <Surface source={{ first, second, none: empty }[which]} />
          <div style={{ height: 400 }} />
        </div>
        <div id="second" ref={second} style={scroller}>
          <div style={{ height: 400 }} />
        </div>
      </div>
    );
  }
  const scroll = async (id: string, place: number): Promise<number> => {
    const element = find(id);
    element.scrollTop = (element.scrollHeight - element.clientHeight) * place;
    await waitFrames(3);
    await waitUntilIdle();
    return swell!.current!.progress;
  };
  const view = mountWithProps(mount, Page, { which: "first" });
  await waitFrames(3);
  const first = swell!.current;
  // 割合の既定値（0.5）と区別できる位置で確かめる．
  expectClose(await scroll("first", 0.8), 0.8, 0.05, "最初の対象");
  view.update({ which: "second" });
  await waitFrames(3);
  await waitUntilIdle();
  expectClose(swell!.current!.progress, 0, 0.05, "替えた直後の対象の位置");
  expectClose(await scroll("second", 1), 1, 0.05, "替えた対象");
  expectClose(await scroll("first", 0), 1, 0.05, "前の対象に反応しています");
  view.update({ which: "none" });
  await waitFrames(3);
  expectClose(await scroll("second", 0), 1, 0.05, "対象がないのに反応しています");
  expect(swell!.current === first, "作り直されています");
  view.unmount();
});

testReact("作るときにしか決められない設定が変わると，作り直して反映する", async (mount) => {
  let bleed: Handle<Bleed>;
  let crest: Handle<Crest>;
  let veil: Handle<Veil>;
  interface Props {
    target: "all" | "first" | "second";
    bands: number;
    edge: "top" | "bottom";
  }
  function Card({ target, bands, edge }: Props): ReactElement {
    const box = useRef<HTMLDivElement>(null);
    const meter = useRef<HTMLDivElement>(null);
    const sheet = useRef<HTMLDivElement>(null);
    const first = useRef<HTMLParagraphElement>(null);
    const second = useRef<HTMLParagraphElement>(null);
    bleed = useBleed(box, { target: { all: undefined, first, second }[target], progress: 1, fill: "#000" });
    crest = useCrest(meter, { bands });
    veil = useVeil(sheet, 0.5, { edge, fill: "#000" });
    return (
      <div>
        <div id="text" ref={box} style={{ ...PANEL, color: "transparent" }}>
          <p ref={first} style={{ position: "absolute", top: 0, margin: 0 }}>上の行</p>
          <p ref={second} style={{ position: "absolute", top: 50, margin: 0 }}>下の行</p>
        </div>
        <div ref={meter} style={PANEL} />
        <div id="sheet" ref={sheet} style={PANEL} />
      </div>
    );
  }
  const view = mountWithProps<Props>(mount, Card, { target: "first", bands: 8, edge: "top" });
  await waitUntilIdle();
  expect(readInkHalves("text") === "上", `target が first: ${readInkHalves("text")}`);
  expect(readInkHalves("sheet") === "上", `edge が top: ${readInkHalves("sheet")}`);
  const before = [bleed!.current, crest!.current, veil!.current];
  view.update({ target: "first", bands: 8, edge: "top" });
  expect(
    before.every((handle, index) => handle === [bleed!.current, crest!.current, veil!.current][index]),
    "同じ設定なのに作り直しています",
  );
  view.update({ target: "second", bands: 16, edge: "bottom" });
  await waitUntilIdle();
  expect(readInkHalves("text") === "下", `target が second: ${readInkHalves("text")}`);
  expect(readInkHalves("sheet") === "下", `edge が bottom: ${readInkHalves("sheet")}`);
  expect(crest!.current!.getSnapshot().bands === 16, "bands が変わっていません");
  view.update({ target: "all", bands: 16, edge: "bottom" });
  await waitUntilIdle();
  expect(readInkHalves("text") === "上下", `target なし: ${readInkHalves("text")}`);
  expect(document.querySelectorAll("canvas").length === 3, "前のCanvasが残っています");
  view.unmount();
  expect(document.querySelector("canvas") === null, "Canvasが残っています");
});

testReact("渡すのをやめた設定は，既定に戻る", async (mount) => {
  let weir: Handle<Weir>;
  let blot: Handle<Blot>;
  function Chart({ isPlain }: { isPlain: boolean }): ReactElement {
    const chart = useRef<HTMLDivElement>(null);
    const cover = useRef<HTMLDivElement>(null);
    const text = useRef<HTMLDivElement>(null);
    weir = useWeir(chart, { values: [50, 100], ...(!isPlain && { maxValue: 200 }) });
    blot = useBlot(cover, isPlain ? {} : { layer: "back", reveal: true, origin: { x: 0.2, y: 0.2 } });
    useBleed(text, { style: "redact", progress: 1, ...(!isPlain && { fill: "rgba(0, 0, 0, 0.2)" }) });
    return (
      <div>
        <div ref={chart} style={PANEL} />
        <div id="cover" ref={cover} style={PANEL} />
        <div id="redacted" ref={text} style={PANEL}>伏せる文章</div>
      </div>
    );
  }
  const readMaxAlpha = (): number => {
    const canvas = find("redacted").querySelector("canvas")!;
    const { data } = copyCanvas(canvas).getImageData(0, 0, canvas.width, canvas.height);
    return data.reduce((max, value, index) => (index % 4 === 3 ? Math.max(max, value) : max), 0);
  };
  const readLayer = (): string => find("cover").querySelector("canvas")!.style.zIndex;
  const view = mountWithProps(mount, Chart, { isPlain: false });
  await waitUntilIdle();
  expect(weir!.current!.getSnapshot().values.join() === "0.25,0.5", "最初の最大値");
  expect(readLayer() === "-1" && readMaxAlpha() < 128, `最初: ${readLayer()} ${readMaxAlpha()}`);
  const first = weir!.current;
  view.update({ isPlain: true });
  await waitUntilIdle();
  expect(weir!.current!.getSnapshot().values.join() === "0.5,1", "最大値が自動に戻っていません");
  expect(readLayer() !== "-1", "重なりが戻っていません");
  expect(!blot!.current!.getSnapshot().reveal, "reveal が戻っていません");
  expect(readMaxAlpha() > 250, `黒塗りが透けています: ${readMaxAlpha()}`);
  expect(weir!.current === first, "作り直されています");
  view.unmount();
});

testReact("同じ内容の再レンダリングでは，動かさず，手元の変化も戻さない", async (mount) => {
  let tide: Handle<Tide>;
  let flow: Handle<Flow>;
  let veil: Handle<Veil>;
  let bleed: Handle<Bleed>;
  interface Props {
    count: number;
    share?: number;
    shift?: number;
  }
  function Board({ count, share = 1, shift = 0 }: Props): ReactElement {
    const votes = useRef<HTMLDivElement>(null);
    const tabs = useRef<HTMLDivElement>(null);
    const tab = useRef<HTMLButtonElement>(null);
    const emptyTabs = useRef<HTMLDivElement>(null);
    const sheet = useRef<HTMLDivElement>(null);
    const text = useRef<HTMLDivElement>(null);
    tide = useTide(votes, [share, 1], { colors: ["#f00", "#00f"] });
    flow = useFlow(tabs, tab, { fill: "#000" });
    useFlow(emptyTabs, null);
    veil = useVeil(sheet, 0, { fill: "#000" });
    // 計算に失敗した値（NaN）を渡し続けている場合．
    bleed = useBleed(text, { progress: Number.NaN });
    return (
      <div data-count={count}>
        <div ref={votes} style={PANEL} />
        <div ref={tabs} style={PANEL}>
          <button ref={tab} style={{ position: "absolute", left: 20 + shift, top: 20 }}>タブ</button>
        </div>
        <div ref={emptyTabs} style={PANEL} />
        <div ref={sheet} style={PANEL} />
        <div ref={text} style={PANEL}>文章</div>
      </div>
    );
  }
  const view = mountWithProps<Props>(mount, Board, { count: 0 });
  await waitUntilIdle();
  tide!.current!.to([3, 1]);
  veil!.current!.open();
  bleed!.current!.reveal();
  await waitUntilIdle();
  let notified = 0;
  tide!.current!.onUpdate(() => notified++);
  veil!.current!.onUpdate(() => notified++);
  view.update({ count: 1 });
  expect(!isLoopRunning(), "同じ内容なのに描画が始まっています");
  await waitFrames(3);
  expect(notified === 0, `同じ内容なのに通知が${notified}回届いています`);
  expectClose(tide!.current!.shares[0]!, 0.75, 0.001, "手元で変えた割合");
  expectClose(veil!.current!.progress, 1, 0.001, "手元で開いた膜");
  expectClose(bleed!.current!.getSnapshot().progress, 1, 0.001, "手元で出した墨");

  // 値や，選ばれている要素の位置が変われば，続けて動く．
  view.update({ count: 1, share: 0 });
  expect(isLoopRunning(), "割合が変わったのに動いていません");
  await waitUntilIdle();
  expectClose(tide!.current!.shares[0]!, 0, 0.001, "渡した割合");
  view.update({ count: 1, share: 0, shift: 80 });
  expect(isLoopRunning(), "選ばれている要素が動いたのに追いかけていません");
  await waitUntilIdle();
  expect(flow!.current!.activeElement !== null, "選択が外れています");
  view.unmount();
});

testReact("useFluidShape は，渡す液体が替わると，新しい液体に移る", async (mount) => {
  function Stage({ isSecond }: { isSecond: boolean }): ReactElement {
    const firstBox = useRef<HTMLDivElement>(null);
    const secondBox = useRef<HTMLDivElement>(null);
    const item = useRef<HTMLDivElement>(null);
    const first = useFluid(firstBox, { fill: "#000" });
    const second = useFluid(secondBox, { fill: "#000" });
    useFluidShape(isSecond ? second : first, item);
    return (
      <div>
        <div id="one" ref={firstBox} style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }} />
        <div id="two" ref={secondBox} style={{ position: "absolute", left: 0, top: 0, width: 200, height: 100 }} />
        <div ref={item} style={{ ...CIRCLE, left: 40, top: 20 }} />
      </div>
    );
  }
  const readOwners = (): string =>
    ["one", "two"].filter((id) => readInkHalves(id) !== "").join();
  const view = mountWithProps(mount, Stage, { isSecond: false });
  await waitUntilIdle();
  expect(readOwners() === "one", `最初: ${readOwners()}`);
  view.update({ isSecond: true });
  await waitUntilIdle();
  expect(readOwners() === "two", `替えたあと: ${readOwners()}`);
  view.unmount();
});
