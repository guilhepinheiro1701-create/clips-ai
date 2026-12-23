/**
 * Lumi, the firefly that lives in the app. Drawn from scratch and with no
 * outlines: what makes it look solid is one soft light from the upper left
 * and a shade that gathers toward the lower right edge. Only gradients and
 * faint strokes, no filters, so it stays cheap to move. It looks around, thinks
 * with its eyes up, reads a book while it learns, hops when it is happy. The
 * phone draws the same one with the same numbers (android ui/Lumi.kt).
 */
import { useId } from 'react';
import { cn } from '@/lib/utils';

export type LumiMood = 'idle' | 'thinking' | 'talking' | 'happy' | 'sleeping' | 'learning';

const INK = '#3a2015';
const BODY = 'M60 27C85 27 97 46 97 69C97 94 82 109 60 109C38 109 23 94 23 69C23 46 35 27 60 27Z';
/** Faint strokes over each other inside the shape: together a shade with no visible line. */
const EDGE = [26, 23, 20, 17, 14, 11, 8, 5];
const PAGE = 'M60 89Q71 83.5 86 86.5V105.5Q71 102.5 60 107.5Z';

export function Lumi({ size = 40, mood = 'idle', still = false, className }: { size?: number; mood?: LumiMood; still?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  const url = (k: string) => `url(#${id}${k})`;
  const asleep = mood === 'sleeping';
  const learning = mood === 'learning';
  const move = (name: string) => (still ? undefined : name);
  const stops = (...list: Array<[offset: number, color: string, opacity?: number]>) => list.map(([o, c, a]) => <stop key={o} offset={o} stopColor={c} stopOpacity={a} />);
  const body = { idle: undefined, talking: undefined, learning: undefined, thinking: 'motion-safe:animate-tilt', happy: 'motion-safe:animate-hop', sleeping: 'motion-safe:animate-breathe' }[mood];
  const eyes = { idle: 'motion-safe:animate-glance', talking: 'motion-safe:animate-glance', thinking: 'motion-safe:animate-ponder', learning: 'motion-safe:animate-read', happy: '', sleeping: '' }[mood];
  /** Where the eyes rest when nothing moves. */
  const rest = mood === 'thinking' ? 'translate(2.4 -3)' : learning ? 'translate(0 3.6)' : undefined;
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" className={cn('shrink-0 overflow-visible', !asleep && move('motion-safe:animate-hover'), className)} aria-hidden>
      <defs>
        <clipPath id={`${id}in`}><path d={BODY} /></clipPath>
        <linearGradient id={`${id}body`} x1=".3" y1="0" x2=".7" y2="1">{stops([0, '#ffcb5c'], [0.5, '#ffb136'], [1, '#f59423'])}</linearGradient>
        <radialGradient id={`${id}light`} cx=".32" cy=".2" r=".52">{stops([0, '#fff7dc', 0.9], [0.4, '#ffe9a8', 0.48], [1, '#ffd569', 0])}</radialGradient>
        <radialGradient id={`${id}shade`} cx=".38" cy=".34" r=".8">{stops([0.5, '#c65a10', 0], [1, '#b24a0c', 0.5])}</radialGradient>
        <radialGradient id={`${id}belly`} cx=".48" cy=".52" r=".5">{asleep ? stops([0, '#ffdf9c', 0.7], [0.55, '#ffd386', 0.4], [1, '#ffc766', 0]) : stops([0, '#fffde6'], [0.45, '#fff3a0', 0.9], [0.75, '#ffe26a', 0.45], [1, '#ffd24a', 0])}</radialGradient>
        <radialGradient id={`${id}halo`}>{stops([0, '#ffe45c', 0.5], [1, '#ffe45c', 0])}</radialGradient>
        <radialGradient id={`${id}floor`}>{stops([0, '#000', 0.5], [0.5, '#000', 0.2], [1, '#000', 0])}</radialGradient>
        <radialGradient id={`${id}ball`} cx=".38" cy=".34" r=".7">{asleep ? stops([0, '#eac28a'], [1, '#b67b36']) : stops([0, '#fffef2'], [0.5, '#fff0a0'], [1, '#fccb52'])}</radialGradient>
        <radialGradient id={`${id}foot`} cx=".4" cy=".2" r=".85">{stops([0, '#f7a63f'], [1, '#cb6a1c'])}</radialGradient>
        <radialGradient id={`${id}cheek`}>{stops([0, '#ff6a4d', 0.6], [1, '#ff6a4d', 0])}</radialGradient>
        <linearGradient id={`${id}stem`} x1="0" y1="1" x2="0" y2="0">{stops([0, '#f3a13c'], [1, '#ffd27a'])}</linearGradient>
        <radialGradient id={`${id}wing`} cx=".42" cy=".36" r=".62">{stops([0, '#ffffff', 0.95], [0.55, '#dcefff', 0.72], [1, '#a9d2fa', 0.62])}</radialGradient>
        <linearGradient id={`${id}page`} x1="0" x2="1">{stops([0, '#e4d6bd'], [0.22, '#fffaf0'], [1, '#f6ecd8'])}</linearGradient>
        <linearGradient id={`${id}cover`} x1="0" y1="0" x2="0" y2="1">{stops([0, '#a99bff'], [1, '#6a4bd8'])}</linearGradient>
      </defs>
      <ellipse cx="60" cy="114.5" rx="31" ry="4.5" fill={url('floor')} />
      <g className={cn('[transform-origin:60px_110px]', body && move(body))}>
        {!asleep && <circle cx="60" cy="84" r="46" fill={url('halo')} className={move(mood === 'thinking' ? 'motion-safe:animate-glow-fast' : 'motion-safe:animate-glow')} />}
        {/* Wings, behind the body. */}
        {[1, -1].map((side) => (
          <g key={side} transform={side < 0 ? 'matrix(-1 0 0 1 120 0)' : undefined}>
            <g className={cn('[transform-origin:88px_66px]', !asleep && move('motion-safe:animate-wing'))}>
              <ellipse cx="102" cy="73" rx="12" ry="8" transform="rotate(14 102 73)" fill={url('wing')} opacity=".8" />
              <ellipse cx="103" cy="52" rx="17" ry="11.5" transform="rotate(-34 103 52)" fill={url('wing')} />
            </g>
          </g>
        ))}
        <path d="M49 32C46 20 40 14 32 12M71 32C74 20 80 14 88 12" fill="none" stroke={url('stem')} strokeWidth="2.8" strokeLinecap="round" />
        {[31, 89].map((x) => (
          <g key={x}>
            <circle cx={x} cy="11.5" r="5.8" fill="#e5a44c" />
            <g className={mood === 'thinking' ? move('motion-safe:animate-glow-fast') : undefined}>
              {!asleep && <circle cx={x} cy="11.5" r="11.5" fill={url('halo')} />}
              <circle cx={x} cy="11.5" r="5.8" fill={url('ball')} />
            </g>
          </g>
        ))}
        {[48, 72].map((x) => <ellipse key={x} cx={x} cy="108.5" rx="8.6" ry="5.2" fill={url('foot')} />)}
        {/* Body: colour, the light in its belly, then light and shade over both. */}
        <path d={BODY} fill={url('body')} />
        <g clipPath={url('in')}>
          <ellipse cx="60" cy="95" rx="33" ry="21" fill={url('belly')} />
          <path d={BODY} fill={url('shade')} />
          {EDGE.map((w) => <path key={w} d={BODY} fill="none" stroke="#c05510" strokeOpacity=".03" strokeWidth={w} transform="translate(-2 -2.5)" />)}
          <path d={BODY} fill={url('light')} />
        </g>
        {/* Face. */}
        {[35, 85].map((x) => <ellipse key={x} cx={x} cy="73.5" rx="8.5" ry="5.6" fill={url('cheek')} />)}
        {asleep || mood === 'happy' ? (
          <g fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round">
            {[45, 75].map((x) => <path key={x} d={asleep ? `M${x - 6} 61.5Q${x} 66 ${x + 6} 61.5` : `M${x - 6} 63.5Q${x} 55 ${x + 6} 63.5`} />)}
          </g>
        ) : (
          <g transform={still ? rest : undefined} className={eyes ? move(eyes) : undefined}>
            <g className={cn('[transform-origin:60px_61px]', !learning && move('motion-safe:animate-blink'))}>
              {[45, 75].map((x) => (
                <g key={x}>
                  <ellipse cx={x} cy="61" rx="6.6" ry={learning ? 7.4 : 9} fill={INK} />
                  <ellipse cx={x - 1.9} cy="57" rx="2.4" ry="2.9" fill="#fff" fillOpacity=".95" />
                </g>
              ))}
            </g>
          </g>
        )}
        {mood === 'talking' ? (
          <ellipse cx="60" cy="76" rx="4.6" ry="4.6" fill="#7d2f1c" className={cn('[transform-origin:60px_74px]', move('motion-safe:animate-talk'))} />
        ) : mood === 'happy' ? (
          <path d="M53 73Q60 83 67 73Q60 75 53 73Z" fill="#7d2f1c" stroke="#7d2f1c" strokeWidth="1.6" strokeLinejoin="round" />
        ) : (
          <path d={mood === 'idle' ? 'M54.5 74Q60 79 65.5 74' : 'M57 76Q60 77.6 63 76'} fill="none" stroke={INK} strokeWidth="2.3" strokeLinecap="round" />
        )}
        {learning && (
          <g>
            <path d="M60 91Q48 85 32.5 88V108.5Q48 105.5 60 110.5Q72 105.5 87.5 108.5V88Q72 85 60 91Z" fill={url('cover')} />
            <path d={PAGE} fill={url('page')} transform="matrix(-1 0 0 1 120 0)" />
            <path d={PAGE} fill={url('page')} />
            <path d="M66 92.5Q73 89.8 81 91M66 97Q73 94.3 81 95.5M66 101.5Q71 99.4 77 99.7M54 92.5Q47 89.8 39 91M54 97Q47 94.3 39 95.5M54 101.5Q49 99.4 43 99.7" fill="none" stroke="#b9a88c" strokeOpacity=".7" strokeWidth="1.3" strokeLinecap="round" />
            {!still && (
              <g className="motion-safe:animate-page [transform-origin:60px_97px]">
                <path d={PAGE} fill={url('page')} />
                <path d="M66 92.5Q73 89.8 81 91M66 97Q73 94.3 81 95.5M66 101.5Q71 99.4 77 99.7" fill="none" stroke="#b9a88c" strokeOpacity=".7" strokeWidth="1.3" strokeLinecap="round" />
              </g>
            )}
            {[33, 87].map((x) => <ellipse key={x} cx={x} cy="99" rx="5" ry="6" fill={url('foot')} />)}
          </g>
        )}
      </g>
      {mood === 'thinking' && [[101, 33, 2], [107, 25, 3], [115, 13, 4.6]].map(([x, y, r], i) => <circle key={x} cx={x} cy={y} r={r} fill="#fff3cf" className={move('motion-safe:animate-puff')} style={{ animationDelay: `${i * 0.28}s`, animationFillMode: 'backwards' }} />)}
      {asleep && [[94, 34, 5], [103, 21, 7.5]].map(([x, y, s], i) => <path key={x} d={`M${x} ${y}h${s}l-${s} ${s}h${s}`} fill="none" stroke="#ffe3a3" strokeOpacity=".75" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={move('motion-safe:animate-snore')} style={{ animationDelay: `${i * 1.2}s`, animationFillMode: 'backwards' }} />)}
    </svg>
  );
}
