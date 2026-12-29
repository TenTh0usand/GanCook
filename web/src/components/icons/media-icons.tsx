import { forwardRef } from "react";
import { m, type Variants } from "motion/react";
import {
  buildSvgBaseProps,
  duotoneFillProps,
  ICON_EASE,
  normalizeIconDuration,
  useIconTrigger,
  viewBoxOrigin,
  type AnimatedIconHandle,
  type AnimatedIconProps,
} from "./types";

/* -------------------------------------------------------------------------- */
/*  CameraIcon — body compresses while lens aperture pulses                   */
/* -------------------------------------------------------------------------- */
const cameraBodyVariants: Variants = {
  normal: { scaleY: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scaleY: [1, 0.96, 1],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

const cameraLensVariants: Variants = {
  normal: { scale: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scale: [1, 0.6, 1.15, 1],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const CameraIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function CameraIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
      duotone = false,
      active,
      triggerKey,
      disabled,
      onMouseEnter,
      onMouseLeave,
    } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );
    const duo = duotoneFillProps(duotone);

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"
          {...duo}
          variants={cameraBodyVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 20)}
        />
        <m.circle
          cx="12"
          cy="13"
          r="3"
          variants={cameraLensVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 13)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  ImageIcon — mountain peaks slide gently & sun circle pops (500ms)         */
/* -------------------------------------------------------------------------- */
const imageSunVariants: Variants = {
  normal: { scale: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scale: [1, 1.25, 1],
    transition: { duration: 0.5 * d, ease: ICON_EASE },
  }),
};

const imageMountainVariants: Variants = {
  normal: { x: 0, y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, -1, 0.5, 0],
    y: [0, -0.8, 0],
    transition: { duration: 0.5 * d, ease: ICON_EASE },
  }),
};

export const ImageIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ImageIcon(props, ref) {
    const { duration = 1, isAnimated = true, active, triggerKey, disabled, onMouseEnter, onMouseLeave } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
        <m.circle
          cx="9"
          cy="9"
          r="2"
          variants={imageSunVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(9, 9)}
        />
        <m.path
          d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"
          variants={imageMountainVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(13.5, 16)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  CrownIcon — rises -2px with royal tilt                                    */
/* -------------------------------------------------------------------------- */
const crownVariants: Variants = {
  normal: { y: 0, rotate: 0, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -2, 0],
    rotate: [0, -8, 6, 0],
    transition: { duration: 0.52 * d, ease: ICON_EASE },
  }),
};

export const CrownIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function CrownIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
      duotone = false,
      active,
      triggerKey,
      disabled,
      onMouseEnter,
      onMouseLeave,
    } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );
    const duo = duotoneFillProps(duotone);

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.g
          variants={crownVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 16)}
        >
          <path
            d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"
            {...duo}
          />
          <path d="M5 21h14" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  HeartIcon — crisp single pop 1 -> 1.10 -> 1 (340ms)                       */
/* -------------------------------------------------------------------------- */
const heartVariants: Variants = {
  normal: { scale: 1, transition: { duration: 0.18, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scale: [1, 1.1, 1],
    transition: { duration: 0.34 * d, ease: ICON_EASE },
  }),
};

export const HeartIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function HeartIcon(props, ref) {
    const { duration = 1, isAnimated = true, active, triggerKey, disabled, onMouseEnter, onMouseLeave } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
          variants={heartVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  StarIcon — snappy rotate-pop (420ms), supports solid fill                 */
/* -------------------------------------------------------------------------- */
const starVariants: Variants = {
  normal: {
    rotate: 0,
    scale: 1,
    transition: { duration: 0.2, ease: ICON_EASE },
  },
  animate: (d: number = 1) => ({
    rotate: [0, -12, 8, 0],
    scale: [1, 1.18, 1],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const StarIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function StarIcon(props, ref) {
    const { duration = 1, isAnimated = true, active, triggerKey, disabled, onMouseEnter, onMouseLeave } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"
          variants={starVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  RadarIcon — sweep arm rotates 360deg while rings pulse opacity (700ms)    */
/* -------------------------------------------------------------------------- */
const radarSweepVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, 360],
    transition: { duration: 0.7 * d, ease: ICON_EASE },
  }),
};

const radarInnerRingVariants: Variants = {
  normal: { opacity: 1, transition: { duration: 0.2 } },
  animate: (d: number = 1) => ({
    opacity: [1, 0.45, 1],
    transition: { duration: 0.55 * d, ease: ICON_EASE },
  }),
};

const radarOuterRingVariants: Variants = {
  normal: { opacity: 1, transition: { duration: 0.2 } },
  animate: (d: number = 1) => ({
    opacity: [1, 0.45, 1],
    transition: { duration: 0.55 * d, delay: 0.1 * d, ease: ICON_EASE },
  }),
};

export const RadarIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function RadarIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
      duotone = false,
      active,
      triggerKey,
      disabled,
      onMouseEnter,
      onMouseLeave,
    } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );
    const duo = duotoneFillProps(duotone);

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        {duotone && (
          <circle cx="12" cy="12" r="10" stroke="none" {...duo} />
        )}
        <m.g
          variants={radarOuterRingVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        >
          <path d="M19.07 4.93A10 10 0 0 0 6.99 3.34" />
          <path d="M4 6h.01" />
          <path d="M2.29 9.62A10 10 0 1 0 21.31 8.35" />
        </m.g>
        <m.g
          variants={radarInnerRingVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        >
          <path d="M16.24 7.76A6 6 0 1 0 8.23 16.67" />
          <path d="M12 18h.01" />
          <path d="M17.99 11.66A6 6 0 0 1 15.77 16.67" />
        </m.g>
        <circle cx="12" cy="12" r="2" {...duo} />
        <m.path
          d="m13.41 10.59 5.66-5.66"
          variants={radarSweepVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  SparklesIcon — main star tilts +14/-8deg, mini cross spins 45deg, dot pop */
/* -------------------------------------------------------------------------- */
const sparkleMainVariants: Variants = {
  normal: {
    rotate: 0,
    scale: 1,
    transition: { duration: 0.25, ease: ICON_EASE },
  },
  animate: (d: number = 1) => ({
    rotate: [0, 14, -8, 0],
    scale: [1, 1.06, 1],
    transition: { duration: 0.52 * d, ease: ICON_EASE },
  }),
};

const sparkleCrossVariants: Variants = {
  normal: {
    rotate: 0,
    scale: 1,
    transition: { duration: 0.25, ease: ICON_EASE },
  },
  animate: (d: number = 1) => ({
    rotate: [0, 45, 0],
    scale: [1, 1.15, 1],
    transition: { duration: 0.48 * d, ease: ICON_EASE },
  }),
};

const sparkleDotVariants: Variants = {
  normal: { scale: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scale: [1, 1.4, 1],
    transition: { duration: 0.46 * d, delay: 0.08 * d, ease: ICON_EASE },
  }),
};

export const SparklesIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function SparklesIcon(props, ref) {
    const { duration = 1, isAnimated = true, active, triggerKey, disabled, onMouseEnter, onMouseLeave } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"
          variants={sparkleMainVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        />
        <m.g
          variants={sparkleCrossVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(20, 5)}
        >
          <path d="M20 3v4" />
          <path d="M22 5h-4" />
        </m.g>
        <m.g
          variants={sparkleDotVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(4, 18)}
        >
          <path d="M4 17v2" />
          <path d="M5 18H3" />
        </m.g>
      </m.svg>
    );
  },
);
