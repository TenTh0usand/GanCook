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
/*  StoreIcon — awning bounces gently (500ms)                                 */
/* -------------------------------------------------------------------------- */
const storeAwningVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -1.5, 0],
    transition: { duration: 0.5 * d, ease: ICON_EASE },
  }),
};

const storeBaseVariants: Variants = {
  normal: { scaleY: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scaleY: [1, 0.96, 1],
    transition: { duration: 0.5 * d, ease: ICON_EASE },
  }),
};

export const StoreIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function StoreIcon(props, ref) {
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
          variants={storeBaseVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 22)}
        >
          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" {...duo} />
          <path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4" />
        </m.g>
        <m.g
          variants={storeAwningVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 8)}
        >
          <path
            d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"
            {...duo}
          />
          <path d="M2 7h20" />
          <path
            d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"
            {...duo}
          />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  CoinsIcon — front & back coin flip along X staggered 150ms                */
/* -------------------------------------------------------------------------- */
const coinFrontVariants: Variants = {
  normal: { scaleX: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scaleX: [1, 0.2, 1.05, 1],
    transition: { duration: 0.48 * d, ease: ICON_EASE },
  }),
};

const coinBackVariants: Variants = {
  normal: { scaleX: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scaleX: [1, 0.2, 1.05, 1],
    transition: { duration: 0.48 * d, delay: 0.15 * d, ease: ICON_EASE },
  }),
};

export const CoinsIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function CoinsIcon(props, ref) {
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
        <m.g
          variants={coinFrontVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(8, 8)}
        >
          <circle cx="8" cy="8" r="6" />
          <path d="M7 6h1v4" />
        </m.g>
        <m.g
          variants={coinBackVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(16, 16)}
        >
          <path d="M18.09 10.37A6 6 0 1 1 10.34 18" />
          <path d="m16.71 13.88.7.71-2.82 2.82" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  UtensilsIcon — fork +4deg & knife -4deg pivoting toward each other        */
/* -------------------------------------------------------------------------- */
const forkVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, 4, -1.5, 0],
    transition: { duration: 0.46 * d, ease: ICON_EASE },
  }),
};

const knifeVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, -4, 1.5, 0],
    transition: { duration: 0.46 * d, ease: ICON_EASE },
  }),
};

export const UtensilsIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function UtensilsIcon(props, ref) {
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
          variants={forkVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(7, 22)}
        >
          <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" {...duo} />
          <path d="M7 2v20" />
        </m.g>
        <m.path
          d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"
          {...duo}
          variants={knifeVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(18, 22)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  ClipboardListIcon — checklist lines draw sequentially (80ms stagger)      */
/* -------------------------------------------------------------------------- */
const clipVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -0.8, 0],
    transition: { duration: 0.36 * d, ease: ICON_EASE },
  }),
};

const listLine1Variants: Variants = {
  normal: { pathLength: 1, opacity: 1, transition: { duration: 0.15 } },
  animate: (d: number = 1) => ({
    pathLength: [0, 1],
    opacity: [0.3, 1],
    transition: { duration: 0.3 * d, ease: ICON_EASE },
  }),
};

const listLine2Variants: Variants = {
  normal: { pathLength: 1, opacity: 1, transition: { duration: 0.15 } },
  animate: (d: number = 1) => ({
    pathLength: [0, 1],
    opacity: [0.3, 1],
    transition: { duration: 0.3 * d, delay: 0.08 * d, ease: ICON_EASE },
  }),
};

export const ClipboardListIcon = forwardRef<
  AnimatedIconHandle,
  AnimatedIconProps
>(function ClipboardListIcon(props, ref) {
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
      <m.rect
        width="8"
        height="4"
        x="8"
        y="2"
        rx="1"
        ry="1"
        variants={clipVariants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(12, 4)}
      />
      <path
        d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"
        {...duo}
      />
      <m.path
        d="M8 11h.01"
        variants={listLine1Variants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(8, 11)}
      />
      <m.path
        d="M12 11h4"
        variants={listLine1Variants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(14, 11)}
      />
      <m.path
        d="M8 16h.01"
        variants={listLine2Variants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(8, 16)}
      />
      <m.path
        d="M12 16h4"
        variants={listLine2Variants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(14, 16)}
      />
    </m.svg>
  );
});

/* -------------------------------------------------------------------------- */
/*  ShoppingBasketIcon — handle sways +-5deg while body dips gently (480ms)   */
/* -------------------------------------------------------------------------- */
const basketHandleVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, -5, 5, 0],
    transition: { duration: 0.48 * d, ease: ICON_EASE },
  }),
};

const basketBodyVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 0.8, 0],
    transition: { duration: 0.48 * d, ease: ICON_EASE },
  }),
};

export const ShoppingBasketIcon = forwardRef<
  AnimatedIconHandle,
  AnimatedIconProps
>(function ShoppingBasketIcon(props, ref) {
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
        variants={basketHandleVariants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(12, 11)}
      >
        <path d="m5 11 4-7" />
        <path d="m19 11-4-7" />
      </m.g>
      <m.g
        variants={basketBodyVariants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(12, 15)}
      >
        <path d="M2 11h20" />
        <path
          d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"
          {...duo}
        />
        <path d="M4.5 15.5h15" />
        <path d="m15 11-1 9" />
        <path d="m9 11 1 9" />
      </m.g>
    </m.svg>
  );
});

/* -------------------------------------------------------------------------- */
/*  ChefHatIcon — toque puff lifts & expands (originY: 17px, 520ms)           */
/* -------------------------------------------------------------------------- */
const chefHatVariants: Variants = {
  normal: { y: 0, scale: 1, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -1.8, 0],
    scale: [1, 1.06, 1],
    transition: { duration: 0.52 * d, ease: ICON_EASE },
  }),
};

export const ChefHatIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ChefHatIcon(props, ref) {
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
          variants={chefHatVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 17)}
        >
          <path
            d="M17 21a1 1 0 0 0 1-1v-5.35c0-.457.316-.844.727-1.041a4 4 0 0 0-2.134-7.589 5 5 0 0 0-9.186 0 4 4 0 0 0-2.134 7.588c.411.198.727.585.727 1.041V20a1 1 0 0 0 1 1Z"
            {...duo}
          />
          <path d="M6 17h12" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  DropletsIcon — pair of droplets fall & reappear sequentially (120ms stag) */
/* -------------------------------------------------------------------------- */
const droplet1Variants: Variants = {
  normal: { y: 0, opacity: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 2, -0.4, 0],
    opacity: [1, 0.45, 1, 1],
    transition: { duration: 0.48 * d, ease: ICON_EASE },
  }),
};

const droplet2Variants: Variants = {
  normal: { y: 0, opacity: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 2, -0.4, 0],
    opacity: [1, 0.45, 1, 1],
    transition: { duration: 0.48 * d, delay: 0.12 * d, ease: ICON_EASE },
  }),
};

export const DropletsIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function DropletsIcon(props, ref) {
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
          d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"
          variants={droplet1Variants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(7, 11)}
        />
        <m.path
          d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"
          variants={droplet2Variants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(15, 13)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  ChartBarBigIcon — three vertical bars grow staggered 25ms apart           */
/* -------------------------------------------------------------------------- */
function makeBarVariants(staggerIndex: number): Variants {
  return {
    normal: { scaleY: 1, transition: { duration: 0.2, ease: ICON_EASE } },
    animate: (d: number = 1) => ({
      scaleY: [0.42, 1.06, 1],
      transition: {
        duration: 0.36 * d,
        delay: staggerIndex * 0.025 * d,
        ease: ICON_EASE,
      },
    }),
  };
}

const bar1Variants = makeBarVariants(0);
const bar2Variants = makeBarVariants(1);
const bar3Variants = makeBarVariants(2);

export const ChartBarBigIcon = forwardRef<
  AnimatedIconHandle,
  AnimatedIconProps
>(function ChartBarBigIcon(props, ref) {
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
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <m.rect
        x="7"
        y="12"
        width="3"
        height="6"
        rx="1"
        {...duo}
        variants={bar1Variants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(8.5, 18)}
      />
      <m.rect
        x="12"
        y="6"
        width="3"
        height="12"
        rx="1"
        {...duo}
        variants={bar2Variants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(13.5, 18)}
      />
      <m.rect
        x="17"
        y="9"
        width="3"
        height="9"
        rx="1"
        {...duo}
        variants={bar3Variants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(18.5, 18)}
      />
    </m.svg>
  );
});

/* -------------------------------------------------------------------------- */
/*  CalendarIcon — page tab drops 2px with ring pin bounce (calendar flip)    */
/* -------------------------------------------------------------------------- */
const pinLeftVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -1.5, 0.5, 0],
    transition: { duration: 0.38 * d, ease: ICON_EASE },
  }),
};

const pinRightVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -1.5, 0.5, 0],
    transition: { duration: 0.38 * d, delay: 0.05 * d, ease: ICON_EASE },
  }),
};

const calendarPageVariants: Variants = {
  normal: { y: 0, scaleY: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 2, 0],
    scaleY: [1, 0.88, 1],
    transition: { duration: 0.4 * d, ease: ICON_EASE },
  }),
};

export const CalendarIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function CalendarIcon(props, ref) {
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
          d="M8 2v4"
          variants={pinLeftVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(8, 4)}
        />
        <m.path
          d="M16 2v4"
          variants={pinRightVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(16, 4)}
        />
        <rect width="18" height="18" x="3" y="4" rx="2" {...duo} />
        <m.path
          d="M3 10h18"
          variants={calendarPageVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 10)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  FlameIcon — gentle flame flicker anchored at base                         */
/* -------------------------------------------------------------------------- */
const flameVariants: Variants = {
  normal: {
    scaleX: 1,
    scaleY: 1,
    rotate: 0,
    transition: { duration: 0.25, ease: ICON_EASE },
  },
  animate: (d: number = 1) => ({
    scaleY: [1, 1.08, 0.96, 1.05, 1],
    scaleX: [1, 0.96, 1.04, 0.98, 1],
    rotate: [0, -3, 3, -1.5, 0],
    transition: { duration: 0.56 * d, ease: ICON_EASE },
  }),
};

export const FlameIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function FlameIcon(props, ref) {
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
          d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
          {...duo}
          variants={flameVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 21)}
        />
      </m.svg>
    );
  },
);
