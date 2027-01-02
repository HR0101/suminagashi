// OSの「視差効果を減らす」設定を読む．読み込み時ではなく，最初に必要になったときに調べる．

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let query: MediaQueryList | undefined;
let cachedMatchMedia: typeof matchMedia | undefined;
const listeners = new Set<(reduced: boolean) => void>();

function handleQueryChange(): void {
  const reduced = query?.matches ?? false;
  for (const listener of [...listeners]) {
    listener(reduced);
  }
}

function getQuery(): MediaQueryList | undefined {
  const currentMatchMedia = typeof matchMedia === "function" ? matchMedia : undefined;
  if (currentMatchMedia !== cachedMatchMedia) {
    if (listeners.size > 0 && typeof query?.removeEventListener === "function") {
      query.removeEventListener("change", handleQueryChange);
    }
    cachedMatchMedia = currentMatchMedia;
    query = currentMatchMedia?.(REDUCED_MOTION_QUERY);
    if (listeners.size > 0 && typeof query?.addEventListener === "function") {
      query.addEventListener("change", handleQueryChange);
    }
  }
  return query;
}

/** 動きを減らす設定が有効かどうか．設定の変更は次の呼び出しから反映される． */
export function prefersReducedMotion(): boolean {
  return getQuery()?.matches ?? false;
}

/**
 * OSの「視差効果を減らす」設定が変わったときに呼ばれる関数を登録する．
 * @param listener 設定変更後の真偽値を受け取るコールバック．
 * @returns 購読を解除する関数．
 */
export function onReducedMotionChange(listener: (reduced: boolean) => void): () => void {
  const target = getQuery();
  if (listeners.size === 0 && typeof target?.addEventListener === "function") {
    target.addEventListener("change", handleQueryChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof query?.removeEventListener === "function") {
      query.removeEventListener("change", handleQueryChange);
    }
  };
}
