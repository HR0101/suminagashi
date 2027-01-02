// 配布物 dist/ が package.json の exports 通りに解決・読込できるかを検証する．
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const EXPECTED_EXPORTS = {
  ".": [
    "animate",
    "enableDrag",
    "VelocityTracker",
    "SpringValue",
    "DEFAULT_SPRING",
    "SPRING_PRESETS",
    "fromPhysicalSpring",
    "toPhysicalSpring",
    "startTask",
    "stopTask",
    "isLoopRunning",
    "prefersReducedMotion",
    "onReducedMotionChange",
  ],
  "./fluid": [
    "createFluid",
    "Fluid",
    "FluidSurface",
    "traceContour",
    "sampleField",
    "createStrand",
    "prepareStrand",
  ],
  "./flow": ["createFlow", "Flow"],
  "./ripple": ["createRipple", "Ripple"],
  "./veil": ["createVeil", "Veil"],
  "./tide": ["createTide", "Tide"],
  "./react": [
    "useMotion",
    "useDrag",
    "useFluid",
    "useFluidShape",
    "useFlow",
    "useRipple",
    "useVeil",
    "useTide",
  ],
};

const packageJson = JSON.parse(await readFile("package.json", "utf8"));

for (const [subpath, entry] of Object.entries(packageJson.exports)) {
  if (subpath === "./package.json") {
    continue;
  }
  await access(entry.types);
  await access(entry.import);
  const mod = await import(pathToFileURL(resolve(entry.import)).href);
  const expectedNames = EXPECTED_EXPORTS[subpath] ?? [];
  for (const symbol of expectedNames) {
    assert.ok(symbol in mod, `${subpath} に公開シンボル ${symbol} がありません`);
  }
  console.log(`検証OK: ${subpath} (${expectedNames.length} シンボル)`);
}
