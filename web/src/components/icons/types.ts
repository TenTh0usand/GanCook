import {
  useCallback,
  useImperativeHandle,
  useRef,
  type CSSProperties,
  type ForwardedRef,
  type MouseEvent,
  type MouseEventHandler,
  type PointerEvent,
} from "react";
import {
  useAnimation,
  useReducedMotion,
  type MotionStyle,
} from "motion/react";

export interface AnimatedIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

export interface AnimatedIconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
  duration?: number;
  isAnimated?: boolean;
  duotone?: boolean;
  className?: string;
  fill?: string;
  style?: CSSProperties;
  "aria-hidden"?: boolean | "true" | "false";
  "aria-label"?: string;
  onMouseEnter?: MouseEventHandler<SVGSVGElement>;
  onMouseLeave?: MouseEventHandler<SVGSVGElement>;
}

export interface IconTriggerOptions {
  onMouseEnter?: MouseEventHandler<SVGSVGElement>;
  onMouseLeave?: MouseEventHandler<SVGSVGElement>;
}

export const DEFAULT_ICON_SIZE = 20;
export const DEFAULT_STROKE_WIDTH = 1.75;
export const DUOTONE_FILL_OPACITY = 0.14;
export const ICON_EASE: [number, number, number, number] = [0.2, 0, 0, 1];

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

function isHoverCapable(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(hover: hover)").matches;
}

/**
 * Shared animation controller hook for GanCook v2 animated icons.
 * Respects `useReducedMotion()` and `isAnimated`, exposes imperative
 * `startAnimation`/`stopAnimation` handles, and limits self-hover to
 * hover-capable pointers when not controlled by a parent ref.
 */
export function useIconTrigger(
  isAnimated = true,
  ref?: ForwardedRef<AnimatedIconHandle>,
  options?: IconTriggerOptions,
) {
  const controls = useAnimation();
  const prefersReducedMotion = useReducedMotion();
  const isControlledRef = useRef(false);
  const canAnimate = isAnimated && !prefersReducedMotion;

  const onMouseEnterProp = options?.onMouseEnter;
  const onMouseLeaveProp = options?.onMouseLeave;

  const startAnimation = useCallback(() => {
    if (!canAnimate) return;
    void controls.start("animate");
  }, [canAnimate, controls]);

  const stopAnimation = useCallback(() => {
    void controls.start("normal");
  }, [controls]);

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
      if (!isControlledRef.current && canAnimate && isHoverCapable()) {
        void controls.start("animate");
      }
      onMouseEnterProp?.(e);
    },
    [canAnimate, controls, onMouseEnterProp],
  );

  const handleMouseLeave = useCallback(
    (e: MouseEvent<SVGSVGElement>) => {
      if (!isControlledRef.current && isHoverCapable()) {
        void controls.start("normal");
      }
      onMouseLeaveProp?.(e);
    },
    [controls, onMouseLeaveProp],
  );

  return {
    controls,
    canAnimate,
    prefersReducedMotion: Boolean(prefersReducedMotion),
    startAnimation,
    stopAnimation,
    handleMouseEnter,
    handleMouseLeave,
  };
}

/**
 * Parent-side hover trigger helper (animateicons pattern).
 * Drives an icon's imperative handle on mouse/pen hover while avoiding
 * sticky hover states on touch pointers.
 */
export function useIconHover<T extends HTMLElement = HTMLElement>() {
  const ref = useRef<AnimatedIconHandle>(null);

  const onPointerEnter = useCallback((e: PointerEvent<T>) => {
    if (e.pointerType === "mouse" || e.pointerType === "pen") {
      ref.current?.startAnimation();
    }
  }, []);

  const onPointerLeave = useCallback((e: PointerEvent<T>) => {
    if (e.pointerType === "mouse" || e.pointerType === "pen") {
      ref.current?.stopAnimation();
    }
  }, []);

  return {
    ref,
    triggerProps: {
      onPointerEnter,
      onPointerLeave,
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
