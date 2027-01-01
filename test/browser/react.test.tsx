import { StrictMode, useRef, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { isLoopRunning } from "../../src/core/index.js";
import type { Fluid } from "../../src/fluid/index.js";
import type { Tide } from "../../src/tide/index.js";
import { useDrag, useFluid, useFluidShape, useMotion, useTide } from "../../src/react/index.js";
import {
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
