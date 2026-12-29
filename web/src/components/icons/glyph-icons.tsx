import { forwardRef } from "react";
import { m, type Variants } from "motion/react";
import { useLiveReducedMotion } from "@/lib/motion";
import {
  buildSvgBaseProps,
  ICON_EASE,
  normalizeIconDuration,
  useIconTrigger,
  viewBoxOrigin,
  type AnimatedIconHandle,
  type AnimatedIconProps,
} from "./types";

/* -------------------------------------------------------------------------- */
/*  ArrowRightIcon — horizontal push +3px forward (340ms)                     */
/* -------------------------------------------------------------------------- */
const arrowRightVariants: Variants = {
  normal: { x: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, 3, 0],
    transition: { duration: 0.34 * d, ease: ICON_EASE },
  }),
};

export const ArrowRightIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ArrowRightIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ strokeWidth: 2.1, ...props })}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="M4 12h16m-6-6 6 6-6 6"
          variants={arrowRightVariants}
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
/*  ArrowUpRightIcon — diagonal nudge (+2, -2) for featured cards             */
/* -------------------------------------------------------------------------- */
const arrowUpRightVariants: Variants = {
  normal: { x: 0, y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, 2, 0],
    y: [0, -2, 0],
    transition: { duration: 0.34 * d, ease: ICON_EASE },
  }),
};

export const ArrowUpRightIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ArrowUpRightIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ strokeWidth: 2, ...props })}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="M5 19 19 5M6 5h13v13"
          variants={arrowUpRightVariants}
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
/*  PinIcon — pin drops 2px into place (360ms)                                */
/* -------------------------------------------------------------------------- */
const pinDropVariants: Variants = {
  normal: { y: 0, rotate: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [-2, 0.5, 0],
    rotate: [0, -6, 0],
    transition: { duration: 0.36 * d, ease: ICON_EASE },
  }),
};

export const PinIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function PinIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ strokeWidth: 2, ...props })}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="m15 3 6 6-2.5.4-4 4-.4 4.6-8-8 4.5-.5 4-4ZM10 14l-7 7"
          variants={pinDropVariants}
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
/*  GridIcon — four tiles stagger-settle on view toggle (340ms)               */
/* -------------------------------------------------------------------------- */
function makeTileVariant(delay: number): Variants {
  return {
    normal: { scale: 1, transition: { duration: 0.18, ease: ICON_EASE } },
    animate: (d: number = 1) => ({
      scale: [0.82, 1.06, 1],
      transition: { duration: 0.3 * d, delay: delay * d, ease: ICON_EASE },
    }),
  };
}

const gridTileA = makeTileVariant(0);
const gridTileB = makeTileVariant(0.03);
const gridTileC = makeTileVariant(0.06);
const gridTileD = makeTileVariant(0.09);

export const GridIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function GridIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ strokeWidth: 1.8, ...props })}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.rect x="3" y="3" width="7" height="7" rx="1.8" variants={gridTileA} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(6.5, 6.5)} />
        <m.rect x="14" y="3" width="7" height="7" rx="1.8" variants={gridTileB} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(17.5, 6.5)} />
        <m.rect x="3" y="14" width="7" height="7" rx="1.8" variants={gridTileC} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(6.5, 17.5)} />
        <m.rect x="14" y="14" width="7" height="7" rx="1.8" variants={gridTileD} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(17.5, 17.5)} />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  ListIcon — three list rows shift cleanly in sequence (340ms)              */
/* -------------------------------------------------------------------------- */
function makeRowVariant(delay: number): Variants {
  return {
    normal: { x: 0, transition: { duration: 0.18, ease: ICON_EASE } },
    animate: (d: number = 1) => ({
      x: [0, 1.8, 0],
      transition: { duration: 0.3 * d, delay: delay * d, ease: ICON_EASE },
    }),
  };
}

const listRow1 = makeRowVariant(0);
const listRow2 = makeRowVariant(0.04);
const listRow3 = makeRowVariant(0.08);

export const ListIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ListIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ strokeWidth: 1.8, ...props })}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.g variants={listRow1} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(12, 5)}>
          <path d="M3 5h1M9 5h12" />
        </m.g>
        <m.g variants={listRow2} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(12, 12)}>
          <path d="M3 12h1M9 12h12" />
        </m.g>
        <m.g variants={listRow3} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(12, 19)}>
          <path d="M3 19h1M9 19h12" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  TuneIcon — three slider knobs shift in alternating directions (±2px)      */
/* -------------------------------------------------------------------------- */
const tuneKnobTop: Variants = {
  normal: { x: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, 2.2, 0],
    transition: { duration: 0.38 * d, ease: ICON_EASE },
  }),
};

const tuneKnobMid: Variants = {
  normal: { x: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, -2.2, 0],
    transition: { duration: 0.38 * d, delay: 0.04 * d, ease: ICON_EASE },
  }),
};

const tuneKnobBot: Variants = {
  normal: { x: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, 2.2, 0],
    transition: { duration: 0.38 * d, delay: 0.08 * d, ease: ICON_EASE },
  }),
};

export const TuneIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function TuneIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ strokeWidth: 1.9, ...props })}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <path d="M4 6h16M4 12h16M4 18h16" />
        <m.circle
          cx="9"
          cy="6"
          r="2.1"
          fill="var(--bg-canvas)"
          variants={tuneKnobTop}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(9, 6)}
        />
        <m.circle
          cx="15"
          cy="12"
          r="2.1"
          fill="var(--bg-canvas)"
          variants={tuneKnobMid}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(15, 12)}
        />
        <m.circle
          cx="10"
          cy="18"
          r="2.1"
          fill="var(--bg-canvas)"
          variants={tuneKnobBot}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(10, 18)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  MoreDotsIcon — three dots lift sequentially -1.5px (for management menu)  */
/* -------------------------------------------------------------------------- */
function makeDotLift(delay: number): Variants {
  return {
    normal: { y: 0, transition: { duration: 0.18, ease: ICON_EASE } },
    animate: (d: number = 1) => ({
      y: [0, -1.5, 0],
      transition: { duration: 0.34 * d, delay: delay * d, ease: ICON_EASE },
    }),
  };
}

const dot1 = makeDotLift(0);
const dot2 = makeDotLift(0.05);
const dot3 = makeDotLift(0.1);

export const MoreDotsIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function MoreDotsIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ fill: "currentColor", strokeWidth: 0, ...props })}
        stroke="none"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.circle cx="5" cy="12" r="1.65" variants={dot1} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(5, 12)} />
        <m.circle cx="12" cy="12" r="1.65" variants={dot2} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(12, 12)} />
        <m.circle cx="19" cy="12" r="1.65" variants={dot3} initial="normal" animate={controls} custom={speed} style={viewBoxOrigin(19, 12)} />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  ChevronDownIcon — gentle downward nudge                                   */
/* -------------------------------------------------------------------------- */
const chevronDownVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.18, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 1.8, 0],
    transition: { duration: 0.34 * d, ease: ICON_EASE },
  }),
};

export const ChevronDownIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ChevronDownIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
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

    return (
      <m.svg
        {...buildSvgBaseProps({ strokeWidth: 2, ...props })}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="m6 9 6 6 6-6"
          variants={chevronDownVariants}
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
/*  SecretEyeIcon — animated diagonal slash draw on mask/unmask               */
/* -------------------------------------------------------------------------- */
export interface SecretEyeIconProps {
  /** true when secret is revealed (shows slash-eye icon to hide); false when masked (shows open eye to reveal) */
  revealed: boolean;
  size?: number;
  className?: string;
}

export function SecretEyeIcon({ revealed, size = 16, className }: SecretEyeIconProps) {
  const reduce = useLiveReducedMotion();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <m.circle
        cx="12"
        cy="12"
        r="2.75"
        initial={false}
        animate={{ scale: revealed ? 0.85 : 1, opacity: revealed ? 0.5 : 1 }}
        transition={reduce ? { duration: 0 } : { duration: 0.16, ease: ICON_EASE }}
        style={viewBoxOrigin(12, 12)}
      />
      <m.path
        d="M3 3l18 18"
        initial={false}
        animate={{ pathLength: revealed ? 1 : 0, opacity: revealed ? 1 : 0 }}
        transition={reduce ? { duration: 0 } : { duration: 0.2, ease: ICON_EASE }}
      />
    </svg>
  );
}
