# GanCook v2 — Design System, Motion & Mobile PWA Specification

> **Status**: Implementation-Ready Spec · **Target Stack**: Rust (Axum) Backend + React 19 / TypeScript / Tailwind CSS v4 / `motion/react` Mobile-First PWA
> **Synthesized Sources**:
> 1. **Hugging Face `DESIGN.md`** (`getdesign.md/huggingface/design-md`) — Color grammar, cool slate-ink neutral ramp, crisp hairline cards, `Source Sans 3` + `IBM Plex Mono` pairing, warm golden-amber accent, dark `Hero Night` surfaces.
> 2. **Jakub Krehel Motion & UI Craft** (`github.com/jakubkrehel/skills`) — Motion restraint, duration-based zero-bounce springs, exact press/icon/exit values, concentric radii, layered shadow rings, image outlines, theme-switch suppression, measured WCAG contrast.
> 3. **Calends Reference** (`calends.date` & `d:/AI/antigravity/Servers/calends`) — Calm density, `0.5px`/`1px` hairline elevation, `corner-shape: superellipse(1.25)` progressive curvature, CJK `text-autospace`, frosted floating dock, anti-flicker loading toasts, `morphPath` SVG interpolation.
> 4. **Panelo UI** (`paneloui.com/components`) — Clean minimal cards, 3-token semantic tone pills, pill segmented controls, activity heatmaps, appearance settings, crisp skeleton loaders.
> 5. **AnimateIcons** (`animateicons.in` / `github.com/Avijit07x/animateicons`) — `motion/react` `m.svg` sub-path micro-animations with `transformBox: "view-box"`, `forwardRef` imperative handles, and `useReducedMotion()`.
> 6. **Claude Docs & Magpie Micro-Interactions** — Copy-to-checkmark spring morphs, shared-element sliding indicators, subtle `1px` specular top sheen, restrained golden shimmer on celebratory moments, zero-jank disclosures.
> 7. **Modern Web Guidance** (`modern-web-guidance@latest`) — Native `<dialog>` + `overscroll-behavior: contain`, `[popover]`, `@starting-style` + `transition-behavior: allow-discrete` + `overlay`, View Transitions, `color-scheme` + `light-dark()`, scroll-driven edge masks, `dvh`, IME-safe forms, standard PWA manifest/SW caching.

---

## 1. Visual Philosophy & Identity

GanCook v2 is a **family meal planning, ordering, prep, photo-voting, and kitchen-chores PWA**. It adopts Hugging Face's **editorial tool-first clarity** (pure white cards on a whisper-soft neutral canvas, cool slate-ink typography, crisp 1px hairlines, monospaced numbers/dates) combined with Calends' **calm, tactile physicality**, and warms the experience for food and home cooking through **Hugging Face's signature Golden Amber** (`#ffd230` / `#b45309` / `#fff8e6`) and **appetizing, restrained kitchen role washes**.

### Core Design Pillars
1. **Tool Clarity Before Decoration**: Surfaces stay ultra-clean (`#ffffff` cards on `#f9fafb` canvas in light; `#111827` cards on `#0b0f19` canvas in dark). Food photography, avatars, and semantic kitchen roles carry the warmth — chrome never competes with the dishes.
2. **Crisp Action Hierarchy**: Primary structural CTAs use Hugging Face's high-contrast **Action Ink** (`#101828` light / `#f9fafb` dark), while **Golden Amber** serves as the signature brand highlight (hero badge, active ratings, winning dish crown, warm kitchen CTA accents, focus/selected accents). Exactly **one** primary filled action per screen or sheet.
3. **Calm, Purposeful Motion**: Everyday interactions (typing, filtering, switching list tabs) are instantaneous or `<= 150ms`. Expressive physics and delight (3D Home↔Outing icon flip, Money-Burst fireworks, Cozy Sparkle coin gather, winning photo crown pop) are reserved for infrequent, emotionally meaningful moments.
4. **Native-Feeling Mobile Ergonomics**: Touch targets `>= 44px`, safe-area-aware floating frosted dock, `16px+` inputs to prevent iOS zoom, direct-overlay `<input type="file">` for Mobile Chrome/Safari camera reliability, and hardware-composited animations respecting `prefers-reduced-motion`.

---

## 2. Design Tokens (CSS Custom Properties + Tailwind CSS v4 `@theme`)

### 2.1 Theme Switching & FOUC Prevention (Modern Web Guidance)

Place this in `<head>` **before** any stylesheets or module scripts:

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light dark" />
<meta name="theme-color" content="#f9fafb" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#0b0f19" media="(prefers-color-scheme: dark)" />
<script>
  try {
    var s = localStorage.getItem('gancook-color-scheme');
    if (s === 'light' || s === 'dark') {
      document.querySelector('meta[name="color-scheme"]').content = s;
    }
  } catch (e) {}
</script>
```

> **Single Switching Mechanism Rule** (Jakub `better-colors` + MWG `dark-mode-toggle`): Never split theme tokens across competing `.dark` classes and media queries. Mirror `<meta name="color-scheme">` directly into `:root { color-scheme }` via `:has()`, and use `light-dark()` with a single `@media (prefers-color-scheme: dark)` fallback for pre-Baseline browsers.

### 2.2 Complete `tokens.css` & Tailwind v4 `@theme inline`

```css
@import "tailwindcss";

/* ==========================================================================
   1. PRIMITIVE PALETTE (Never reference directly in component markup)
   Faithfully derived from Hugging Face DESIGN.md + Panelo semantic triples
   ========================================================================== */
:root {
  /* Hugging Face Cool Slate-Ink Neutrals */
  --gc-white: #ffffff;
  --gc-gray-50: #f9fafb;      /* HF surface-soft */
  --gc-gray-100: #f3f4f6;     /* HF hairline-soft */
  --gc-gray-150: #edeef1;     /* HF hairline-grid */
  --gc-gray-200: #e5e7eb;     /* HF hairline */
  --gc-gray-300: #d1d5db;
  --gc-gray-400: #99a1af;     /* HF ink-subtle */
  --gc-gray-450: #8590a2;     /* WCAG 3.23:1 light input border */
  --gc-gray-500: #6a7282;     /* HF ink-muted */
  --gc-gray-600: #4a5565;     /* HF ink-secondary */
  --gc-gray-700: #364153;     /* HF ink-body */
  --gc-gray-800: #1e2939;     /* HF slate */
  --gc-gray-850: #161d2b;     /* Dark elevated surface */
  --gc-gray-900: #111827;     /* Dark card surface */
  --gc-gray-925: #101828;     /* HF ink-deep */
  --gc-gray-950: #0b0f19;     /* HF hero-night */
  --gc-night-chip: #232730;   /* HF night-chip */

  /* Hugging Face Golden-Amber Brand Accent (Warm Kitchen Identity) */
  --gc-amber-50: #fff8e6;     /* HF amber-wash */
  --gc-amber-100: #fef0c7;
  --gc-amber-200: #fde293;
  --gc-amber-400: #ffd230;    /* HF signature sunshine yellow/gold */
  --gc-amber-500: #f5b700;    /* Warm golden CTA solid */
  --gc-amber-600: #e17100;    /* HF amber accent */
  --gc-amber-700: #b45309;    /* AA 5.02:1 amber text on white */
  --gc-amber-800: #9a4706;    /* AA 6.05:1 amber text on wash */
  --gc-amber-950: #29200e;    /* Dark amber wash */

  /* Hugging Face Semantic & Kitchen Role Primitives */
  --gc-green-50: #d0fae5;     /* HF success-wash (Cook / Done) */
  --gc-green-200: #a7f3d0;
  --gc-green-400: #34d399;
  --gc-green-700: #007a55;    /* HF success */
  --gc-green-950: #0d281f;

  --gc-blue-50: #e9f2ff;      /* HF blue-wash (Clean / Info) */
  --gc-blue-100: #dbeafe;     /* HF blue-tint */
  --gc-blue-300: #93c5fd;
  --gc-blue-400: #60a5fa;
  --gc-blue-600: #155dfc;     /* HF link-blue */
  --gc-blue-700: #1447e6;     /* HF blue-deep */
  --gc-blue-950: #13223b;

  --gc-violet-50: #f6f2ff;    /* HF violet-wash (Order / Vote) */
  --gc-violet-200: #ddd6fe;
  --gc-violet-300: #c4b5fd;
  --gc-violet-600: #7f22fe;   /* HF violet */
  --gc-violet-700: #6d28d9;
  --gc-violet-950: #22163b;

  --gc-rose-50: #fdf2f8;      /* Outing / Dining Out wash */
  --gc-rose-200: #fbcfe8;
  --gc-rose-400: #f472b6;
  --gc-rose-700: #be185d;
  --gc-rose-950: #2d1322;

  --gc-red-50: #fef2f2;       /* Destructive wash */
  --gc-red-200: #fecaca;
  --gc-red-400: #f87171;
  --gc-red-700: #c81e1e;
  --gc-red-950: #2c1215;

  /* Hugging Face PRO Iridescent Stops (Used ONLY for celebratory crown/saving glint) */
  --gc-glint-pink: #fda5d5;
  --gc-glint-mint: #5ee9b5;
  --gc-glint-gold: #ffd230;
}

/* ==========================================================================
   2. SEMANTIC TOKENS (Light + Dark via native color-scheme & light-dark())
   ========================================================================== */
:root {
  color-scheme: light dark;
  interpolate-size: allow-keywords;

  /* Reflect manual <meta name="color-scheme"> override back into CSS */
  &:has(> head > meta[name="color-scheme"][content="dark"]) {
    color-scheme: dark;
  }
  &:has(> head > meta[name="color-scheme"][content="light"]) {
    color-scheme: light;
  }

  /* Surfaces */
  --bg-canvas: light-dark(var(--gc-gray-50), var(--gc-gray-950));
  --bg-surface: light-dark(var(--gc-white), var(--gc-gray-900));
  --bg-surface-elevated: light-dark(var(--gc-white), var(--gc-gray-850));
  --bg-surface-muted: light-dark(var(--gc-gray-100), var(--gc-gray-800));
  --bg-surface-hover: light-dark(var(--gc-gray-100), #1f293b);
  --bg-hero-dark: var(--gc-gray-950); /* Editorial dark hero card (HF signature) */
  --bg-glass: light-dark(
    color-mix(in srgb, #ffffff 82%, transparent),
    color-mix(in srgb, #111827 80%, transparent)
  );
  --bg-backdrop: light-dark(oklch(0 0 0 / 0.36), oklch(0 0 0 / 0.62));

  /* Typography Ink */
  --ink-primary: light-dark(var(--gc-gray-925), var(--gc-gray-100));
  --ink-body: light-dark(var(--gc-gray-700), var(--gc-gray-300));
  --ink-secondary: light-dark(var(--gc-gray-600), #9ca3af);
  --ink-muted: light-dark(var(--gc-gray-500), #8b95a5);
  --ink-subtle: light-dark(var(--gc-gray-400), #64748b);
  --ink-on-dark: #e5e7eb;
  --ink-on-dark-muted: #a9adb5;

  /* Primary Structural Action (HF Crisp Ink Pill/Rect) */
  --action-bg: light-dark(var(--gc-gray-925), var(--gc-gray-50));
  --action-bg-hover: light-dark(#1f2937, #e5e7eb);
  --action-fg: light-dark(var(--gc-white), var(--gc-gray-950));

  /* Secondary Button Gradient (HF signature white -> hairline-soft) */
  --btn-sec-top: light-dark(var(--gc-white), #1a2333);
  --btn-sec-bottom: light-dark(var(--gc-gray-100), #141c29);
  --btn-sec-fg: light-dark(var(--gc-gray-800), var(--gc-gray-100));

  /* Brand Golden-Amber Accent (Warm Kitchen Highlights & Stars) */
  --brand-solid: var(--gc-amber-400);
  --brand-solid-strong: var(--gc-amber-500);
  --brand-on-solid: var(--gc-gray-925);
  --brand-text: light-dark(var(--gc-amber-700), #fbbf24);
  --brand-wash: light-dark(var(--gc-amber-50), var(--gc-amber-950));
  --brand-wash-border: light-dark(var(--gc-amber-200), #5c4314);
  --brand-wash-fg: light-dark(var(--gc-amber-800), #fcd34d);

  /* Hairlines & Form Borders */
  --border-hairline-soft: light-dark(var(--gc-gray-100), oklch(1 0 0 / 0.06));
  --border-hairline: light-dark(var(--gc-gray-200), oklch(1 0 0 / 0.10));
  --border-hairline-strong: light-dark(var(--gc-gray-300), oklch(1 0 0 / 0.16));
  --border-grid: light-dark(var(--gc-gray-150), oklch(1 0 0 / 0.08));
  --border-input: light-dark(var(--gc-gray-450), #64748b); /* >= 3.2:1 WCAG 1.4.11 */
  --border-focus: light-dark(var(--gc-blue-600), var(--gc-amber-400));

  /* Semantic Status Triples (bg / border / fg / solid) */
  --tone-success-bg: light-dark(var(--gc-green-50), var(--gc-green-950));
  --tone-success-border: light-dark(var(--gc-green-200), #164e3a);
  --tone-success-fg: light-dark(var(--gc-green-700), var(--gc-green-400));
  --tone-success-solid: light-dark(var(--gc-green-700), #10b981);

  --tone-info-bg: light-dark(var(--gc-blue-50), var(--gc-blue-950));
  --tone-info-border: light-dark(var(--gc-blue-100), #1e3a66);
  --tone-info-fg: light-dark(var(--gc-blue-600), var(--gc-blue-300));
  --tone-info-solid: light-dark(var(--gc-blue-600), #3b82f6);

  --tone-warn-bg: var(--brand-wash);
  --tone-warn-border: var(--brand-wash-border);
  --tone-warn-fg: var(--brand-wash-fg);

  --tone-danger-bg: light-dark(var(--gc-red-50), var(--gc-red-950));
  --tone-danger-border: light-dark(var(--gc-red-200), #5c1c22);
  --tone-danger-fg: light-dark(var(--gc-red-700), var(--gc-red-400));
  --tone-danger-solid: light-dark(var(--gc-red-700), #ef4444);

  /* GanCook 5 Family Kitchen Role Triples (Distinct hues >= 30 deg apart) */
  /* 1. Cook (做菜) — Emerald */
  --role-cook-bg: var(--tone-success-bg);
  --role-cook-border: var(--tone-success-border);
  --role-cook-fg: var(--tone-success-fg);
  --role-cook-rgb: 16 185 129;

  /* 2. Prep (备菜) — Warm Amber */
  --role-prep-bg: var(--brand-wash);
  --role-prep-border: var(--brand-wash-border);
  --role-prep-fg: var(--brand-wash-fg);
  --role-prep-rgb: 225 113 0;

  /* 3. Order (点菜) — Violet */
  --role-order-bg: light-dark(var(--gc-violet-50), var(--gc-violet-950));
  --role-order-border: light-dark(var(--gc-violet-200), #42277a);
  --role-order-fg: light-dark(var(--gc-violet-700), var(--gc-violet-300));
  --role-order-rgb: 127 34 254;

  /* 4. Clean (善后/洗碗) — Sky Blue */
  --role-clean-bg: var(--tone-info-bg);
  --role-clean-border: var(--tone-info-border);
  --role-clean-fg: light-dark(var(--gc-blue-700), var(--gc-blue-300));
  --role-clean-rgb: 21 93 252;

  /* 5. Outing (出去吃) — Berry Rose */
  --role-out-bg: light-dark(var(--gc-rose-50), var(--gc-rose-950));
  --role-out-border: light-dark(var(--gc-rose-200), #632145);
  --role-out-fg: light-dark(var(--gc-rose-700), var(--gc-rose-400));
  --role-out-solid: light-dark(var(--gc-rose-700), #ec4899);
  --role-out-rgb: 190 24 93;

  /* Elevation & Layered Hairline Shadow Rings (Jakub + HF + Calends) */
  --shadow-card: light-dark(
    0 0 0 1px oklch(0 0 0 / 0.06),
    0 0 0 1px oklch(1 0 0 / 0.08)
  );
  --shadow-card-lifted: light-dark(
    0 0 0 1px oklch(0 0 0 / 0.06),
    0 0 0 1px oklch(1 0 0 / 0.09)
  );
  --shadow-elev-1:
    0 0 0 1px light-dark(oklch(0 0 0 / 0.06), oklch(1 0 0 / 0.08)),
    0 1px 2px -1px light-dark(oklch(0 0 0 / 0.06), oklch(0 0 0 / 0.35)),
    0 2px 4px 0 light-dark(oklch(0 0 0 / 0.04), oklch(0 0 0 / 0.25));
  --shadow-elev-hover:
    0 0 0 1px light-dark(oklch(0 0 0 / 0.10), oklch(1 0 0 / 0.14)),
    0 2px 4px -1px light-dark(oklch(0 0 0 / 0.08), oklch(0 0 0 / 0.45)),
    0 4px 10px 0 light-dark(oklch(0 0 0 / 0.05), oklch(0 0 0 / 0.30));
  --shadow-dock:
    inset 0 1px 0 light-dark(oklch(1 0 0 / 0.70), oklch(1 0 0 / 0.08)),
    0 0 0 1px light-dark(oklch(0 0 0 / 0.07), oklch(1 0 0 / 0.10)),
    0 10px 30px -10px light-dark(oklch(0 0 0 / 0.16), oklch(0 0 0 / 0.62));
  --shadow-sheet:
    0 0 0 1px light-dark(oklch(0 0 0 / 0.08), oklch(1 0 0 / 0.10)),
    0 20px 48px -12px light-dark(oklch(0 0 0 / 0.18), oklch(0 0 0 / 0.65));
  --shadow-inset: inset 0 1px 2px light-dark(oklch(0 0 0 / 0.05), oklch(0 0 0 / 0.30));
  --sheen-top: inset 0 1px 0 light-dark(oklch(1 0 0 / 0.80), oklch(1 0 0 / 0.06));
  --image-outline: light-dark(oklch(0 0 0 / 0.10), oklch(1 0 0 / 0.10));

  /* Typography */
  --font-sans: "Source Sans 3", "Source Sans Pro", -apple-system, BlinkMacSystemFont,
    "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;

  /* Concentric Radii (outerRadius = innerRadius + padding) */
  --radius-xs: 4px;      /* kbd hint, count badge */
  --radius-sm: 6px;      /* compact badges, like pill */
  --radius-md: 8px;      /* HF tool buttons, inputs, tag chips */
  --radius-lg: 12px;     /* inner cards, list tiles, controls */
  --radius-xl: 16px;     /* standard cards (12px inner + 4px) */
  --radius-2xl: 20px;    /* outer cards (12px inner + 8px pad) */
  --radius-hero: 24px;   /* hero / bottom sheet top corners */
  --radius-full: 9999px; /* pills, dock, segmented controls, avatars */

  /* Adaptive Control Heights (Calends + WCAG 2.5.5) */
  --ctl-h-sm: 32px;
  --ctl-h-md: 38px;
  --ctl-h-lg: 46px;
  --target-min: 24px;
  --dock-h: 60px;
  --safe-b: env(safe-area-inset-bottom, 0px);
  --safe-t: env(safe-area-inset-top, 0px);

  /* Motion Timing Tokens */
  --dur-instant: 100ms;
  --dur-fast: 150ms;     /* press scale, exits, tooltips */
  --dur-base: 240ms;     /* dropdowns, menus, popovers */
  --dur-slow: 360ms;     /* modals, drawers, sheets */
  --ease-out: cubic-bezier(0.2, 0, 0, 1);         /* Jakub standard decel */
  --ease-sheet: cubic-bezier(0.22, 1, 0.36, 1);   /* Calends sheet glide */
  --ease-spring-css: cubic-bezier(0.34, 1.36, 0.64, 1); /* Rare celebratory bounce */

  /* Browser Native UI Theming */
  accent-color: var(--brand-text);
  scrollbar-color: light-dark(#cbd5e1, #334155) transparent;
}

@media (max-width: 768px), (pointer: coarse) {
  :root {
    --ctl-h-sm: 40px;
    --ctl-h-md: 44px;
    --ctl-h-lg: 48px;
    --target-min: 44px;
  }
}

/* Progressive superellipse curvature (Calends pattern) */
@supports (corner-shape: superellipse(1.25)) {
  :where(.gc-card, .gc-sheet, .gc-btn-rect, .gc-input, .gc-hero) {
    corner-shape: superellipse(1.25);
  }
}

/* ==========================================================================
   3. TAILWIND CSS v4 @theme inline MAPPING
   ========================================================================== */
@theme inline {
  --color-canvas: var(--bg-canvas);
  --color-surface: var(--bg-surface);
  --color-surface-elevated: var(--bg-surface-elevated);
  --color-surface-muted: var(--bg-surface-muted);
  --color-surface-hover: var(--bg-surface-hover);
  --color-hero-dark: var(--bg-hero-dark);

  --color-ink: var(--ink-primary);
  --color-ink-body: var(--ink-body);
  --color-ink-secondary: var(--ink-secondary);
  --color-ink-muted: var(--ink-muted);
  --color-ink-subtle: var(--ink-subtle);

  --color-action: var(--action-bg);
  --color-action-hover: var(--action-bg-hover);
  --color-action-fg: var(--action-fg);

  --color-brand: var(--brand-solid);
  --color-brand-strong: var(--brand-solid-strong);
  --color-brand-fg: var(--brand-on-solid);
  --color-brand-text: var(--brand-text);
  --color-brand-wash: var(--brand-wash);
  --color-brand-wash-border: var(--brand-wash-border);
  --color-brand-wash-fg: var(--brand-wash-fg);

  --color-hairline: var(--border-hairline);
  --color-hairline-soft: var(--border-hairline-soft);
  --color-hairline-strong: var(--border-hairline-strong);
  --color-input-border: var(--border-input);

  --color-success: var(--tone-success-fg);
  --color-success-bg: var(--tone-success-bg);
  --color-info: var(--tone-info-fg);
  --color-info-bg: var(--tone-info-bg);
  --color-danger: var(--tone-danger-fg);
  --color-danger-bg: var(--tone-danger-bg);
  --color-danger-solid: var(--tone-danger-solid);

  --color-role-cook: var(--role-cook-fg);
  --color-role-cook-bg: var(--role-cook-bg);
  --color-role-prep: var(--role-prep-fg);
  --color-role-prep-bg: var(--role-prep-bg);
  --color-role-order: var(--role-order-fg);
  --color-role-order-bg: var(--role-order-bg);
  --color-role-clean: var(--role-clean-fg);
  --color-role-clean-bg: var(--role-clean-bg);
  --color-role-out: var(--role-out-fg);
  --color-role-out-bg: var(--role-out-bg);
  --color-role-out-solid: var(--role-out-solid);

  --font-sans: var(--font-sans);
  --font-mono: var(--font-mono);

  --radius-xs: var(--radius-xs);
  --radius-sm: var(--radius-sm);
  --radius-md: var(--radius-md);
  --radius-lg: var(--radius-lg);
  --radius-xl: var(--radius-xl);
  --radius-2xl: var(--radius-2xl);
  --radius-hero: var(--radius-hero);
}
```

### 2.3 Measured WCAG 2.1 Contrast Verification Table

Every semantic foreground/background pair was computed programmatically against sRGB relative luminance:

| Role / Pair | Light Pair | Light Ratio | Dark Pair | Dark Ratio | WCAG Grade |
| --- | --- | --- | --- | --- | --- |
| Primary Ink on Surface | `#101828` / `#ffffff` | **17.75:1** | `#f3f4f6` / `#111827` | **16.12:1** | AAA / AAA |
| Body Ink on Surface | `#364153` / `#ffffff` | **10.30:1** | `#d1d5db` / `#111827` | **12.04:1** | AAA / AAA |
| Secondary Ink on Surface | `#4a5565` / `#ffffff` | **7.56:1** | `#9ca3af` / `#111827` | **6.99:1** | AAA / AA+ |
| Muted Ink on Canvas | `#6a7282` / `#f9fafb` | **4.63:1** | `#8b95a5` / `#111827` | **5.86:1** | AA / AA |
| Primary Action CTA | `#ffffff` / `#101828` | **17.75:1** | `#0b0f19` / `#f9fafb` | **18.33:1** | AAA / AAA |
| Golden Brand Button | `#101828` / `#ffd230` | **12.26:1** | `#0b0f19` / `#ffd230` | **13.23:1** | AAA / AAA |
| Brand Amber Text on Surface | `#b45309` / `#ffffff` | **5.02:1** | `#fbbf24` / `#111827` | **10.63:1** | AA / AAA |
| Prep Role Pill (Amber) | `#9a4706` / `#fff8e6` | **6.05:1** | `#fcd34d` / `#29200e` | **11.14:1** | AA / AAA |
| Cook Role Pill (Emerald) | `#007a55` / `#d0fae5` | **4.72:1** | `#34d399` / `#0d281f` | **8.15:1** | AA / AAA |
| Order Role Pill (Violet) | `#6d28d9` / `#f6f2ff` | **6.45:1** | `#c4b5fd` / `#22163b` | **9.13:1** | AA / AAA |
| Clean Role Pill (Sky Blue) | `#1447e6` / `#e9f2ff` | **6.05:1** | `#93c5fd` / `#13223b` | **8.82:1** | AA / AAA |
| Outing Role Pill (Berry Rose) | `#be185d` / `#fdf2f8` | **5.53:1** | `#f472b6` / `#2d1322` | **6.46:1** | AA / AA |
| Danger Pill | `#c81e1e` / `#fef2f2` | **5.24:1** | `#f87171` / `#2c1215` | **6.30:1** | AA / AA |
| Input Border (Non-Text UI) | `#8590a2` / `#ffffff` | **3.23:1** | `#64748b` / `#111827` | **3.73:1** | AA UI (≥3:1) |

### 2.4 Typography Scale & CJK Craft

| Token | Font | Size / Line | Weight | Tracking | Usage |
| --- | --- | --- | --- | --- | --- |
| `display` | `Source Sans 3` + CJK | `32px / 36px` (landing `44px / 48px`) | `700` | `-0.025em` | Landing hero, empty-state display |
| `page-title` | `Source Sans 3` + CJK | `24px / 30px` | `700` | `-0.02em` | Mobile page title (Calends scale) |
| `card-title` | `Source Sans 3` + CJK | `17px / 24px` | `600` | `-0.015em` | Meal card title, Sheet title |
| `section-label` | `Source Sans 3` + CJK | `13px / 18px` | `600` | `+0.01em` | Grouped list section kickers |
| `body` | `Source Sans 3` + CJK | `15px / 22px` (`input`: `16px`) | `400` | `-0.005em` | Body prose, meal notes, reviews |
| `label` | `Source Sans 3` + CJK | `14px / 20px` | `600` | `-0.005em` | Buttons, tabs, form labels |
| `caption` | `Source Sans 3` + CJK | `12px / 16px` | `500`–`600` | `0` | Badges, timestamps, dock labels |
| `mono-metric` | `IBM Plex Mono` | `20px–28px / 1.1` | `700` | `-0.02em` | KPI numbers, meal cost (`¥128.0`), score (`4.8`) |
| `mono-meta` | `IBM Plex Mono` | `13px / 18px` | `500` | `0` | Dates (`2026-12-28`), dish IDs, counts, `⌘K` |

**Global Typographic Rules (Calends + MWG + Jakub):**
- `html, body`: `text-autospace: normal; text-spacing-trim: trim-start; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;`
- `h1, h2, h3`: `text-wrap: balance;` · `p, li`: `text-wrap: pretty;` (never apply to `*`).
- All numeric metrics, counters, scores, and prices: `font-variant-numeric: tabular-nums;` (`tabular-nums`).
- Never use `user-select: none` on readable dish names, notes, or reviews; limit `select-none` strictly to interactive chrome (buttons, dock tabs, drag handles).

---

## 3. Motion System Specification

### 3.1 Motion Restraint Principles (Jakub Krehel)
1. **Frequency Governs Motion**:
   - **High-frequency** (keystrokes, search filtering, list row hover, tab panel content swap): Instant or `<= 150ms` `opacity`/`background-color` only. Never bounce or stagger routine interactions.
   - **Medium-frequency** (segmented pill thumb, bottom dock pill, dropdowns, switches): Crisp `bounce: 0` springs or `ease-out` transitions (`240ms`–`380ms`).
   - **Low-frequency / Celebratory** (Home↔Outing mode switch, Money-Burst fireworks, Cozy Sparkle save, winning photo crown, first-time landing entrance): Expressive physics (`bouncy` spring, WAAPI particle burst, subtle golden shimmer).
2. **Interruptible Transitions Over Keyframes**: Every toggleable or interactive state (drawer, popover, press, hover, switch) uses CSS transitions or Motion springs so rapid taps reverse smoothly mid-flight. Reserve `@keyframes` strictly for one-shot sequences (particle bursts, spinners, SVG icon micro-plays).
3. **Always Pair Motion With a Static Cue**: Every state transition leaves a clear static signal (color + fill/outline icon + label).
4. **Property Discipline**: NEVER write `transition-all` or `transition: all`. Always name exact compositor properties (`transition-[transform,opacity]`, `transition-[border-color,background-color]`). Add `will-change` only when fixing a real observed frame jump—never globally.
5. **Single Motion Provider**: Wrap the root app once in:
   ```tsx
   import { LazyMotion, domMax, MotionConfig } from "motion/react";

   <LazyMotion features={domMax} strict>
     <MotionConfig reducedMotion="user" transition={{ type: "spring", duration: 0.3, bounce: 0 }}>
       {children}
     </MotionConfig>
   </LazyMotion>
   ```
   Use `m.*` from `motion/react` (or `motion/react-m`) everywhere—never mix full `motion.*` imports with `LazyMotion` or you lose the bundle-size benefit. Note: `domMax` is required because GanCook uses `layoutId` shared layout transitions and sheet drag gestures.

### 3.2 Named Spring Presets & Easing Curves (`lib/motion.ts`)

```ts
export const SPRINGS = {
  /** Tactile micro-swaps: copy->check icon morph, chip selection, switch thumb */
  snappy: { type: "spring", duration: 0.28, bounce: 0 } as const,
  /** Shared layout indicators: bottom dock pill, segmented tabs, card height */
  gentle: { type: "spring", duration: 0.38, bounce: 0 } as const,
  /** Heavyweight physical surfaces: mobile bottom sheet, side drawer, drag settle */
  drawer: { type: "spring", duration: 0.42, bounce: 0 } as const,
  /** Celebratory ONLY (infrequent!): Home<->Outing flip, crown pop, star snap */
  bouncy: { type: "spring", duration: 0.46, bounce: 0.24 } as const,
} as const;

export const DURATIONS = {
  instant: 0.1,   // High-frequency hover bg / border
  fast: 0.15,     // Press scale, tooltips, ALL exits
  base: 0.25,     // Popovers, dropdowns, small enters
  slow: 0.36,     // Modals, sheets, page view transitions
} as const;

export const EASINGS = {
  out: [0.2, 0, 0, 1] as const,        // Jakub universal ease-out
  sheet: [0.22, 1, 0.36, 1] as const,  // Calends smooth glide
} as const;
```

### 3.3 Exact Scale, Distance & Enter/Exit Matrix

| Interaction / Element | Enter | Exit | Origin | Notes |
| --- | --- | --- | --- | --- |
| **Button / Tile Press** | `scale: 0.96` (`150ms ease-out`) | Release to `1` (`150ms ease-out`) | `center` | Disabled NEVER scales (`not-disabled:active:scale-[0.96]`); support `static` prop opt-out |
| **Tooltip / Small Chip** | `opacity 0→1`, `scale 0.96→1`, `y 6→0` (`150ms`) | `opacity 1→0`, `scale 1→0.97` (`100ms`) | Trigger edge | Skip open animation on high-frequency menus |
| **Popover / Dropdown** | `opacity 0→1`, `scale 0.97→1`, `y 8→0` (`240ms`) | `opacity 1→0`, `scale 1→0.99` (`150ms`) | Trigger corner (`transform-origin`) | Flip origin when popover flips axis |
| **Mobile Bottom Sheet** | `y: 100% → 0` (`drawer` spring `0.42s, bounce 0`) | `y: 0 → 100%` (`200ms ease-out`) | `bottom center` | Supports downward swipe drag (`dragMomentum={false}`) |
| **Desktop Modal (`>=640px`)** | `opacity 0→1`, `scale 0.98→1`, `y 8→0` (`240ms`) | `opacity 1→0`, `scale 1→0.99` (`150ms`) | `center` | Large surface NEVER scales below `0.98` |
| **Contextual Icon Swap** | `scale 0.25→1`, `opacity 0→1`, `blur 4px→0` (`snappy`) | Reverse (`snappy`) | `center` | `AnimatePresence initial={false} mode="popLayout"` |
| **Staged Page Entrance** | `y 12→0`, `opacity 0→1`, `blur 4px→0` (`300ms`, stagger `100ms`) | `y 0→-12`, `opacity 1→0`, `blur 0→4px` (`150ms`) | `center` | Landing & empty states ONLY; never on filtered lists |
| **Text / Value Swap** | `y 4→0`, `opacity 0→1` (`180ms`) | `y 0→-4`, `opacity 1→0` (`120ms`) | `center` | Tabular score updates, meal status label |

### 3.4 `prefers-reduced-motion` Policy (MWG + Jakub)

1. **NEVER** write `* { animation-duration: 0.01ms !important; }` globally — it breaks `animationend`/`transitionend` listeners and causes jarring pops.
2. **Opt-in spatial motion via `@media (prefers-reduced-motion: no-preference)`**: Default elements to clean opacity-only fades (`150ms ease-out`); add `translate`, `scale`, `rotate`, `blur`, and scroll timelines only inside `@media (prefers-reduced-motion: no-preference)` (or Tailwind `motion-safe:`).
3. **Motion + `filter` Guard**: `<MotionConfig reducedMotion="user">` disables transforms and layout moves, **but NOT `filter: blur(...)`**. Any component animating `filter` MUST branch on `useReducedMotion()`:
   ```tsx
   const reduce = useReducedMotion();
   const hidden = reduce ? { opacity: 0 } : { opacity: 0, scale: 0.25, filter: "blur(4px)" };
   const shown = reduce ? { opacity: 1 } : { opacity: 1, scale: 1, filter: "blur(0px)" };
   ```
4. **View Transitions Guard**:
   ```css
   @media (prefers-reduced-motion: reduce) {
     ::view-transition-group(*),
     ::view-transition-old(*),
     ::view-transition-new(*) {
       animation: none !important;
     }
   }
   ```

### 3.5 Theme-Switch Transition Suppression (Anti-Smear)

Switching Light ↔ Dark without suppressing CSS color transitions causes every card, border, and text node to smear across 150–250ms at different speeds. Run this around both OS `matchMedia` changes and manual theme toggles:

```ts
export function applyColorSchemeNoFlash(next: "light" | "dark" | "system") {
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none !important}";
  document.head.appendChild(style);

  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (next === "system") {
    localStorage.removeItem("gancook-color-scheme");
    if (meta) meta.content = "light dark";
  } else {
    localStorage.setItem("gancook-color-scheme", next);
    if (meta) meta.content = next;
  }

  void document.body.offsetHeight; // Force synchronous style flush
  requestAnimationFrame(() => requestAnimationFrame(() => style.remove()));
}
```

### 3.6 Signature Choreographies

#### A. Shared-Element Navigation Dock & Segmented Tabs (`layoutId`)
- **Strict Rule**: One unique `layoutId` per group (`"dock-active-pill"`, `"meal-filter-pill"`, `"stats-period-pill"`). Never reuse a `layoutId` across unrelated tab groups or repeated list rows.
- **No `initial`/`exit` on the `layoutId` element**: Render the sliding indicator only inside the active item, with label + icon at `relative z-10`.
- Transition: `SPRINGS.gentle` (`{ type: "spring", duration: 0.38, bounce: 0 }`).

#### B. Home ↔ Outing Celebratory Switch ("撒钱 / Money-Burst" & "在家省钱 / Cozy Sparkle")
Preserves and elevates GanCook's signature joyful family interaction on the Meal Mode Card:
1. **Confirmation First**: Tapping the mode icon chip opens a native `<dialog>` confirmation (warns if existing home orders exist).
2. **Sequenced Choreography** (starts `180ms` after confirm dialog begins closing so backdrop never obscures particles):
   - **Card Wash Crossfade**: An `aria-hidden` `pointer-events-none` berry-rose tonal overlay fades `opacity: 0 → 1` (`400ms ease-out`) when switching to Outing (`out`), or `1 → 0` back to warm amber/emerald home tone.
   - **Icon 3D Flip + Swap**: The `44×44px` icon chip runs a `perspective(240px) rotateY(-90deg → 0deg)` + `scale(0.75 → 1)` transition (`SPRINGS.bouncy`), swapping `UtensilsIcon` ↔ `StoreIcon` + triggering the icon's internal micro-animation via `ref.current.startAnimation()`.
   - **Mode = `spend` ("出去吃 · 撒钱 / Money-Burst")**:
     - Pure **Web Animations API** (`el.animate()`) on a fixed `pointer-events: none; z-index: 70; contain: strict` overlay (`aria-hidden="true"`).
     - Spawns **28–30 lightweight vector/emoji particles** (`💸`, `💵`, `💰`, `🪙` — crisp GPU-composited `transform` + `opacity` only) from the icon button's exact `getBoundingClientRect()` center.
     - Ballistic fireworks arc: 65% upward fan (`-π..0`), 35% lower fan, `reach = max(vw, vh) * 0.58`, peak at `offset: 0.42`, gravity fall `+0.55 * vh`, spin `±540°`, `1250ms–1600ms`, `0–120ms` random stagger.
     - Auto-cleans via `Promise.allSettled(anims.map(a => a.finished))` + `2500ms` safety timer.
   - **Mode = `save` ("在家做 · 在家省钱 / Cozy Sparkle")**:
     - **10 golden coins + 4 warm sparkle motes** (`🪙`, `✦`) spawn in a ring (`r = 110–165px`) around the icon center and magnet-converge smoothly into `(0, 0)` over `520–680ms` (`22ms` radial stagger, accelerating `cubic-bezier(0.55, 0, 0.75, 0.4)`).
     - On convergence (`delay: 360ms`), the icon chip pulses with a brief **Magpie Golden Halo** (`box-shadow` warm `#ffd230` ring glow) and floats a crisp pill badge (`省钱了 · +1 家常菜`) `translateY(6px → -16px)` over `1100ms`.
   - **Reduced Motion Fallback**: When `matchMedia('(prefers-reduced-motion: reduce)').matches`, skip all flying particles and 3D flip; immediately crossfade the icon & surface tint (`150ms`) and surface the crisp status pill/toast ("已切换为出去吃" / "已切回在家做 · 省钱了").

#### C. Claude Docs & Magpie Micro-Interactions
| Micro-Interaction | Implementation Recipe |
| --- | --- |
| **Copy-to-Checkmark Morph** (invite link / recipe / shopping list copy) | `[grid-area:1/1]` icon stack; `CopyIcon` ↔ `CheckIcon` with `scale 0.25→1`, `blur 4px→0`, `opacity 0→1` (`SPRINGS.snappy`), color shifts to `--tone-success-fg`, reverts after `1800ms`. |
| **Hairline Border Illumination** | Cards and interactive rows lift border `--border-hairline` → `--border-hairline-strong` over `150ms ease-out`, strictly wrapped in `@media (hover: hover)` (automatic in Tailwind v4 `hover:`). |
| **1px Specular Top Sheen** | Subtle `inset 0 1px 0 oklch(1 0 0 / 0.80)` (light) / `oklch(1 0 0 / 0.06)` (dark) on floating dock, primary cards, and raised pills—gives tactile physical edge without glassy clutter. |
| **Magpie Celebratory Glint** | Reserved **strictly** for (1) Winning Photo of the Meal Crown badge and (2) "在家省钱" achievement pill: a single diagonal translucent white/gold sheen sweep (`translateX(-120% → 220%)`, `700ms ease-out`, runs once on trigger, never infinite looping). |
| **Zero-Jank Disclosures / Accordions** | Native `<details>` or collapsible sections using `:root { interpolate-size: allow-keywords }` (`block-size: 0 → auto`, `260ms var(--ease-out)`), with a `ResizeObserver` `useMeasure` height wrapper (`SPRINGS.gentle`) for Safari/Firefox fallback. |
| **Calends Anti-Flicker Pending Toast** | Async mutations wait `350ms` before displaying a "处理中…" loading toast; once displayed, hold at least `500ms` before morphing in-place (same `id`) to success/error so fast API calls never flash a spinner. |
| **Smooth Radar & Chart Morph** | Reuse Calends' `morphPath(from, to)` polyline interpolator (`240ms ease-out`) when toggling the 6-axis flavor radar between "My Rating" and "Family Average". |

---

## 4. Selected Panelo UI Component Recipes (Tailwind CSS v4)

All components use **concentric radii**, **forced-colors-safe `border border-transparent` alongside shadow rings**, and **exact semantic tokens** (zero raw hex literals inside JSX).

### 4.1 Cards & Grouped Lists

```tsx
// 1. Standard Hairline Card (Panelo + HF repo/feature card hybrid)
// Outer radius 20px (rounded-[20px]) with p-4 (16px) -> inner nested media uses rounded-xl (12px)
<article className="gc-card relative rounded-[20px] border border-transparent bg-surface p-4 shadow-[var(--shadow-elev-1)] transition-[box-shadow,transform] duration-150 ease-[var(--ease-out)] hover:shadow-[var(--shadow-elev-hover)]">
  ...
</article>

// 2. Tonal Feature / Meal Mode Card (Warm Amber or Role Wash)
<section className="gc-card relative overflow-hidden rounded-[20px] border border-brand-wash-border bg-brand-wash/75 p-4 shadow-[var(--sheen-top)]">
  ...
</section>

// 3. Inset Grouped Settings / Duties List (Calends + iOS hairline separator)
<div className="gc-card overflow-hidden rounded-[18px] border border-transparent bg-surface shadow-[var(--shadow-elev-1)] divide-y divide-hairline">
  <button className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-100 hover:bg-surface-hover active:bg-surface-muted">
    ...
  </button>
</div>

// 4. Food Photo Frame (Jakub pure black/white inset outline — zero color fringe!)
<div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-surface-muted">
  <img
    src={photoUrl}
    alt={dishName}
    loading="lazy"
    className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
  />
</div>
```

### 4.2 Buttons (Hugging Face Hierarchy + Touch Ergonomics)

Every button obeys:
- `min-h-[var(--ctl-h-md)]` (`44px` on touch, `38px` desktop)
- `not-disabled:active:scale-[0.96] transition-[transform,background-color,box-shadow] duration-150 ease-[var(--ease-out)]`
- Optical alignment: `2px` tighter padding on the icon side (`ps-3.5 pe-4` for leading icon, `ps-4 pe-3.5` for trailing icon).

| Variant | Tailwind Recipe | When to Use |
| --- | --- | --- |
| **Primary (Action Ink)** | `rounded-full bg-action text-action-fg font-semibold hover:bg-action-hover` | Main page/sheet CTA ("提交点菜", "创建饭局", "登录") — **max 1 per view** |
| **Brand Warm Amber** | `rounded-full bg-brand text-brand-fg font-semibold shadow-[var(--sheen-top)] hover:bg-brand-strong` | Appetizing hero CTA, "去点菜", "投这一票" |
| **Secondary (HF White-Grad)** | `rounded-lg border border-hairline bg-gradient-to-b from-[var(--btn-sec-top)] to-[var(--btn-sec-bottom)] text-[var(--btn-sec-fg)] font-medium hover:border-hairline-strong` | Everyday tool actions ("筛选", "排序", "导出", "取消") |
| **Outing Accent** | `rounded-full bg-role-out-solid text-white font-semibold` | "记录外出花销" on Outing-mode meal card |
| **Ghost / Icon** | `rounded-full text-ink-secondary hover:bg-surface-muted hover:text-ink` | Back, close, subtle toolbar icon actions (ensure `44×44px` hit box via `min-w-11 min-h-11` or `after:` expander) |
| **Danger** | `rounded-lg bg-danger-bg border border-[var(--tone-danger-border)] text-danger font-semibold hover:bg-danger-solid hover:text-white` | Delete meal / remove member (always confirm in `<dialog>`) |

### 4.3 Pill Segmented Controls & Scrollable Category Tabs

```tsx
// Pill Segmented Control (Panelo pill + Jakub layoutId)
<div role="tablist" aria-label="视图切换" className="inline-flex h-[var(--ctl-h-md)] w-full items-center rounded-full bg-surface-muted p-1">
  {options.map((opt) => {
    const active = opt.value === value;
    return (
      <button
        key={opt.value}
        type="button"
        role="tab"
        aria-selected={active}
        onClick={() => onChange(opt.value)}
        className="relative flex h-full flex-1 items-center justify-center rounded-full px-3 text-sm font-medium text-ink-secondary aria-selected:font-semibold aria-selected:text-ink transition-colors duration-150"
      >
        {active && (
          <m.span
            layoutId={layoutId}
            transition={SPRINGS.gentle}
            className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-elev-1)]"
          />
        )}
        <span className="relative z-10">{opt.label}</span>
      </button>
    );
  })}
</div>
```

**Horizontal Category Tabs (Menu / Dishes Filter Row)**:
- Single row, never wrap (`flex overflow-x-auto snap-x snap-proximity gap-2`), hide scrollbar visually (`[scrollbar-width:none]`), and apply **CSS scroll-driven edge-fade masks** (`animation-timeline: scroll(self inline)` with `@property --fade-start` & `--fade-end` per MWG `tabs` guide) so users immediately see off-screen categories without harsh drop shadows.

### 4.4 Semantic Tone Pills & Kitchen Role Badges (Panelo 3-Token Triple)

```tsx
// Unified Badge Formula: soft wash bg + subtle tinted border + AA/AAA foreground + optional leading icon
// Height 24px (compact) or 28px (filter chip), rounded-full (status/role) or rounded-md (metadata tag)
<span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--role-cook-border)] bg-role-cook-bg px-2.5 py-0.5 text-xs font-semibold text-role-cook">
  <ChefHatIcon size={13} /> 做菜
</span>
```

### 4.5 Inputs, Forms & Switches

- **Input Recipe** (`min-h-[44px]` touch / `38px` desktop, `text-base` = `16px` on mobile to prevent iOS Safari focus zoom!):
  ```tsx
  <input
    className="gc-input min-h-[var(--ctl-h-md)] w-full rounded-lg border border-input-border bg-surface px-3.5 text-base sm:text-sm text-ink placeholder:text-ink-subtle shadow-[var(--shadow-inset)] transition-[border-color,box-shadow] duration-150 focus-visible:border-[var(--border-focus)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] user-invalid:border-danger"
  />
  ```
- **Validation Timing**: Use `:user-invalid` (never raw `:invalid`). Validate on `blur` / `submit`, clear errors immediately on `input`. Always check `if (e.nativeEvent.isComposing) return` before handling `Enter` submit (critical for Chinese Pinyin IME!).
- **Switch**: Tactile `48×28px` pill (`role="switch"`, `aria-checked`) with `20×20px` white thumb animated exclusively via `translate-x-5` (`SPRINGS.snappy`), wrapped inside a `min-h-[44px]` hit target `<label>` or row.

### 4.6 Native `<dialog>` Bottom Sheet / Modal & `[popover]` Toast Stack

- **Mobile (`< 640px`)**: Anchored bottom sheet (`inset: auto 0 0 0`, `rounded-t-[24px]`, top grab handle `w-10 h-1 bg-hairline-strong rounded-full`, `max-h-[88dvh]`, `pb-[calc(var(--safe-b)+20px)]`).
- **Tablet/Desktop (`>= 640px`)**: Centered modal (`max-w-md`, `rounded-[20px]`, `scale 0.98 → 1` entry).
- **Mandatory Modern Web Guidance Rules**:
  - Open via `dialog.showModal()` (gives inert backdrop, top-layer, `Esc` & Android back-gesture dismiss, and automatic focus return to invoker—**do NOT add** `role="dialog"`, `aria-modal`, or manual focus trap!).
  - Set `closedby="any"` for light-dismiss dialogs (with pointer-rect `pointerdown`/`pointerup` fallback when `!('closedBy' in HTMLDialogElement.prototype)` for Safari), and `closedby="none"` + `cancel` guard for dirty forms.
  - Prevent background scroll purely in CSS (NEVER toggle `overflow: hidden` on `html`/`body`!):
    ```css
    dialog:modal {
      overscroll-behavior: contain;
    }
    dialog::backdrop {
      overflow: hidden;
      overscroll-behavior: contain;
      background: var(--bg-backdrop);
      backdrop-filter: blur(4px);
    }
    ```
  - Top-layer entry/exit uses `@starting-style` + `transition-behavior: allow-discrete` (declared **separately** after `transition`) + `overlay` in transition list, plus `data-closing` + `getAnimations()` exit fallback when `!(CSS.supports('overlay', 'auto') && canTransitionDisplay())`.
- **Toast Notifications**: Positioned above the bottom dock (`bottom: calc(var(--dock-h) + var(--safe-b) + 20px)`), using `popover="manual"` (or Sonner mounted into a consistent `role="region" aria-label="通知"` top-layer container), `3200ms` info/success, `5000ms` error/undo (paused on hover/focus), never blocking modals.

### 4.7 Domain Visualizations (Half-Star Rating, 6-Axis Radar, Activity Heatmap)

1. **Half-Star Rating**:
   - Read-only averages: `<meter class="rating" min="0" max="5" value="4.3" aria-valuetext="4.3 / 5 分">` masked with solid/outline star SVGs + tabular mono badge (`4.3`).
   - Interactive scoring: Native `<input type="range" min="0" max="5" step="0.5">` with `44px` row hit height + `var(--brand-solid)` (`#ffd230`) fill + companion `inputMode="decimal"` numeric box for 0.1 precision.
2. **6-Axis Flavor Radar Chart**:
   - Pure inline SVG (`200×200`), subtle `--border-hairline` concentric hexagonal grid (`5 / 3 / 1`), family-average dashed overlay (`--ink-muted`), active score polygon filled at `20%` brand amber / emerald with `2px` crisp stroke, animated via Calends' `morphPath` (`240ms ease-out`).
3. **Contribution Activity Heatmap** (Panelo + GanCook v1):
   - Rounded `3px` cells (`11×11px`, `3px` gap), 5 intensity stops (`0` = `--bg-surface-muted`, levels `1..4` = `rgb(var(--role-*-rgb) / 0.35..1.0)`), role-filtered with tabular mono streak KPI strip above (`总次数`, `最长连续`, `本周活跃`).

---

## 5. Curated 24-Icon `animateicons`-Style Animated SVG Icon Set

### 5.1 Unified Icon Architecture (`Avijit07x/animateicons` Pattern)

All 24 icons follow the exact `@animateicons/react/lucide` contract so icons from `@animateicons/react/lucide` and our 2 custom culinary/chore icons share one identical API:

- **Props**: `{ size?: number (default 20), color?: string (default "currentColor"), strokeWidth?: number, duration?: number (default 1), isAnimated?: boolean (default true), className?: string }`
- **Imperative Handle**: `forwardRef<{ startAnimation: () => void; stopAnimation: () => void }>` — lets parent buttons, dock tabs, or state changes drive the icon animation via `useIconHover` or `ref.current?.startAnimation()`.
- **Stroke Weight Match (Jakub `better-ui/icons.md`)**:
  - Regular text (`400`) / inactive nav tabs: `1.75px` (`vector-effect="non-scaling-stroke"` or Lucide `absoluteStrokeWidth`)
  - Semibold labels (`600`) / active nav tabs: `2.0px`
  - Standalone hero/badge emphasis: `2.25px`
- **SVG Geometry**: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `strokeLinecap="round"`, `strokeLinejoin="round"`, per-path `style={{ transformBox: "view-box", originX, originY }}`, gated by `useReducedMotion()`.
- **Important LazyMotion Note**: When writing custom icons in our repo (`src/components/icons/`), rely on the app's single root `<LazyMotion features={domMax}>` rather than wrapping every icon in nested `<LazyMotion features={domMin}>`. If installing `@animateicons/react/lucide` directly via `npx animateicons add <name>`, strip the inner `LazyMotion` wrapper so all icons share the root `domMax` provider cleanly.

### 5.2 Exact Trigger Policy

| Trigger Class | Desktop (`hover: hover`) | Mobile Touch (`hover: none`) | Notes |
| --- | --- | --- | --- |
| **`hover`** | Play on parent button/card `pointerenter` (via `useIconHover`) | No sticky hover; plays lightly on `tap` | Never loop infinitely |
| **`active`** | Plays once when route/tab becomes active | Plays once on tab tap (`active`) | Active tab also elevates stroke `1.75 → 2.0` & color |
| **`tap`** | Plays on click/press | Plays on tap | Tactile confirmation (camera shutter, plus spin, upload lift) |
| **`state-change`** | Plays ONLY when state flips (e.g. light↔dark, copied, voted, Home↔Outing) | Same | Always wrap swap in `AnimatePresence initial={false}` |

### 5.3 Complete 24-Icon Specification Table for GanCook v2

| # | GanCook Concept | Icon Name & Source (`Avijit07x/animateicons`) | SVG Micro-Animation Spec (Sub-Path Motion) | Trigger Rule |
| --- | --- | --- | --- | --- |
| 1 | **Home / Overview** | `HouseIcon` (`lucide/house-icon`) | Roof lifts `-1.5px` while door pops upward (`scaleY 0.8→1`, `450ms`) | `active` (dock) / `hover` |
| 2 | **Outing / Dining Out** | `StoreIcon` (`lucide/store-icon`) | Awning stripes bounce gently (`y: [0,-1.5,0]`, `500ms`) + 3D flip on mode toggle | `state-change` / `hover` |
| 3 | **Money-Burst / Cost** | `CoinsIcon` (`lucide/coins-icon`) | Front & back coin flip along X (`scaleX: [1, 0.2, 1.05, 1]`, staggered `150ms`) | `state-change` / `hover` |
| 4 | **Menu / Order Dishes** | `UtensilsIcon` (`lucide/utensils-icon`) | Fork tilts `+7°/-2°` & knife tilts `-7°/+2°` pivoting at handle bases (`originY: 22px`, `600ms`) | `active` (dock) / `hover` |
| 5 | **Meals / Meal Log** | `ClipboardListIcon` (`lucide/clipboard-list-icon`) | Checklist lines sequentially draw (`pathLength 0→1`, `80ms` stagger) | `active` (dock) / `hover` |
| 6 | **Prep / Groceries** | `ShoppingBasketIcon` (`lucide/shopping-basket-icon`) | Basket handle sways (`rotate: [0,-8,6,0]`) while body dips `1px` (`550ms`) | `active` (dock) / `hover` |
| 7 | **Camera / Shoot Dish** | `CameraIcon` (`lucide/camera-icon`) | Camera body compresses (`scaleY: [1,0.97,1]`) + lens aperture pulses (`scale: [1,0.6,1.15,1]`) | `tap` / `hover` |
| 8 | **Photo Gallery / Wall** | `ImageIcon` (`lucide/image-icon`) | Mountain peaks slide gently & sun circle pops (`scale: [1,1.25,1]`, `500ms`) | `hover` / `tap` |
| 9 | **Vote Winner / Crown** | `CrownIcon` (`lucide/crown-icon`) | Crown rises `-2px` with royal tilt (`rotate: [0,-8,6,0]`, `SPRINGS.bouncy`) | `state-change` (winner) / `hover` |
| 10 | **Vote / Appreciate** | `HeartIcon` (`lucide/heart-icon`) | Double-beat pulse (`scale: [1,1.22,0.94,1.12,1]`, `480ms`) + fills solid on voted | `state-change` / `tap` |
| 11 | **Star Rating** | `StarIcon` (`lucide/star-icon`) | Snappy rotate-pop (`rotate: [0,-12,8,0]`, `scale: [1,1.18,1]`, `420ms`) | `state-change` / `tap` |
| 12 | **6-Axis Flavor Radar** | `RadarIcon` (`lucide/radar-icon`) | Sweep arm rotates `360°` (`700ms ease-out`) while concentric rings pulse opacity | `hover` / `state-change` |
| 13 | **Chore: Chef / Cooking** | `ChefHatIcon` *(Custom `m.svg`, Lucide paths)* | Toque puff lifts & expands (`y: [0,-1.8,0]`, `scale: [1,1.06,1]`, `originY: 17px`, `520ms`) | `active` / `state-change` |
| 14 | **Chore: Dishwasher / Clean** | `DropletsIcon` (`lucide/droplets-icon`) | Pair of droplets fall & reappear sequentially (`y: [0,2,0]`, `opacity`, `120ms` stagger) | `state-change` / `hover` |
| 15 | **Cozy Save / Sparkle** | `SparklesIcon` (`lucide/sparkles-icon`) | Main 4-point star tilts `+14°/-8°`, mini cross spins `45°`, dot pops (`scale 1.4`) | `state-change` (save mode) |
| 16 | **Stats / Analytics** | `ChartBarBigIcon` (`lucide/chart-bar-big-icon`) | Three vertical bars spring up staggered (`scaleY: [0.4,1.08,1]`, `originY: 20px`, `70ms` stagger) | `active` (dock) / `hover` |
| 17 | **Profile / Me** | `UserRoundIcon` (`lucide/user-round-icon`) | Head nods gently (`y: [0,-1.5,0]`) while shoulders settle (`scaleX: [1,1.04,1]`, `450ms`) | `active` (dock) / `hover` |
| 18 | **Admin / Settings** | `SettingsIcon` (`lucide/settings-icon`) | Gear rotates smoothly `90°` (`500ms var(--ease-out)`) | `hover` / `tap` |
| 19 | **Theme: Light (Sun)** | `SunIcon` (`lucide/sun-icon`) | Rays expand & rotate `45°` (`480ms`) on light-mode activation | `state-change` |
| 20 | **Theme: Dark (Moon)** | `MoonIcon` (`lucide/moon-icon`) | Crescent rocks gently (`rotate: [0,-18,8,0]`, `520ms`) on dark-mode activation | `state-change` |
| 21 | **Add / Create (`+`)** | `PlusIcon` (`lucide/plus-icon`) | Cross rotates `90°` (`300ms SPRINGS.snappy`) on hover/tap | `tap` / `hover` |
| 22 | **Confirm / Copied (`✓`)** | `CheckIcon` (`lucide/check-icon`) | Check stroke draws cleanly (`pathLength: [0,1]`, `320ms ease-out`) | `state-change` |
| 23 | **Delete / Remove** | `Trash2Icon` (`lucide/trash-2-icon`) | Lid hinges open `-24°` (`originX: 3px, originY: 6px`), inner bars dip, bin settles (`scaleY 0.94→1`) | `hover` / `tap` |
| 24 | **Upload / Search / Close / Back** *(Core Nav & Utility Micro-Pack)* | `UploadIcon` (`lucide/upload-icon`), `SearchIcon` (`lucide/search-icon`), `XIcon` (`lucide/x-icon`), `ChevronLeftIcon` (`lucide/chevron-left-icon`) | Upload arrow lifts `-3px` out of tray; Search lens tilts `-10°` & zooms `1.08`; X bars cross-draw (`pathLength`); Back chevron nudges `-2.5px` left | `tap` / `hover` |

> **Count Note**: Rows 1–23 provide 23 primary domain icons; Row 24 specifies the 4 atomic navigation/utility icons (`UploadIcon`, `SearchIcon`, `XIcon`, `ChevronLeftIcon`), bringing the full registry to 27 lightweight icons (all built on the single Lucide 24px grid; 26 directly available in `@animateicons/react/lucide` + 1 custom `ChefHatIcon`).

---

## 6. Minimalist Landing Page Blueprint (`/`)

The user requested a **clean, lightweight, fast landing page** for unauthenticated visitors (easy to polish later without blocking GanCook v2 launch). Authenticated users bypass `/` immediately via server/client redirect to `/home`; uninitialized instances redirect to `/setup`.

### Structure & Visual Rhythm (Hugging Face Editorial + Calends Calm)

```
┌────────────────────────────────────────────────────────┐
│ Top Bar (h-14, max-w-3xl mx-auto, px-4)                │
│ [🍳 GanCook]                       [主题] [登录 pill]   │
├────────────────────────────────────────────────────────┤
│ Hero Section (pt-12 pb-10, max-w-2xl mx-auto, centered)│
│                                                        │
│   [ ✦ 家庭饮食小管家 · Self-Hosted PWA ]  (Amber Wash)  │
│                                                        │
│   今晚吃什么，                                          │
│   全家一起决定。        (display 40px, tracking -0.025) │
│                                                        │
│   点菜、备菜、晒图投票与家务记录——                      │
│   为小家庭打造的轻量厨房协作空间。 (ink-secondary 17px)  │
│                                                        │
│   [ 进入厨房 → (Action Ink Pill) ]  [ 了解更多 (Sec) ] │
├────────────────────────────────────────────────────────┤
│ Compact Feature Strip (3 Hairline Cards, 1-col -> 3-col)│
│ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐     │
│ │ [Utensils]   │ │ [Camera]     │ │ [ChartBar]   │     │
│ │ 餐前点菜备菜  │ │ 菜品晒图打分  │ │ 贡献热力统计  │     │
│ │ 在家/外出切换 │ │ 六维雷达评价  │ │ 厨师洗碗打卡  │     │
│ └──────────────┘ └──────────────┘ └──────────────┘     │
├────────────────────────────────────────────────────────┤
│ Minimal Footer (border-t border-hairline-soft, py-6)   │
│ GanCook v2 · Rust + PWA · 私有部署，数据归家庭所有       │
└────────────────────────────────────────────────────────┘
```

### Engineering Constraints for Landing (`/`)
- **Zero Heavy Assets**: No autoplaying hero video, no 3D canvas, no oversized hero banners. Pure typography, hairline cards, and 3 animated SVG icons (`< 15 KB` incremental payload).
- **LCP < 0.8s**: Hero headline + CTA render immediately in initial HTML/SSR or first React paint; staged entrance uses Jakub's subtle `100ms` chunk stagger (`opacity + 12px Y + 4px blur`, `300ms ease-out`, `prefers-reduced-motion` safe).
- **Auth Action**: Single primary Hugging Face black pill button (`进入厨房 →` / `初始化家庭` if fresh instance) navigating to `/login` or `/setup`.

---

## 7. Mobile PWA Layout Geometry & Touch/Upload Engineering

### 7.1 Responsive App Shell Geometry

```css
/* Primary Mobile-First Column with Calm Desktop Framing */
.gc-shell {
  margin-inline: auto;
  min-block-size: 100dvh; /* Dynamic viewport height — never breaks with mobile URL bar */
  inline-size: 100%;
  max-inline-size: 28rem; /* 448px mobile-first default (max-w-md) */
  padding-inline: 1rem;
  padding-block-start: calc(1rem + var(--safe-t));
  padding-block-end: calc(var(--dock-h) + var(--safe-b) + 2.5rem);
}

/* Tablet / Desktop breathing room for dense screens (Menu Grid, Photo Wall, Stats) */
@media (min-width: 768px) {
  .gc-shell[data-wide="true"] {
    max-inline-size: 48rem; /* 768px — 2-column dish grid & side-by-side stats */
  }
}

/* WCAG 2.4.11 Focus Not Obscured: prevent focused inputs hiding behind floating dock */
html {
  scroll-padding-bottom: calc(var(--dock-h) + var(--safe-b) + 28px);
  scroll-padding-top: calc(56px + var(--safe-t));
}
```

### 7.2 Floating Frosted Bottom Dock (6 Tabs)

- **Tabs**: `Home (今日)`, `Meals (饭局)`, `Prep (备菜)`, `Dishes (菜单)`, `Stats (统计)`, `Me (我的)`.
- **Auto-Hide**: Hidden on full-screen focused flows (`/meals/:id/order` uses a sticky dark action pill `"已点 N 道 · 提交"` instead, and `/login`, `/setup`, `/`).
- **Exact Geometry**:
  - `position: fixed; inset-inline: 0; bottom: 0; z-index: 40; pointer-events: none;`
  - Bottom clearance: `padding-bottom: max(12px, calc(var(--safe-b) + 8px))`
  - Inner pill container: `pointer-events-auto flex items-center gap-0.5 rounded-full p-1.5 bg-[var(--bg-glass)] backdrop-blur-xl backdrop-saturate-150 shadow-[var(--shadow-dock)]`
  - Each tab item: `relative flex h-12 min-w-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px]` — guarantees `>= 48×52px` hit target even on `360px`-wide phones (`6 × 52px + gaps + padding = 336px <= 360px` with zero overflow!).
  - Active indicator: `m.span` with `layoutId="dock-active-pill"`, `rounded-full bg-surface shadow-[var(--shadow-elev-1)]`, active icon color `--brand-text` (or `--ink-primary` + golden dot/tint) and `strokeWidth={2}`.

### 7.3 Touch Targets & Hit-Area Expansion

- Every button, tab, link in navigation, checkbox/switch label, and rating control maintains at least **`44×44px`** under `@media (pointer: coarse)` (WCAG 2.5.5).
- For compact visual icon buttons (`28–32px` visible circle, e.g., dialog close `X` or dish quick-remove), expand the hit area without shifting layout:
  ```tsx
  className="relative inline-flex size-8 items-center justify-center rounded-full after:absolute after:left-1/2 after:top-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2"
  ```
- Never overlap two expanded hit areas; shrink `after:size-*` if sibling spacing is `< 12px`.
- Always put `pointer-events-none` on decorative washes, glows, and gradient scrims.

### 7.4 Mobile Chrome / iOS Safari Reliable `<input type="file">` (`FileTrigger`)

**CRITICAL ENGINEERING REQUIREMENT (Proven in GanCook v1)**:
Mobile Chrome and iOS Safari frequently block programmatic `inputRef.current.click()` calls when triggered inside a `<dialog>` modal, Radix/Base UI sheet, or after an async state microtask.

**Mandatory Pattern — Direct Transparent Overlay Input**:
```tsx
export function FileTrigger({
  accept = "image/*",
  capture,
  multiple,
  disabled,
  ariaLabel,
  className,
  onFiles,
  children,
}: {
  accept?: string;
  capture?: "user" | "environment";
  multiple?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  onFiles: (files: File[]) => void;
  children: React.ReactNode;
}) {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // MUST snapshot FileList BEFORE clearing e.target.value:
    // Chromium mutates the live FileList to empty when value is reset!
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (picked.length > 0) onFiles(picked);
  };

  return (
    <label
      className={cn(
        "relative inline-flex min-h-[44px] cursor-pointer select-none items-center justify-center",
        disabled && "pointer-events-none opacity-45",
        className,
      )}
    >
      {children}
      <input
        type="file"
        accept={accept}
        capture={capture}
        multiple={multiple}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={handleChange}
        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 [&::file-selector-button]:h-full [&::file-selector-button]:w-full [&::file-selector-button]:cursor-pointer [&::file-selector-button]:border-0"
      />
    </label>
  );
}
```
- **Never** hide `<input type="file">` with `display: none` or `hidden` + `ref.click()`.
- Always provide two explicit mobile photo triggers where appropriate: **"拍照"** (`capture="environment"`) and **"从相册选"** (no `capture`, `multiple` enabled).

---

## 8. Modern Web Platform Checklist (From `modern-web-guidance`)

| Domain | Required Pattern in GanCook v2 | Anti-Pattern to Avoid |
| --- | --- | --- |
| **PWA & Offline Caching** | Standard Web App Manifest (`display: "standalone"`, `theme_color`, maskable icons) + Service Worker (`NetworkFirst` HTML, `CacheFirst` hashed JS/CSS/fonts, `StaleWhileRevalidate` GET APIs; never cache `POST`). *(Note: `modern-web-guidance` gates the volatile single-engine `install-web-app` / `navigator.install` API behind explicit opt-in — we intentionally use standard cross-browser PWA manifest install instead.)* | Do not use `Cache-Control: no-store` on non-sensitive UI shells (breaks bfcache); do not rely on single-engine `navigator.install`. |
| **Modals & Bottom Sheets** | Native `<dialog>` opened via `showModal()`, `closedby="any"` (+ pointer-rect fallback for Safari), `overscroll-behavior: contain` on BOTH `dialog:modal` and `dialog::backdrop` (`overflow: hidden` on `::backdrop`). | Never lock scroll with `overflow: hidden` / `position: fixed` on `html` or `body`; never add redundant `role="dialog"` or `aria-modal`. |
| **Top-Layer Animation** | `@starting-style` + `transition-property: opacity, transform, display, overlay` + separate `transition-behavior: allow-discrete` + `data-closing` exit fallback for Firefox/Safari. | Never put `allow-discrete` inside the `transition` shorthand. |
| **Popovers & Toasts** | `[popover="auto"]` for action menus; `[popover="manual"]` for toast stack (feature-detect `'popover' in HTMLElement.prototype` before lazy-loading `@oddbird/popover-polyfill`). | Never combine `popovertarget` and `commandfor` on the same button. |
| **View Transitions** | Progressive `document.startViewTransition()` on Dish Card → Dish Detail / Meal Card → Meal Detail hero morphs, shifting programmatic focus to the destination `<h1>` (`tabindex="-1"`) on `transition.finished`. Clean up temporary `view-transition-name` after finish. | Never assign the same `view-transition-name` to two simultaneously visible elements; never animate actively running spinners inside a VT snapshot. |
| **Dark Mode** | `<meta name="color-scheme" content="light dark">` + `:root { color-scheme: light dark; }` + `:has(> head > meta[...])` + `light-dark()` tokens + inline FOUC script + theme-switch transition suppression. Default to System; tri-state (`跟随系统 / 浅色 / 深色`) in Settings/Me, two-state comfort flip in compact chrome. | Never auto-delete a user's pinned preference just because the OS happens to match it later. |
| **Scroll-Driven Motion** | `@supports ((animation-timeline: view()) and (animation-range: entry))` + `@media (prefers-reduced-motion: no-preference)` for horizontal category edge fades (`scroll(self inline)` + `@property`) and subtle photo wall reveals. | Never ship `scroll-timeline-polyfill`; always place `animation-timeline` AFTER the `animation` shorthand. |
| **Forms & CJK Mobile UX** | `font-size: max(1rem, 1em)` on inputs (zero iOS zoom), `inputmode="decimal"`/`"numeric"`, `enterkeyhint`, `:user-invalid`, `KeyboardEvent.isComposing` guard before Enter-to-submit, `<search>` wrapper for dish/meal search. | Never use `type="number"` for PINs/codes; never trigger live validation errors on every keystroke before blur. |
| **Core Web Vitals (LCP / INP / CLS)** | Explicit `aspect-ratio` / `width` + `height` on all dish photos, `fetchpriority="high"` on above-the-fold hero photo only, `loading="lazy"` below fold, `content-visibility: auto` + `contain-intrinsic-size` on long meal histories (>30 items), `scheduler.yield()` for client image compression loops. | Never lazy-load the LCP image; never apply global `will-change: transform`. |

---

## 9. Quick Implementation Reference for Engineering Agents

1. **Bootstrap Stylesheet**: Copy Section 2.2 into `src/styles/tokens.css`, import it first in `src/main.tsx`, and add the Section 2.1 `<meta>` + inline FOUC script into `index.html`.
2. **Bootstrap Motion**: Copy `SPRINGS`, `DURATIONS`, and `EASINGS` (Section 3.2) into `src/lib/motion.ts`; wrap `<App />` in `<LazyMotion features={domMax} strict><MotionConfig reducedMotion="user">`.
3. **Icons**: Install `@animateicons/react` (or scaffold into `src/components/icons/` via `npx animateicons add`) for the 26 verified Lucide icons in Section 5.3 + author the 1 custom `ChefHatIcon` using the same `m.svg` + `forwardRef` contract.
4. **Core Primitives First**: Build `Button`, `Card`, `Badge`, `Segmented`, `Input`, `Switch`, `DialogSheet`, `FileTrigger`, `BottomDock`, `HalfStars`, `RadarChart`, `ContributionHeatmap`, and `moneyBurst` directly from Sections 3–7.
5. **Pre-Ship Visual & Motion Audit Checklist**:
   - Zero `transition-all` / `transition: all` in codebase
   - Zero raw hex values in TSX components (semantic tokens only)
   - Every pressable button uses `0.96` active scale and excludes `:disabled`
   - Every content food photo has `outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10`
   - Every `<dialog>` sets `overscroll-behavior: contain` on modal & backdrop
   - Every upload trigger uses `<FileTrigger>` direct overlay `<input type="file">`
   - Test both Light and Dark themes + `prefers-reduced-motion: reduce` + 360px mobile viewport width
