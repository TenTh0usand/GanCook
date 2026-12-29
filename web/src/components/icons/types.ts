import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  type CSSProperties,
  type ForwardedRef,
  type KeyboardEvent,
  type MouseEvent,
  type MouseEventHandler,
  type PointerEvent,
} from "react";
import {
  useAnimation,
  type MotionStyle,
} from "motion/react";
import { subscribeReducedMotion, useLiveReducedMotion } from "@/lib/motion";

export interface AnimatedIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

export interface AnimatedIconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
  /** Speed multiplier (1 = default spec speed; never pass milliseconds). */
  duration?: number;
  isAnimated?: boolean;
  duotone?: boolean;
  /** Semantic active state: transitioning false -> true triggers a one-shot activation animation. */
  active?: boolean;
  /** Play once immediately on mount when mounted already active (e.g., conditional CheckIcon). */
  playOnMount?: boolean;
  /** Declarative trigger token: changing this value replays the icon animation once. */
  triggerKey?: number | string;
  /** Disabled actions never play activation/success animations. */
  disabled?: boolean;
  className?: string;
  fill?: string;
  style?: CSSProperties;
  "aria-hidden"?: boolean | "true" | "false";
  "aria-label"?: string;
  onMouseEnter?: MouseEventHandler<SVGSVGElement>;
  onMouseLeave?: MouseEventHandler<SVGSVGElement>;
}

export interface IconTriggerOptions {
  active?: boolean;
  playOnMount?: boolean;
  triggerKey?: number | string;
  disabled?: boolean;
  onMouseEnter?: MouseEventHandler<SVGSVGElement>;
  onMouseLeave?: MouseEventHandler<SVGSVGElement>;
}

export const DEFAULT_ICON_SIZE = 20;
export const DEFAULT_STROKE_WIDTH = 1.75;
export const DUOTONE_FILL_OPACITY = 0.14;
export const ICON_EASE: [number, number, number, number] = [0.2, 0, 0, 1];

/**
 * Guard duration multiplier so an accidental millisecond value (e.g. 300)
 * never stalls an icon animation; spec contract keeps `duration` as a multiplier.
 */
export function normalizeIconDuration(duration = 1): number {
  if (!Number.isFinite(duration) || duration <= 0) return 1;
  return duration > 10 ? 1 : duration;
}

export function duotoneFillProps(duotone?: boolean): {
  fill?: string;
  fillOpacity?: number;
} {
  return duotone
    ? { fill: "currentColor", fillOpacity: DUOTONE_FILL_OPACITY }
    : {};
}

/**
 * Anchors SVG child transforms to exact 24x24 viewBox coordinates across
 * Chrome, Safari, and Firefox regardless of rendered pixel size.
 */
export function viewBoxOrigin(x: number, y: number): MotionStyle {
  return {
    transformBox: "view-box",
    originX: `${x}px`,
    originY: `${y}px`,
  };
}

function isFineHoverPointer(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

/**
 * Shared animation controller hook for GanCook v2 animated icons.
 * - Touch, click, keyboard, and semantic state (`active`/`triggerKey`) ALL trigger animations
 *   regardless of `(hover: hover)` or PWA/dark mode.
 * - Hover on `<svg>` acts only as an additional fine-pointer preview when uncontrolled.
 * - Live-syncs with `prefers-reduced-motion: reduce`: cancels immediately on reduce and
 *   resumes on the very next activation when restored to `no-preference`.
 * - Resets to `"normal"` before starting `"animate"` so repeated touch/click triggers always replay.
 */
export function useIconTrigger(
  isAnimated = true,
  ref?: ForwardedRef<AnimatedIconHandle>,
  options?: IconTriggerOptions,
) {
  const controls = useAnimation();
  const hookReduced = useLiveReducedMotion();
  const isControlledRef = useRef(false);
  const disabled = Boolean(options?.disabled);
  const canAnimate = isAnimated && !disabled && !hookReduced;

  const onMouseEnterProp = options?.onMouseEnter;
  const onMouseLeaveProp = options?.onMouseLeave;

  const startAnimation = useCallback(() => {
    if (!isAnimated || disabled || hookReduced) {
      controls.set("normal");
      return;
    }
    controls.set("normal");
    void controls.start("animate");
  }, [controls, disabled, hookReduced, isAnimated]);

  const stopAnimation = useCallback(() => {
    void controls.start("normal");
  }, [controls]);

  // Live reduced-motion preference listener: cancel in-flight icon animation on reduce
  useEffect(() => {
    if (hookReduced) {
      controls.set("normal");
    }
    return subscribeReducedMotion((reduced) => {
      if (reduced) {
        controls.set("normal");
      }
    });
  }, [controls, hookReduced]);

  // Semantic activation: play once when `active` transitions false -> true
  // (or immediately on mount when `playOnMount` is true and icon mounts already active)
  const prevActiveRef = useRef<boolean | undefined>(
    options?.playOnMount ? false : options?.active,
  );
  useEffect(() => {
    const nextActive = options?.active;
    if (nextActive && !prevActiveRef.current) {
      startAnimation();
    } else if (nextActive === false && prevActiveRef.current) {
      stopAnimation();
    }
    prevActiveRef.current = nextActive;
  }, [options?.active, startAnimation, stopAnimation]);

  // Declarative replay token: play once whenever `triggerKey` changes (after initial mount)
  const prevTriggerKeyRef = useRef<number | string | undefined>(options?.triggerKey);
  useEffect(() => {
    const nextKey = options?.triggerKey;
    if (nextKey !== undefined && nextKey !== prevTriggerKeyRef.current) {
      startAnimation();
    }
    prevTriggerKeyRef.current = nextKey;
  }, [options?.triggerKey, startAnimation]);

  useImperativeHandle(
    ref,
    () => {
      isControlledRef.current = true;
      return {
        startAnimation,
        stopAnimation,
      };
    },
    [startAnimation, stopAnimation],
  );

  const handleMouseEnter = useCallback(
    (e: MouseEvent<SVGSVGElement>) => {
      if (!isControlledRef.current && canAnimate && isFineHoverPointer()) {
        startAnimation();
      }
      onMouseEnterProp?.(e);
    },
    [canAnimate, onMouseEnterProp, startAnimation],
  );

  const handleMouseLeave = useCallback(
    (e: MouseEvent<SVGSVGElement>) => {
      if (!isControlledRef.current && isFineHoverPointer()) {
        void controls.start("normal");
      }
      onMouseLeaveProp?.(e);
    },
    [controls, onMouseLeaveProp],
  );

  return {
    controls,
    canAnimate,
    prefersReducedMotion: Boolean(hookReduced),
    startAnimation,
    stopAnimation,
    handleMouseEnter,
    handleMouseLeave,
  };
}

/**
 * Parent-side unified icon trigger helper:
 * - Fine pointers (mouse/pen): hover previews animation and resets on leave.
 * - Touch/click/keyboard: semantic activation triggers animation cleanly without
 *   double-firing between pointerDown and click, and skips disabled elements.
 */
export function useIconHover<T extends HTMLElement = HTMLElement>(disabled = false) {
  const ref = useRef<AnimatedIconHandle>(null);

  const onPointerEnter = useCallback(
    (e: PointerEvent<T>) => {
      if (disabled) return;
      if (e.pointerType === "mouse" || e.pointerType === "pen") {
        ref.current?.startAnimation();
      }
    },
    [disabled],
  );

  const onPointerLeave = useCallback((e: PointerEvent<T>) => {
    if (e.pointerType === "mouse" || e.pointerType === "pen") {
      ref.current?.stopAnimation();
    }
  }, []);

  const onPointerDown = useCallback(
    (e: PointerEvent<T>) => {
      if (disabled) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      ref.current?.startAnimation();
    },
    [disabled],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent<T>) => {
      if (disabled) return;
      if (e.key === "Enter" || e.key === " ") {
        ref.current?.startAnimation();
      }
    },
    [disabled],
  );

  const trigger = useCallback(() => {
    if (disabled) return;
    ref.current?.startAnimation();
  }, [disabled]);

  return {
    ref,
    trigger,
    triggerProps: {
      onPointerEnter,
      onPointerLeave,
    },
    activationProps: {
      onPointerEnter,
      onPointerLeave,
      onPointerDown,
      onKeyDown,
    },
  };
}

export function buildSvgBaseProps(props: AnimatedIconProps) {
  const {
    size = DEFAULT_ICON_SIZE,
    color,
    strokeWidth = DEFAULT_STROKE_WIDTH,
    className,
    fill = "none",
    style,
    "aria-hidden": ariaHidden,
    "aria-label": ariaLabel,
  } = props;

  const resolvedStroke = color ?? "currentColor";
  const mergedStyle: MotionStyle =
    color && color !== "currentColor"
      ? { color, overflow: "visible", ...style }
      : { overflow: "visible", ...style };

  return {
    xmlns: "http://www.w3.org/2000/svg",
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill,
    stroke: resolvedStroke,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    style: mergedStyle,
    "aria-hidden": ariaHidden ?? (ariaLabel ? undefined : ("true" as const)),
    "aria-label": ariaLabel,
    role: ariaLabel ? ("img" as const) : undefined,
  };
}
