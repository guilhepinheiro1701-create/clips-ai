/**
 * The playbook: what an ideal moment to clip looks like.
 *
 * "Something happened" is not a clip. A clip is one of a handful of shapes
 * that work out of context on a phone: a joke that lands, a fail, a clutch
 * play, a rage, a shock, a wholesome beat, a hot take, a story with a
 * punchline, an insight, a debate, a reaction, a celebration. Each has its own
 * tell — what chat types, how the streamer's voice moves, what is said — and
 * its own shape: a story needs its setup, a fail needs the second before it
 * went wrong, a rage needs the aftermath.
 *
 * This file is the one place those shapes are written down. The AI gets them
 * in its instructions (so it judges against the same playbook and names the
 * kind it saw), the stream algorithm uses them to name a moment from its
 * signals and to frame it, and the editor shows them, so the user can see
 * *why* a clip was picked and what makes that kind of moment work.
 */
import type { ReactionKind } from '@/vod/types';

export const MOMENT_KINDS = [
  'funny',
  'fail',
  'clutch',
  'rage',
  'shock',
  'wholesome',
  'hot_take',
  'story',
  'insight',
  'debate',
  'reaction',
  'hype',
] as const;
export type MomentKind = (typeof MOMENT_KINDS)[number];

export interface MomentPlaybook {
  label: string;
  /** What makes this kind of moment worth a clip. */
  ideal: string;
  /** How to recognise it — for the AI and for people. */
  cues: string;
  /** Where the clip should open and close. */
  framing: string;
  /** What looks like it but is not a clip. */
  avoid: string;
  /** Seconds a Short needs before the peak (setup) and after it (payoff/reaction). */
  shape: { setup: number; after: number };
}

export const PLAYBOOK: Record<MomentKind, MomentPlaybook> = {
  funny: {
    label: 'Funny moment',
    ideal: 'A joke, a bit or an accident that makes a stranger laugh without knowing the streamer.',
    cues: 'Chat floods with laughter (KEKW, LUL, KKKK, jajaja, 💀); the streamer laughs or breaks character.',
    framing: 'Open on the setup line, keep the punchline and the first laugh, end before the laughter fades out.',
    avoid: 'Inside jokes that need the last hour to make sense.',
    shape: { setup: 15, after: 8 },
  },
  fail: {
    label: 'Fail',
    ideal: 'Something goes wrong in a way everyone feels — a misplay, a fall, a bug at the worst time.',
    cues: 'Chat types F, L, RIP, "throw", Sadge; a groan or a shout right after the mistake.',
    framing: 'Start a few seconds before it goes wrong so the viewer sees it coming; keep the reaction.',
    avoid: 'Losses with no visible moment of failure.',
    shape: { setup: 10, after: 8 },
  },
  clutch: {
    label: 'Clutch play',
    ideal: 'A skillful or lucky play against the odds — a 1v3, a last-second save, an impossible shot.',
    cues: 'Chat explodes with Pog, W, "insane", "clutch"; the picture is busy; the streamer shouts.',
    framing: 'Open as the situation becomes hopeless, keep the play and the celebration.',
    avoid: 'Routine kills, or the scoreboard without the play.',
    shape: { setup: 15, after: 8 },
  },
  rage: {
    label: 'Rage',
    ideal: 'The streamer loses it — frustration that is funny or relatable to watch.',
    cues: 'Chat types malding, tilted, "calma", "surtou"; the voice is loud for a long stretch.',
    framing: 'Include what triggered it and let the rant play out; end on the best line.',
    avoid: 'Real anger at a person, or rage with no visible cause.',
    shape: { setup: 10, after: 14 },
  },
  shock: {
    label: 'Shock',
    ideal: 'Nobody saw it coming — a twist, a jump scare, a reveal, unbelievable news.',
    cues: 'Chat goes WTF, "no way", OMG, monkaS, "???"; a sudden shout out of a quiet patch.',
    framing: 'Keep the calm just before, so the surprise lands; end on the first reaction.',
    avoid: 'Surprises that need context the clip cannot give.',
    shape: { setup: 8, after: 8 },
  },
  wholesome: {
    label: 'Wholesome moment',
    ideal: 'A warm, kind or touching beat — a pet, a gift, a thank-you, a kind word to a viewer.',
    cues: 'Chat posts <3, aww, "que fofo", hearts; the streamer softens.',
    framing: 'Give it room: the moment and the response to it, without rushing.',
    avoid: 'Sub and donation alerts on their own.',
    shape: { setup: 15, after: 10 },
  },
  hot_take: {
    label: 'Hot take',
    ideal: 'A strong, contestable opinion said plainly — the kind of line people argue about in the comments.',
    cues: '"Unpopular opinion", "overrated", "isso é mentira", "I disagree"; a firm tone.',
    framing: 'Open on the claim itself, keep the best argument for it, end on its strongest line.',
    avoid: 'Rambling without a clear position.',
    shape: { setup: 6, after: 20 },
  },
  story: {
    label: 'Story',
    ideal: 'A short story with a payoff — something that happened, told well, ending on a punchline or a twist.',
    cues: 'Past tense, "one time", "quando eu", names and places, then a reaction at the end.',
    framing: 'Start where the story starts (not mid-way), end right after the punchline lands.',
    avoid: 'Stories that trail off without an ending.',
    shape: { setup: 30, after: 6 },
  },
  insight: {
    label: 'Insight',
    ideal: 'One clear, useful idea — a tip, a trick, an explanation a viewer can take away.',
    cues: '"The secret is", "here is why", "o segredo é", numbers and concrete steps.',
    framing: 'Open on the question or the claim, end when the point is complete.',
    avoid: 'Half an explanation that continues off-screen.',
    shape: { setup: 8, after: 18 },
  },
  debate: {
    label: 'Debate',
    ideal: 'Two people disagreeing in a fast back-and-forth — sides a viewer will pick.',
    cues: 'Quick turns between speakers, questions answered, interruptions, rising voices.',
    framing: 'Include both sides and the sharpest exchange; end on a line that settles or escalates it.',
    avoid: 'Crosstalk nobody can follow.',
    shape: { setup: 12, after: 15 },
  },
  reaction: {
    label: 'Reaction',
    ideal: 'The streamer reacting big to something on screen — the thing and the face, together.',
    cues: 'The streamer calls it ("clip that", "no way", "chat, did you see that"); viewers ask to clip it.',
    framing: 'Show what they react to first, then the reaction.',
    avoid: 'A reaction to something the clip does not show.',
    shape: { setup: 10, after: 10 },
  },
  hype: {
    label: 'Hype',
    ideal: 'A celebration — a win, a goal, a record, a long grind finally paying off.',
    cues: 'Chat spams W, GG, Pog, "LETS GO"; the streamer cheers.',
    framing: 'Keep the last seconds of tension and the celebration.',
    avoid: 'Chat hype for a raid, a sub train or a giveaway — nothing happened on stream.',
    shape: { setup: 12, after: 8 },
  },
};

export function isMomentKind(v: unknown): v is MomentKind {
  return typeof v === 'string' && (MOMENT_KINDS as readonly string[]).includes(v);
}

/** The playbook as a block of instructions, for every AI prompt that picks or judges clips. */
export function playbookPrompt(): string {
  const lines = MOMENT_KINDS.map((k) => {
    const p = PLAYBOOK[k];
    return `- ${k} (${p.label}): ${p.ideal} Cues: ${p.cues} Framing: ${p.framing} Not this: ${p.avoid}`;
  });
  return `IDEAL MOMENTS TO CLIP — every good clip is one of these kinds. Name the kind you see; if a moment fits none of them, it is probably not a clip.\n${lines.join('\n')}`;
}

// ---------------------------------------------------------------------------
// Naming a moment from its signals (no AI needed)
// ---------------------------------------------------------------------------

export interface KindGuess {
  kind: MomentKind;
  /** 0-1: how clearly the signals say so. */
  confidence: number;
  /** What pointed there, in plain words. */
  evidence: string[];
}

const TEXT_CUES: Array<[MomentKind, RegExp]> = [
  ['hot_take', /\b(unpopular opinion|hot take|overrated|underrated|i disagree|is a (lie|scam|myth)|opini[aã]o impopular|superestimad|discordo|[ée] mentira|[ée] golpe|sobrevalorad)\b/i],
  ['story', /\b(one time|this one time|years ago|when i was|so i was|back when|uma vez|quando eu era|anos atr[aá]s|a[ií] eu fui|una vez|cuando era)\b/i],
  ['insight', /\b(the secret is|here'?s why|the trick is|pro tip|the key is|o segredo [ée]|a dica [ée]|o truque [ée]|el secreto es)\b/i],
  ['rage', /\b(i'?m so done|this game is (so )?(trash|garbage)|are you serious|que [oó]dio|n[aã]o aguento|t[oô] puto|odeio esse jogo)\b/i],
  ['wholesome', /\b(thank you so much|i love you guys|you guys are the best|obrigad[oa] de verdade|amo voc[eê]s|que lindo)\b/i],
  ['funny', /\b(hahaha+|kkkk+|jajaja+|i can'?t breathe|n[aã]o consigo parar de rir)\b/i],
];

/** What the AI watching named on screen, mapped to a kind. */
const SCREEN_CUES: Array<[MomentKind, RegExp]> = [
  ['fail', /\b(death|died|dead|defeat|lost|game over|wasted|eliminated|fail|fell)\b/i],
  ['clutch', /\b(kill|ace|clutch|headshot|multi|triple|quadra|penta|win the round|1v\d)\b/i],
  ['hype', /\b(victory|win|won|winner|champion|goal|trophy|level up|record|achievement)\b/i],
  ['shock', /\b(jump ?scare|scare|explosion|surprise|reveal|twist)\b/i],
  ['funny', /\b(laugh|laughing|funny|silly|bug|glitch)\b/i],
  ['rage', /\b(rage|angry|yelling|slams?|smash)\b/i],
  ['wholesome', /\b(pet|cat|dog|hug|gift|cake|crying happy)\b/i],
  ['reaction', /\b(reacting|reaction|shocked face|out of (his|her|their) (chair|seat)|stands? up)\b/i],
];

/** A stream moment, named from what chat did and what was said around it. */
export function guessStreamKind(input: {
  dominant: ReactionKind | null;
  reactionZ: number;
  audioZ: number;
  motionZ: number;
  clipRequests: number;
  streamerCall: number;
  sustainSec: number;
  talkCategory: boolean;
  text: string;
  /** Voice pulsing (laughter, cheering) and brightness (screams), as z. */
  bursts?: number;
  bright?: number;
  /** What the AI saw when it watched the stream there. */
  seen?: { tag: string; interest: number } | null;
}): KindGuess {
  const evidence: string[] = [];
  const fromText = TEXT_CUES.find(([, re]) => re.test(input.text))?.[0] ?? null;
  const strong = Math.min(1, Math.max(0, input.reactionZ) / 5);

  let kind: MomentKind | null = null;
  switch (input.dominant) {
    case 'laugh':
      kind = 'funny';
      evidence.push('chat laughing');
      break;
    case 'fail':
      kind = 'fail';
      evidence.push('chat typing F / L / RIP');
      break;
    case 'cringe':
      kind = 'funny';
      evidence.push('chat cringing');
      break;
    case 'shock':
      kind = 'shock';
      evidence.push('chat shocked');
      break;
    case 'wholesome':
      kind = 'wholesome';
      evidence.push('chat posting hearts');
      break;
    case 'rage':
      kind = 'rage';
      evidence.push('chat calling the rage');
      break;
    case 'hype':
      kind = !input.talkCategory && input.motionZ >= 1.5 ? 'clutch' : 'hype';
      evidence.push(kind === 'clutch' ? 'chat hyped over a busy screen' : 'chat celebrating');
      break;
    default:
      break;
  }
  // What was said can name it more precisely than chat (a story chat laughed at is a story).
  if (fromText && (kind === null || fromText === 'story' || fromText === 'hot_take' || fromText === 'insight')) {
    if (kind && kind !== fromText) evidence.push(`said like a ${PLAYBOOK[fromText].label.toLowerCase()}`);
    else evidence.push(`what was said reads as a ${PLAYBOOK[fromText].label.toLowerCase()}`);
    kind = fromText;
  }
  // What the AI saw on screen, when chat did not say.
  if (!kind && input.seen && input.seen.interest >= 0.6) {
    const fromScreen = SCREEN_CUES.find(([, re]) => re.test(input.seen!.tag))?.[0] ?? null;
    if (fromScreen) {
      kind = fromScreen;
      evidence.push(`AI saw "${input.seen.tag}"`);
    }
  }
  // The voice alone: pulsing bursts are laughter or cheering, a bright shout a shock.
  if (!kind && (input.bursts ?? 0) >= 2.5) {
    kind = 'funny';
    evidence.push('laughing-like bursts in the voice');
  } else if (!kind && (input.bright ?? 0) >= 2.5 && input.audioZ >= 2) {
    kind = 'shock';
    evidence.push('a scream');
  }
  if (!kind) {
    if (input.streamerCall >= 0.5 || input.clipRequests >= 2) {
      kind = 'reaction';
      evidence.push(input.streamerCall >= 0.5 ? 'the streamer called it' : 'viewers asked to clip it');
    } else if (input.audioZ >= 3 && input.sustainSec >= 15) {
      kind = 'rage';
      evidence.push('the streamer stayed loud for a while');
    } else if (input.audioZ >= 3) {
      kind = 'shock';
      evidence.push('a sudden shout');
    } else {
      kind = 'reaction';
    }
  }
  const confidence = Math.max(
    0.25,
    Math.min(
      1,
      (input.dominant ? 0.45 : 0.2) +
        strong * 0.3 +
        (fromText ? 0.2 : 0) +
        (input.sustainSec >= 20 ? 0.1 : 0) +
        (input.seen && input.seen.interest >= 0.7 ? 0.2 : 0),
    ),
  );
  return { kind, confidence: Math.round(confidence * 100) / 100, evidence };
}

/** A video window, named from its factor scores and its text. */
export function guessVideoKind(factors: Record<string, number | undefined>, text: string): KindGuess {
  const f = (k: string) => factors[k] ?? 0;
  const fromText = TEXT_CUES.find(([, re]) => re.test(text))?.[0] ?? null;
  const candidates: Array<[MomentKind, number, string]> = [
    ['hot_take', f('hotTake'), 'a strong opinion'],
    ['story', Math.min(f('storytelling'), f('payoff') + 0.1), 'a story with a payoff'],
    ['insight', f('information') * 0.9 + f('quotable') * 0.1, 'a clear, useful idea'],
    ['debate', f('exchange') >= 0.6 ? f('exchange') : 0, 'a back-and-forth'],
    ['shock', Math.min(f('surprise'), f('emotion') + 0.1), 'a surprise'],
    ['clutch', f('action') >= 0.7 ? f('action') : 0, 'intense action'],
  ];
  if (fromText) candidates.push([fromText, 0.75, `what is said reads as a ${PLAYBOOK[fromText].label.toLowerCase()}`]);
  candidates.sort((a, b) => b[1] - a[1]);
  const [kind, strength, why] = candidates[0];
  if (strength < 0.4) return { kind: 'reaction', confidence: 0.25, evidence: [] };
  return { kind, confidence: Math.round(Math.min(1, strength) * 100) / 100, evidence: [why] };
}

/** Why this clip, in one sentence: the kind, what pointed to it, and what makes that kind work. */
export function explainKind(guess: KindGuess): string {
  const p = PLAYBOOK[guess.kind];
  const because = guess.evidence.length ? ` (${guess.evidence.slice(0, 2).join(', ')})` : '';
  return `${p.label}${because}: ${p.ideal}`;
}
