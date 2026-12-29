import { useKitMotion } from '../shared';
import './meal.css';

export type DrinkKind = 'coffee' | 'milkTea' | 'tea' | 'special' | 'alcohol';
export interface DrinkArtProps {
  kind: DrinkKind;
  size?: number;
  animate?: boolean;
}

function Coffee() {
  return <>
    <g className="gc-meal-steam">
      <path d="M27 22c-7-6 6-9 0-15m9 12c-5-5 4-7 2-11m7 14c-4-3 2-6 1-9" />
    </g>
    <path fill="#f3d3a9" d="M10 57q25-3 59 0c-3 7-11 8-29 8S15 64 10 57Z" />
    <path strokeWidth="5" d="M58 33c19-6 14 15-3 14" />
    <path stroke="#ffdea8" strokeWidth="2" d="M58 33c19-6 14 15-3 14" />
    <path fill="#f69362" d="M14 29q1 28 17 29h12q15-3 16-29Z" />
    <path stroke="#ffe5c8" strokeWidth="3" d="M21 40q2 8 7 10" />
    <ellipse cx="36.5" cy="29" rx="22.5" ry="5.6" fill="#fff3d7" />
    <g className="gc-meal-liquid">
      <ellipse cx="36.5" cy="30" rx="17" ry="3.2" fill="#834624" stroke="none" />
      <path d="M30 29q3-3 7 0 6-3 7 0-3 2-7 3Z" stroke="none" fill="#f9ddac" />
    </g>
  </>;
}

function MilkTea() {
  return <>
    <path fill="#ffedcc" d="M18 23h43l-5 38q-1 5-6 5H29q-6 0-6-5Z" />
    <path className="gc-meal-liquid" fill="#db9f65" stroke="none"
      d="M21 32q8-5 18 0t19-1l-4 29q0 4-6 4H30q-5 0-5-5Z" />
    <path className="gc-meal-straw" fill="#e57647" d="m38 27 8-22 6 2-8 20Z" />
    <path fill="#faf1d7" d="M15 23q-1-5 3-5h42q5 0 4 6Z" />
    <g fill="#55301f" stroke="#55301f">
      <circle cx="30" cy="57" r="3" /><circle cx="40" cy="60" r="2.8" />
      <circle cx="49" cy="55" r="3.5" /><circle cx="39" cy="50" r="2.5" />
    </g>
    <g fill="#fff4d7" stroke="none" className="gc-meal-ice">
      <rect x="26" y="32" width="10" height="10" rx="2" transform="rotate(-14 31 37)" />
      <rect x="43" y="35" width="9" height="9" rx="2" transform="rotate(21 48 40)" />
    </g>
  </>;
}

function Tea() {
  return <>
    <path className="gc-meal-steam" d="M29 24c-8-7 4-8 0-16m10 13c-4-4 5-8 1-14" />
    <path fill="#9ab78a" d="M29 57h22v7H29z" />
    <path fill="#c8dbc1" d="M10 33q3 27 30 27t30-27Z" />
    <path d="M16 46q24 9 48 0M23 53q15 6 34 0" stroke="#567c53" />
    <ellipse fill="#fff9de" cx="40" cy="33" rx="30" ry="6.5" />
    <ellipse className="gc-meal-liquid" fill="#9aa442" stroke="none" cx="40" cy="34" rx="25" ry="4.1" />
    <g className="gc-meal-leaves" fill="#73925e">
      <path d="M49 30q-3-15 16-18-1 14-16 18Zm0 0q-8-3-5-13 8 4 5 13Z" />
      <path d="m48 32 10-13" />
    </g>
  </>;
}

function Special() {
  return <>
    <path className="gc-meal-straw" d="M41 37 53 9l14-3" strokeWidth="3.5" />
    <path fill="#ffefd3" d="m19 17 5 47q14 5 32 0l5-47Z" />
    <path className="gc-meal-liquid" stroke="none" fill="#fb896d"
      d="M22 30q9-5 18 0t18-1l-4 33q-15 4-28 0Z" />
    <path className="gc-meal-ice" fill="#fff9e6" stroke="#d96141" d="m28 32 12-3 2 12-11 2Zm15 7 10 3-2 10-10-3Z" />
    <g fill="#fff8c2" stroke="none">
      <circle className="gc-meal-fizz" cx="31" cy="57" r="2.6" />
      <circle className="gc-meal-fizz" cx="39" cy="51" r="2" />
      <circle className="gc-meal-fizz" cx="48" cy="60" r="2.3" />
    </g>
    <path fill="#f8d64e" d="M31 16 19 29Q5 24 10 13 17 1 31 16Z" />
    <path d="m18 17 3-8m-3 8-8-4m8 4-5 7" stroke="#fff5bf" />
  </>;
}

function Alcohol() {
  return <>
    <path d="M40 43v21m-14 1q14-3 28 0" strokeWidth="3" />
    <path fill="#f7ecdd" d="M23 8h34c2 10 6 14 4 23-4 20-39 20-42 0-1-9 2-13 4-23Z" />
    <path className="gc-meal-liquid" fill="#ab3d57" stroke="none" d="M21 25q8-3 19 0t19-1C64 49 16 50 21 25Z" />
    <path d="m27 15-2 6m0 6q0 6 6 9" stroke="#fffbde" strokeWidth="3" />
    <g fill="#f6c9b0" stroke="none">
      <circle className="gc-meal-fizz" cx="47" cy="34" r="1.8" />
      <circle className="gc-meal-fizz" cx="52" cy="31" r="1.4" />
    </g>
  </>;
}

const illustrations = { coffee: Coffee, milkTea: MilkTea, tea: Tea, special: Special, alcohol: Alcohol };

export function DrinkArt({ kind, size = 56, animate = false }: DrinkArtProps) {
  const still = useKitMotion();
  const Art = illustrations[kind];
  return (
    <svg className="gc-meal-art" data-gc-meal-still={still} data-animate={animate} key={kind}
      width={size} height={size} viewBox="0 0 80 72" stroke="currentColor" strokeWidth="2.2"
      strokeLinejoin="round" strokeLinecap="round" fill="none" aria-hidden="true">
      <Art />
    </svg>
  );
}
