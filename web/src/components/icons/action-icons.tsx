import { forwardRef } from "react";
import { m, type Variants } from "motion/react";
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
/*  PlusIcon — cross rotates 90deg (300ms)                                    */
/* -------------------------------------------------------------------------- */
const plusVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.24, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, 90],
    transition: { duration: 0.3 * d, ease: ICON_EASE },
  }),
};

export const PlusIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function PlusIcon(props, ref) {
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
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.g
          variants={plusVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        >
          <path d="M5 12h14" />
          <path d="M12 5v14" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  CheckIcon — stroke draws short-to-long edge (M4 12 -> 9 17 -> 20 6)       */
/* -------------------------------------------------------------------------- */
const checkVariants: Variants = {
  normal: { pathLength: 1, opacity: 1, transition: { duration: 0.12 } },
  animate: (d: number = 1) => ({
    pathLength: [0, 1],
    opacity: [0.35, 1],
    transition: { duration: 0.19 * d, ease: ICON_EASE },
  }),
};

export const CheckIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function CheckIcon(props, ref) {
    const {
      duration = 1,
      isAnimated = true,
      active,
      playOnMount,
      triggerKey,
      disabled,
      onMouseEnter,
      onMouseLeave,
    } = props;
    const speed = normalizeIconDuration(duration);
    const { controls, handleMouseEnter, handleMouseLeave } = useIconTrigger(
      isAnimated,
      ref,
      { active, playOnMount, triggerKey, disabled, onMouseEnter, onMouseLeave },
    );

    return (
      <m.svg
        {...buildSvgBaseProps(props)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <m.path
          d="M4 12 9 17 20 6"
          variants={checkVariants}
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
/*  Trash2Icon — lid hinges -24deg (origin 3,6), bars dip, bin settles        */
/* -------------------------------------------------------------------------- */
const trashLidVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, -24, 0],
    transition: { duration: 0.52 * d, ease: ICON_EASE },
  }),
};

const trashBinVariants: Variants = {
  normal: { scaleY: 1, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scaleY: [1, 0.94, 1],
    transition: { duration: 0.52 * d, ease: ICON_EASE },
  }),
};

const trashBarsVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 1.2, 0],
    transition: { duration: 0.52 * d, ease: ICON_EASE },
  }),
};

export const Trash2Icon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function Trash2Icon(props, ref) {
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
          variants={trashLidVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(3, 6)}
        >
          <path d="M3 6h18" />
          <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
        </m.g>
        <m.path
          d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"
          variants={trashBinVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 22)}
        />
        <m.g
          variants={trashBarsVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 14)}
        >
          <line x1="10" x2="10" y1="11" y2="17" />
          <line x1="14" x2="14" y1="11" y2="17" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  UploadIcon — arrow lifts -3px out of tray                                 */
/* -------------------------------------------------------------------------- */
const uploadArrowVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -3, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const UploadIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function UploadIcon(props, ref) {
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
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <m.g
          variants={uploadArrowVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 9)}
        >
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" x2="12" y1="3" y2="15" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  DownloadIcon — arrow dips into tray                                       */
/* -------------------------------------------------------------------------- */
const downloadArrowVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 2.5, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const DownloadIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function DownloadIcon(props, ref) {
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
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <m.g
          variants={downloadArrowVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 9)}
        >
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" x2="12" y1="15" y2="3" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  SearchIcon — handle tilts -8deg & zooms gently                            */
/* -------------------------------------------------------------------------- */
const searchVariants: Variants = {
  normal: {
    rotate: 0,
    scale: 1,
    transition: { duration: 0.2, ease: ICON_EASE },
  },
  animate: (d: number = 1) => ({
    rotate: [0, -8, 3, 0],
    scale: [1, 1.06, 1],
    transition: { duration: 0.38 * d, ease: ICON_EASE },
  }),
};

export const SearchIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function SearchIcon(props, ref) {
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
          variants={searchVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(11, 11)}
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  XIcon — bars cross-draw cleanly (pathLength)                              */
/* -------------------------------------------------------------------------- */
const xBar1Variants: Variants = {
  normal: { pathLength: 1, opacity: 1, transition: { duration: 0.15 } },
  animate: (d: number = 1) => ({
    pathLength: [0, 1],
    opacity: [0.25, 1],
    transition: { duration: 0.28 * d, ease: ICON_EASE },
  }),
};

const xBar2Variants: Variants = {
  normal: { pathLength: 1, opacity: 1, transition: { duration: 0.15 } },
  animate: (d: number = 1) => ({
    pathLength: [0, 1],
    opacity: [0.25, 1],
    transition: { duration: 0.28 * d, delay: 0.08 * d, ease: ICON_EASE },
  }),
};

export const XIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function XIcon(props, ref) {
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
          d="M18 6 6 18"
          variants={xBar1Variants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        />
        <m.path
          d="m6 6 12 12"
          variants={xBar2Variants}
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
/*  CopyIcon — sheets offset gently                                           */
/* -------------------------------------------------------------------------- */
const copyFrontVariants: Variants = {
  normal: { x: 0, y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, 1.5, 0],
    y: [0, 1.5, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

const copyBackVariants: Variants = {
  normal: { x: 0, y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, -1.2, 0],
    y: [0, -1.2, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const CopyIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function CopyIcon(props, ref) {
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
        <m.rect
          width="14"
          height="14"
          x="8"
          y="8"
          rx="2"
          ry="2"
          variants={copyFrontVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(15, 15)}
        />
        <m.path
          d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"
          variants={copyBackVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(9, 9)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  RefreshCwIcon — smooth 180deg spin                                        */
/* -------------------------------------------------------------------------- */
const refreshVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, 180],
    transition: { duration: 0.5 * d, ease: ICON_EASE },
  }),
};

export const RefreshCwIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function RefreshCwIcon(props, ref) {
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
          variants={refreshVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        >
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M8 16H3v5" />
        </m.g>
      </m.svg>
    );
  },
);
