// UIlearn（300種）と UIサンプル（25カテゴリ）のUIデザインを，21種の液体パターンに対応付ける一覧．

export type LiquidPatternName =
  | "fluid"
  | "flow"
  | "ripple"
  | "veil"
  | "tide"
  | "swirl"
  | "bead"
  | "wake"
  | "brim"
  | "plume"
  | "bridge"
  | "swell"
  | "splash"
  | "bleed"
  | "blot"
  | "crest"
  | "seam"
  | "well"
  | "lens"
  | "weir"
  | "drip";

/**
 * 付けたあとに，何に反応して動くか．
 * "ambient" は常に動き，"manual" は値や項目を渡したときか，trigger を呼んだときだけ動く．
 */
export type LiquidInteraction =
  | "click"
  | "hover"
  | "focus"
  | "toggle"
  | "drag"
  | "scroll"
  | "ambient"
  | "manual";
export type LiquidCatalogSource = "uilearn" | "uisample";

export interface LiquidRecipe {
  readonly design: string;
  readonly pattern: LiquidPatternName;
  readonly style?: string | undefined;
  readonly interaction: LiquidInteraction;
  /** 値を渡さないときに表す割合（0〜1）．省いた型は 0 から始まる． */
  readonly initialLevel?: number | undefined;
  readonly source: LiquidCatalogSource;
}

interface RecipeGroup {
  readonly pattern: LiquidPatternName;
  readonly style?: string | undefined;
  readonly interaction: LiquidInteraction;
  readonly initialLevel?: number | undefined;
  readonly uilearn: readonly string[];
  readonly uisample: readonly string[];
}

const RECIPE_GROUPS: readonly RecipeGroup[] = [
  {
    pattern: "fluid",
    interaction: "manual",
    uilearn: [
      "fab", "speed-dial", "expandable-fab", "radial-menu", "bento-menu",
      "avatar-group", "floating-toolbar", "docking-panel", "kanban-board",
    ],
    uisample: [],
  },
  {
    pattern: "flow",
    interaction: "click",
    uilearn: [
      "tabs", "segmented", "bottom-nav", "sidebar-nav", "navbar", "sub-nav",
      "breadcrumbs", "anchor-nav", "navigation-rail", "tab-scroll", "bottom-app-bar",
      "segmented-tabs", "sub-nav-tabs", "segmented-nav", "tab-badge-nav",
      "swipe-tabs", "tab-overflow-menu", "toggle-button-group", "radio", "radio-card",
      "listbox", "filter-builder", "facet-filter",
    ],
    uisample: ["nav"],
  },
  {
    pattern: "ripple",
    style: "ink",
    interaction: "click",
    uilearn: [
      "hamburger", "kebab-menu", "meatballs-menu", "back-to-top", "skip-link",
      "chips", "split-button", "copy-button", "icon-button", "ghost-button",
      "long-press-button", "star-rating", "emoji-reaction", "csat-rating",
      "nps-score", "rating-heart", "double-tap-heart", "reaction-picker",
    ],
    uisample: ["button", "icon"],
  },
  {
    pattern: "veil",
    interaction: "toggle",
    uilearn: [
      "bottom-sheet", "side-drawer", "drawer-bottom", "drawer-right", "drawer-modal-peek",
      "edge-swipe-back", "pull-to-refresh", "accordion", "collapsible-panel",
      "foldable-section", "curtain-banner", "alert-banner", "cookie-banner",
      "cookie-consent-banner", "maintenance-banner", "top-ribbon", "swipe-action",
      "swipe-action-row", "drag-slider-unlock",
    ],
    uisample: ["mobile"],
  },
  {
    pattern: "tide",
    interaction: "manual",
    uilearn: [
      "progress", "segmented-progress", "usage-meter", "free-shipping-meter",
      "battery-indicator", "password-strength-meter", "countdown-timer",
      "stacked-bar", "bullet-chart", "funnel-chart", "gantt-bar", "gantt-chart",
      "pricing-table", "comparison-pricing-table",
    ],
    uisample: [],
  },
  {
    pattern: "swirl",
    style: "ring",
    interaction: "ambient",
    uilearn: [
      "spinner", "circular-progress", "indeterminate-progress", "loading-button",
      "status-dot", "hotspot-beacon", "live-badge", "offline-indicator",
      "security-shield-badge", "trust-badge",
    ],
    uisample: ["loader", "loop", "ambient"],
  },
  {
    pattern: "swirl",
    style: "shimmer",
    interaction: "ambient",
    uilearn: ["skeleton"],
    uisample: [],
  },
  {
    pattern: "bead",
    style: "toggle",
    interaction: "toggle",
    uilearn: [
      "toggle", "theme-toggle-switch", "checkbox", "checkbox-card",
      "dual-slider", "number-stepper", "currency-stepper", "quantity-pill",
      "wheel-picker", "rotary-knob", "video-chapter-bar", "minimap-scroller",
    ],
    uisample: [],
  },
  {
    pattern: "bead",
    style: "track",
    interaction: "toggle",
    uilearn: ["range-slider"],
    uisample: [],
  },
  {
    pattern: "wake",
    style: "magnet",
    interaction: "hover",
    uilearn: [
      "hover-card", "card-ui", "glassmorphism-card", "parallax-card", "bento-grid",
      "masonry-grid", "dashboard-grid", "hero-section", "cta-banner", "xy-pad",
      "signature-pad", "color-picker", "gradient-picker", "pattern-matrix",
      "file-preview-card", "map-marker",
    ],
    uisample: ["hover", "fancy", "card", "experimental"],
  },
  {
    pattern: "brim",
    interaction: "focus",
    uilearn: [
      "text-field", "floating-label", "textarea", "search-bar", "expandable-search-bar",
      "autocomplete", "scoped-search", "otp-input", "pincode-lock", "password-field",
      "phone-input", "phone-country-select", "currency-input", "credit-card-input",
      "credit-card-formatter", "postal-code-autofill", "furigana-input", "era-converter",
      "masked-input", "coupon-code-input", "clearable-input", "inline-edit",
      "inline-quick-edit", "mention-input", "tag-input", "token-tag-input",
      "focus-ring", "date-picker", "time-picker", "date-range-picker", "time-slot-grid",
      "font-selector", "wysiwyg-editor", "command-palette", "command-bar",
      "quick-switcher", "fieldset-group",
    ],
    uisample: ["state"],
  },
  {
    pattern: "plume",
    style: "callout",
    interaction: "toggle",
    uilearn: [
      "tooltip", "popover", "popconfirm", "dropdown", "context-menu", "mega-menu",
      "breadcrumb-dropdown", "cascader", "tree-select", "multi-select",
      "drilldown-menu", "long-press-menu", "notification-bell", "notification-stack",
      "toast", "snackbar-undo", "coach-mark", "audio-playback-bubble", "chat-bubble",
    ],
    uisample: [],
  },
  {
    pattern: "bridge",
    interaction: "manual",
    uilearn: [
      "stepper", "stepper-vertical", "timeline", "tree-view", "org-chart",
      "node-flow-canvas", "sankey-diagram", "onboarding-checklist",
      "step-progress-checklist", "transfer-list", "activity-feed", "diff-viewer",
    ],
    uisample: [],
  },
  {
    pattern: "swell",
    style: "meniscus",
    interaction: "scroll",
    uilearn: [
      "scroll-area", "infinite-scroll", "infinite-scroll-container", "sticky-header",
      "sticky-sub-header", "sticky-anchor-bar", "sticky-cta-bar",
      "sticky-side-navigation", "collapsing-header", "scrollspy", "in-page-toc",
      "terms-scroll-agree", "virtual-list-viewport", "marquee-ticker",
      "live-stock-ticker", "log-console", "footer-sitemap", "multi-column-footer",
    ],
    uisample: ["scroll"],
  },
  {
    pattern: "splash",
    style: "burst",
    interaction: "click",
    uilearn: [
      "confetti-feedback", "confetti-burst", "file-dropzone", "drag-drop-reorder",
      "column-reorder-table", "streak-counter", "unread-count-badge",
    ],
    uisample: ["feedback", "attention"],
  },
  {
    pattern: "bleed",
    style: "marker",
    interaction: "hover",
    uilearn: [
      "scratch-card", "watermark", "kbd-shortcut", "code-block",
      "json-viewer", "read-receipt", "description-list", "data-table",
      "inline-editable-table", "pivot-table", "feature-matrix", "leaderboard",
      "contact-list",
    ],
    uisample: ["typography", "text"],
  },
  {
    // 値を渡さなくても，隠れた状態から始める．
    pattern: "bleed",
    style: "redact",
    interaction: "hover",
    initialLevel: 1,
    uilearn: ["spoiler-blur"],
    uisample: [],
  },
  {
    pattern: "blot",
    style: "bleed",
    interaction: "toggle",
    uilearn: [
      "modal", "announcement-modal", "dialog-backdrop-blur", "lightbox", "flip-card",
      "story-viewer", "stories-bar", "split-screen-login", "empty-state-ui",
      "no-results-state", "empty-cart-state", "picture-in-picture",
    ],
    uisample: ["entrance", "exit", "transition", "3d"],
  },
  {
    pattern: "crest",
    style: "bars",
    interaction: "manual",
    uilearn: [
      "voice-input", "voice-record-button", "audio-visualizer-bars",
      "waveform-scrubber", "media-player", "media-object",
    ],
    uisample: [],
  },
  {
    pattern: "seam",
    style: "notch",
    interaction: "drag",
    uilearn: [
      "split-pane", "divider", "resizable-box", "master-detail", "holy-grail-layout",
      "swimlane", "inspector-panel", "compare-slider-vertical", "image-comparison",
      "pan-zoom-container", "aspect-ratio-box", "aspect-ratio-embed", "fixed-bottom-bar",
    ],
    uisample: [],
  },
  {
    pattern: "well",
    style: "spotlight",
    interaction: "toggle",
    uilearn: [
      "onboarding-walkthrough", "coachmark-tour", "skip-navigation-link",
      "alphabet-index", "alphabet-indexer", "quick-jump", "floating-nav",
      "back-button-bar",
    ],
    uisample: [],
  },
  {
    pattern: "lens",
    style: "worm",
    interaction: "hover",
    uilearn: [
      "pagination", "dot-indicator", "carousel", "carousel-hero", "stacked-cards-carousel",
      "thumbnail-carousel", "stack-list", "rich-avatar-group", "status-bar",
    ],
    uisample: [],
  },
  {
    pattern: "lens",
    style: "dock",
    interaction: "hover",
    uilearn: ["dock-bar", "dock-magnifier", "floating-dock-bar"],
    uisample: [],
  },
  {
    pattern: "weir",
    style: "bars",
    interaction: "manual",
    uilearn: [
      "kpi-stat-card", "multi-level-pie", "radar-chart",
      "heatmap-calendar", "calendar-view", "waterfall-chart", "treemap-chart",
      "scatter-plot", "uptime-bars", "trend-badge",
    ],
    uisample: ["data"],
  },
  {
    pattern: "weir",
    style: "sparkline",
    interaction: "manual",
    uilearn: ["kpi-metric-trend", "sparkline-chart"],
    uisample: [],
  },
  {
    pattern: "weir",
    style: "arc",
    interaction: "manual",
    uilearn: ["gauge-meter", "speedometer-gauge", "donut-chart"],
    uisample: [],
  },
  {
    pattern: "drip",
    style: "trace",
    interaction: "click",
    uilearn: ["status-pill", "ribbon-badge", "countdown-badge"],
    uisample: ["alerts"],
  },
  {
    pattern: "drip",
    style: "badge",
    interaction: "click",
    uilearn: ["badge"],
    uisample: [],
  },
];

const RECIPE_MAP = new Map<string, LiquidRecipe>();
const ALL_RECIPES: LiquidRecipe[] = [];

for (const group of RECIPE_GROUPS) {
  for (const design of group.uilearn) {
    const recipe: LiquidRecipe = {
      design,
      pattern: group.pattern,
      style: group.style,
      interaction: group.interaction,
      initialLevel: group.initialLevel,
      source: "uilearn",
    };
    RECIPE_MAP.set(design, recipe);
    ALL_RECIPES.push(recipe);
  }
  for (const design of group.uisample) {
    const recipe: LiquidRecipe = {
      design,
      pattern: group.pattern,
      style: group.style,
      interaction: group.interaction,
      initialLevel: group.initialLevel,
      source: "uisample",
    };
    RECIPE_MAP.set(design, recipe);
    ALL_RECIPES.push(recipe);
  }
}

/** カタログに登録されているUIデザイン・アニメーションカテゴリ総数． */
export const LIQUID_DESIGN_COUNT = ALL_RECIPES.length;

/** 指定IDがカタログに登録されているか返す． */
export function hasLiquidRecipe(design: string): boolean {
  return RECIPE_MAP.has(design);
}

/** 指定UIデザインIDに対応する液状アニメーションレシピを返す（未知IDはrippleへフォールバック）． */
export function getLiquidRecipe(design: string): LiquidRecipe {
  const found = RECIPE_MAP.get(design);
  if (found) {
    return found;
  }
  return {
    design,
    pattern: "ripple",
    style: "ink",
    interaction: "click",
    source: "uilearn",
  };
}

/** 登録済みの全UIデザインレシピを一覧取得する． */
export function listLiquidDesigns(filter?: {
  pattern?: LiquidPatternName;
  source?: LiquidCatalogSource;
}): readonly LiquidRecipe[] {
  if (!filter) {
    return ALL_RECIPES;
  }
  return ALL_RECIPES.filter((item) => {
    if (filter.pattern !== undefined && item.pattern !== filter.pattern) {
      return false;
    }
    if (filter.source !== undefined && item.source !== filter.source) {
      return false;
    }
    return true;
  });
}
