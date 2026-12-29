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
/*  HouseIcon — roof lifts -2px while door pops upward (420ms)                */
/* -------------------------------------------------------------------------- */
const houseShellVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -2, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

const houseDoorVariants: Variants = {
  normal: { y: 0, scaleY: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, -2, 0],
    scaleY: [0.84, 1.04, 1],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const HouseIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function HouseIcon(props, ref) {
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
          d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
          {...duo}
          variants={houseShellVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        />
        <m.path
          d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"
          variants={houseDoorVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 21)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  UserRoundIcon — head nods 1px while shoulders settle (420ms)              */
/* -------------------------------------------------------------------------- */
const userHeadVariants: Variants = {
  normal: { y: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    y: [0, 1, -0.5, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

const userShouldersVariants: Variants = {
  normal: { scaleX: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scaleX: [1, 1.03, 1],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const UserRoundIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function UserRoundIcon(props, ref) {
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
        <m.circle
          cx="12"
          cy="8"
          r="5"
          {...duo}
          variants={userHeadVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 8)}
        />
        <m.path
          d="M20 21a8 8 0 0 0-16 0"
          {...duo}
          variants={userShouldersVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 21)}
        />
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  SettingsIcon — gear rotates smoothly 90deg (500ms)                        */
/* -------------------------------------------------------------------------- */
const gearVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.3, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, 90],
    transition: { duration: 0.5 * d, ease: ICON_EASE },
  }),
};

export const SettingsIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function SettingsIcon(props, ref) {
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
          variants={gearVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        >
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  SunIcon — rays expand & rotate 45deg (480ms)                              */
/* -------------------------------------------------------------------------- */
const sunCoreVariants: Variants = {
  normal: { scale: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scale: [1, 0.92, 1.04, 1],
    transition: { duration: 0.48 * d, ease: ICON_EASE },
  }),
};

const sunRaysVariants: Variants = {
  normal: { rotate: 0, scale: 1, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, 45],
    scale: [0.88, 1.08, 1],
    transition: { duration: 0.48 * d, ease: ICON_EASE },
  }),
};

export const SunIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function SunIcon(props, ref) {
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
        <m.circle
          cx="12"
          cy="12"
          r="4"
          variants={sunCoreVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        />
        <m.g
          variants={sunRaysVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(12, 12)}
        >
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  MoonIcon — crescent rocks gently (520ms)                                  */
/* -------------------------------------------------------------------------- */
const moonVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.25, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, -18, 8, 0],
    transition: { duration: 0.52 * d, ease: ICON_EASE },
  }),
};

export const MoonIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function MoonIcon(props, ref) {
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
          d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"
          variants={moonVariants}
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
/*  ChevronLeftIcon — nudges -2.5px left                                      */
/* -------------------------------------------------------------------------- */
const chevronLeftVariants: Variants = {
  normal: { x: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, -2.5, 0],
    transition: { duration: 0.36 * d, ease: ICON_EASE },
  }),
};

export const ChevronLeftIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ChevronLeftIcon(props, ref) {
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
          d="m15 18-6-6 6-6"
          variants={chevronLeftVariants}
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
/*  ChevronRightIcon — nudges +2.5px right                                    */
/* -------------------------------------------------------------------------- */
const chevronRightVariants: Variants = {
  normal: { x: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, 2.5, 0],
    transition: { duration: 0.36 * d, ease: ICON_EASE },
  }),
};

export const ChevronRightIcon = forwardRef<
  AnimatedIconHandle,
  AnimatedIconProps
>(function ChevronRightIcon(props, ref) {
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
        d="m9 18 6-6-6-6"
        variants={chevronRightVariants}
        initial="normal"
        animate={controls}
        custom={speed}
        style={viewBoxOrigin(12, 12)}
      />
    </m.svg>
  );
});

/* -------------------------------------------------------------------------- */
/*  LogOutIcon — arrow slides out +2.5px                                      */
/* -------------------------------------------------------------------------- */
const logOutArrowVariants: Variants = {
  normal: { x: 0, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    x: [0, 2.5, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const LogOutIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function LogOutIcon(props, ref) {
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
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <m.g
          variants={logOutArrowVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(15, 12)}
        >
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" x2="9" y1="12" y2="12" />
        </m.g>
      </m.svg>
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  ShieldIcon — subtle scale-pulse                                           */
/* -------------------------------------------------------------------------- */
const shieldVariants: Variants = {
  normal: { scale: 1, transition: { duration: 0.2, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    scale: [1, 1.09, 0.97, 1],
    transition: { duration: 0.46 * d, ease: ICON_EASE },
  }),
};

export const ShieldIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function ShieldIcon(props, ref) {
    const { duration = 1, isAnimated = true, duotone = false, active, triggerKey, disabled, onMouseEnter, onMouseLeave } = props;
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
          d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
          {...duo}
          variants={shieldVariants}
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
/*  KeyIcon — turns gently 8deg like turning a key                            */
/* -------------------------------------------------------------------------- */
const keyVariants: Variants = {
  normal: { rotate: 0, transition: { duration: 0.22, ease: ICON_EASE } },
  animate: (d: number = 1) => ({
    rotate: [0, -8, 6, 0],
    transition: { duration: 0.42 * d, ease: ICON_EASE },
  }),
};

export const KeyIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  function KeyIcon(props, ref) {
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
          variants={keyVariants}
          initial="normal"
          animate={controls}
          custom={speed}
          style={viewBoxOrigin(7.5, 15.5)}
        >
          <path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4" />
          <path d="m21 2-9.6 9.6" />
          <circle cx="7.5" cy="15.5" r="5.5" {...duo} />
        </m.g>
      </m.svg>
    );
  },
);
