// OSの「視差効果を減らす」設定を読む．読み込み時ではなく，最初に必要になったときに調べる．

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let query: MediaQueryList | undefined;

/** 動きを減らす設定が有効かどうか．設定の変更は次の呼び出しから反映される． */
export function prefersReducedMotion(): boolean {
  if (!query && typeof matchMedia === "function") {
    query = matchMedia(REDUCED_MOTION_QUERY);
  }
  return query?.matches ?? false;
}
