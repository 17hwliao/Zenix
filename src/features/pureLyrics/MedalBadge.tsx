import {useId, type ButtonHTMLAttributes} from 'react';
import type {RhythmRecord} from './types';
import {DIFFICULTY_META, MEDAL_META} from './storage';
import './RhythmMedals.css';

export function FxButton({
  variant = 'secondary',
  loading,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'icon';
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      className={'fx-button ' + className}
      data-variant={variant}
      disabled={loading || props.disabled}
      aria-busy={loading || undefined}
    />
  );
}
export function MedalBadge({record: r}: {record: RhythmRecord}) {
  const id = useId(),
    {color, rank, name} = MEDAL_META[r.tier],
    keys = DIFFICULTY_META[r.difficulty].lanes;
  const accent = r.tier === 'prism' ? '#9868ff' : r.tier === 'mythic' ? '#ffce66' : color;
  return (
    <svg
      className="fx-medal"
      viewBox="0 0 100 112"
      role="img"
      aria-label={
        name + ' · ' + r.title + ' · ' + keys + 'K · ' + r.score + ' · ' + (r.accuracy * 100).toFixed(1) + '%'
      }
    >
      <defs>
        <linearGradient id={id} x2=".72" y2="1">
          <stop stopColor="#fff" />
          <stop offset=".26" stopColor={color} />
          <stop offset=".46" stopColor="#fff" />
          <stop offset=".64" stopColor={accent} />
          <stop offset=".83" stopColor="#594468" />
          <stop offset="1" stopColor={color} />
        </linearGradient>
        <radialGradient id={id + 'core'} cy=".16" r=".85">
          <stop stopColor={accent} />
          <stop offset=".58" stopColor="#251935" />
          <stop offset="1" stopColor="#100e1c" />
        </radialGradient>
      </defs>
      <path fill={color} d="M23 69L10 109 32 100 43 111 51 80 61 111 72 100 90 109 76 69Z" />
      <path fill="#1a122a" opacity=".6" d="M27 75L19 102 29 98 38 79 63 79 71 98 81 102 73 75Z" />
      <g stroke={'url(#' + id + ')'} strokeLinejoin="round">
        <path
          fill={'url(#' + id + 'core)'}
          strokeWidth="6"
          d="M50 4L77 13 95 36 92 64 72 85 50 94 28 85 8 64 5 36 23 13Z"
        />
        <circle cx="50" cy="49" r="36" fill="none" strokeWidth="1.6" />
        {Array.from({length: 10}, (_, i) => (
          <path
            key={i}
            transform={'rotate(' + 36 * i + ' 50 49)'}
            d="M43 11L50 4 57 11 50 16Z"
            fill={i % 2 ? accent : color}
          />
        ))}
      </g>
      <path d="M36 25L44 28 50 20 56 28 64 25 60 34H40Z" fill={color} />
      <g textAnchor="middle" fontWeight="900" fontFamily="system-ui">
        <text x="50" y="61" fill="white" fontSize={rank.length > 2 ? 18 : 30}>
          {rank}
        </text>
        <text x="50" y="77" fill={color} fontSize="13">
          {keys}K
        </text>
      </g>
    </svg>
  );
}
