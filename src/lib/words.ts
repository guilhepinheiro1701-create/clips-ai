/**
 * The site's Portuguese words for keys the server speaks in English.
 *
 * The labels beside those keys feed AI prompts and the MCP, so they stay
 * English there; the screens read theirs from here. An unknown key falls back
 * to the text it came with.
 */
import { PLAYBOOK, isMomentKind, type MomentKind } from '@/ai/moment-kinds';
import { factorLabel } from '@/types';

export interface KindWords {
  label: string;
  ideal: string;
  cues: string;
  framing: string;
  avoid: string;
}

export const KIND_WORDS: Record<MomentKind, KindWords> = {
  funny: { label: 'Engraçado', ideal: 'Uma piada ou um acidente que faz rir até quem não conhece o streamer.', cues: 'O chat enche de risada (KEKW, KKKK, 💀); o streamer ri ou sai do personagem.', framing: 'Comece na preparação, mantenha a piada e a primeira risada, termine antes de a graça passar.', avoid: 'Piada interna que depende da última hora de live.' },
  fail: { label: 'Fail', ideal: 'Algo dá errado de um jeito que todo mundo sente: erro na jogada, queda, bug na pior hora.', cues: 'O chat digita F, L, RIP; um gemido ou grito logo depois do erro.', framing: 'Comece segundos antes de dar errado, para dar tempo de prever; mantenha a reação.', avoid: 'Derrota sem um momento visível de falha.' },
  clutch: { label: 'Clutch', ideal: 'Jogada de habilidade ou sorte contra todas as chances: 1v3, defesa no último segundo, tiro impossível.', cues: 'O chat explode com Pog, W, “clutch”; tela agitada; o streamer grita.', framing: 'Abra quando tudo parece perdido, mantenha a jogada e a comemoração.', avoid: 'Abate comum, ou o placar sem a jogada.' },
  rage: { label: 'Raiva', ideal: 'O streamer perde a paciência de um jeito engraçado ou fácil de se identificar.', cues: 'O chat diz “calma”, “surtou”, tilted; voz alta por bastante tempo.', framing: 'Inclua o que provocou e deixe o desabafo correr; termine na melhor frase.', avoid: 'Raiva de verdade de uma pessoa, ou raiva sem causa visível.' },
  shock: { label: 'Choque', ideal: 'Ninguém esperava: virada, susto, revelação, notícia inacreditável.', cues: 'O chat vai de WTF, OMG, “???”; um grito saído do silêncio.', framing: 'Mantenha a calma de antes, para a surpresa bater; termine na primeira reação.', avoid: 'Surpresa que precisa de contexto que o clipe não dá.' },
  wholesome: { label: 'Fofo', ideal: 'Um momento carinhoso ou tocante: um bicho, um presente, um obrigado, uma palavra gentil.', cues: 'O chat manda <3, “que fofo”, corações; o streamer amolece.', framing: 'Dê espaço: o momento e a resposta a ele, sem pressa.', avoid: 'Alerta de sub ou doação sozinho.' },
  hot_take: { label: 'Opinião forte', ideal: 'Uma opinião forte e discutível dita sem rodeio, daquelas que geram briga nos comentários.', cues: '“Opinião impopular”, “superestimado”, “isso é mentira”; tom firme.', framing: 'Abra na afirmação, mantenha o melhor argumento, termine na frase mais forte.', avoid: 'Divagação sem posição clara.' },
  story: { label: 'História', ideal: 'Uma história curta com desfecho: algo que aconteceu, bem contado, com virada ou piada no fim.', cues: 'Passado, “uma vez”, “quando eu”, nomes e lugares, e uma reação no fim.', framing: 'Comece onde a história começa e termine assim que o desfecho bater.', avoid: 'História que se perde sem final.' },
  insight: { label: 'Dica', ideal: 'Uma ideia clara e útil: dica, truque ou explicação para levar embora.', cues: '“O segredo é”, “é por isso que”, números e passos concretos.', framing: 'Abra na pergunta ou na afirmação e termine quando o ponto se completa.', avoid: 'Meia explicação que continua fora do clipe.' },
  debate: { label: 'Debate', ideal: 'Duas pessoas discordando num vai e volta rápido, com lados para escolher.', cues: 'Troca rápida de falas, perguntas respondidas, interrupções, vozes subindo.', framing: 'Inclua os dois lados e a troca mais afiada; termine numa frase que resolve ou esquenta.', avoid: 'Gente falando por cima sem dar para entender.' },
  reaction: { label: 'Reação', ideal: 'O streamer reagindo forte a algo na tela: a coisa e o rosto juntos.', cues: 'O streamer pede (“clipa isso”, “não é possível”); quem assiste pede o clipe.', framing: 'Mostre primeiro ao que ele reage, depois a reação.', avoid: 'Reação a algo que o clipe não mostra.' },
  hype: { label: 'Euforia', ideal: 'Comemoração: vitória, gol, recorde, um esforço longo que enfim deu certo.', cues: 'O chat enche de W, GG, Pog, “BORA”; o streamer comemora.', framing: 'Mantenha os últimos segundos de tensão e a comemoração.', avoid: 'Euforia do chat por raid, sub ou sorteio: nada aconteceu na live.' },
};

export const kindLabel = (kind: string | null | undefined) => (isMomentKind(kind) ? KIND_WORDS[kind].label : 'Outro');

const FACTORS: Record<string, string> = {
  hook: 'Gancho', clarity: 'Clareza', context: 'Contexto', emotion: 'Emoção', surprise: 'Surpresa', information: 'Informação', storytelling: 'História',
  topicShift: 'Mudança de assunto', speechIntensity: 'Intensidade da fala', retention: 'Retenção', payoff: 'Desfecho', selfContained: 'Faz sentido sozinho',
  cleanliness: 'Áudio limpo', action: 'Ação', quotable: 'Frase marcante', exchange: 'Troca de falas', hotTake: 'Opinião forte', visualPace: 'Ritmo visual',
  chatSurge: 'Pico no chat', chatReaction: 'Reações do chat', clipRequests: 'Pedidos de clipe', crowdConsensus: 'Chat em coro', voiceEnergy: 'Energia do streamer',
  viewerClips: 'Clipado por quem assiste', streamerCall: 'Reação do streamer', screenAction: 'Ação na tela', sustained: 'Reação duradoura', voiceTone: 'Gritos e risadas',
  aiWatch: 'IA assistindo', aiVerdict: 'Veredito da IA',
};
export const factorWord = (key: string) => FACTORS[key] ?? factorLabel(key);

/** What the scorer wrote about a clip, phrase by phrase. */
const HIGHLIGHTS: Record<string, string> = {
  'Strong hook': 'Gancho forte', 'High emotional intensity': 'Muita emoção', 'Clear payoff': 'Desfecho claro', 'Self-contained context': 'Faz sentido sozinho',
  'Counter-intuitive moment': 'Contra o esperado', 'Dense, concrete information': 'Informação densa e concreta', 'Personal story': 'História pessoal',
  'High retention potential': 'Boa retenção', 'Clear delivery': 'Fala clara', 'Energetic pacing': 'Ritmo com energia', 'Clean topic boundary': 'Começo e fim limpos',
  'Intense action moment': 'Ação intensa', 'Quotable line': 'Frase marcante', 'Strong opinion': 'Opinião forte', 'Lively back-and-forth': 'Vai e volta animado',
  'Fast visual pace': 'Ritmo visual rápido', 'Starts or ends mid-thought': 'Começa ou termina no meio da ideia', 'Noisy or low-confidence audio': 'Áudio ruidoso ou incerto',
  'Missing setup context': 'Falta contexto no começo',
};
const KIND_BY_ENGLISH = new Map(Object.entries(PLAYBOOK).map(([k, p]) => [p.label, KIND_WORDS[k as MomentKind].label]));
export const highlightWord = (text: string) => HIGHLIGHTS[text] ?? KIND_BY_ENGLISH.get(text) ?? text;

const STAGES: Record<string, string> = {
  PENDING: 'Na fila', QUEUED: 'Na fila', SCANNING: 'Lendo a live', DOWNLOADING: 'Baixando', UPLOADING: 'Enviando', VALIDATING: 'Conferindo o vídeo', TRANSCRIBING: 'Transcrevendo',
  ANALYZING: 'Analisando', GENERATING_CLIPS: 'Criando os clipes', REFRAMING: 'Enquadrando', RENDERING: 'Renderizando', COMPLETED: 'Concluído', FAILED: 'Falhou', CANCELLED: 'Cancelado',
};
export const stageWord = (stage: string) => STAGES[stage] ?? stage;

const STEPS: Record<string, string> = {
  validate: 'Conferir o vídeo', audio: 'Extrair o áudio', preview: 'Preparar a prévia', transcribe: 'Transcrever', speakers: 'Separar quem fala', scenes: 'Achar as cenas',
  analyze: 'Analisar o conteúdo', score: 'Dar as notas', highlights: 'Achar os melhores momentos', clips: 'Criar os clipes', reframe: 'Enquadrar', captions: 'Criar as legendas',
  styling: 'Aplicar o estilo', thumbnails: 'Gerar as capas', vod_chat: 'Ler o chat', vod_scan: 'Ler a live', vod_download: 'Baixar os momentos', vod_more: 'Buscar essa parte da live',
  vod_more_clip: 'Preparar o clipe',
};
export const stepWord = (step: { key: string; label: string }) => STEPS[step.key] ?? step.label;

const LANGUAGES: Record<string, string> = {
  auto: 'Detectar sozinho', pt: 'Português', en: 'Inglês', es: 'Espanhol', fr: 'Francês', de: 'Alemão', it: 'Italiano', nl: 'Holandês', ja: 'Japonês', ko: 'Coreano', zh: 'Chinês', hi: 'Hindi',
};
export const LANGUAGE_OPTIONS = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }));
export const languageWord = (code: string) => LANGUAGES[code] ?? code.toUpperCase();

const PRESET_NOTES: Record<string, string> = {
  classic: 'Branca e limpa, com sombra leve. Funciona em tudo.', minimal: 'Pequena, minúscula e discreta.', bold: 'Maiúscula pesada com contorno grosso.',
  viral: 'Maiúscula grande, com a palavra falada em amarelo. O padrão dos vídeos curtos.', podcast: 'Em caixa, embaixo, feita para gente falando.',
  highlight: 'Cada palavra-chave pintada na cor de destaque.', karaoke: 'As palavras acendem na hora em que são ditas.',
};
export const presetNote = (preset: { key: string; description: string }) => PRESET_NOTES[preset.key] ?? preset.description;

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;
/** 1.234.567 → "1,2 mi", as the phone writes it. */
export const compact = (n: number) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const whole = (n: number) => Math.round(n).toLocaleString('pt-BR');
export const brl = (n: number, cents = false) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 });

/** Why the stream scan stopped at a moment (`momentReasons` in vod/dto.ts), in Portuguese. */
const REASONS: Record<string, string> = {
  'chat exploded': 'chat explodiu', 'chat picked up': 'chat acelerou', 'chat laughing': 'chat rindo', 'chat hyped': 'chat eufórico', 'chat shocked': 'chat em choque', 'a fail': 'um fail',
  'a cringe moment': 'vergonha alheia', 'a wholesome moment': 'momento fofo', 'the streamer raging': 'streamer com raiva', 'chat in unison': 'chat em coro', 'chat shouting': 'chat gritando',
  'streamer got loud': 'streamer falou alto', 'action on screen': 'ação na tela', 'reacting on cam': 'reação na câmera', 'AI flagged it': 'a IA marcou', 'laughing / cheering': 'risada ou comemoração',
  screaming: 'gritos', 'lots of alerts in chat': 'muitos alertas no chat', 'streamer talking throughout': 'streamer falando o tempo todo',
};
const REASON_FORMS: Array<[RegExp, (...m: string[]) => string]> = [
  [/^clipped by (\d+) viewers?$/, (n) => `clipado por ${n} ${n === '1' ? 'pessoa' : 'pessoas'}`],
  [/^(\d+) "clip it"$/, (n) => `${n} ${n === '1' ? 'pedido' : 'pedidos'} de clipe`],
  [/^chat kept going for (\d+)s$/, (n) => `chat agitado por ${n} s`],
  [/^AI saw: (.+)$/, (what) => `a IA viu: ${what}`],
  [/^chat ([\d.]+)× its usual pace$/, (n) => `chat ${n.replace('.', ',')}× mais rápido`],
  [/^(\d+) reaction peaks$/, (n) => `${n} picos de reação`],
];
export function reasonWord(text: string): string {
  if (REASONS[text]) return REASONS[text];
  for (const [form, say] of REASON_FORMS) {
    const m = form.exec(text);
    if (m) return say(...m.slice(1));
  }
  return highlightWord(text);
}

/** "TikTok, Instagram e Facebook". */
export const listed = (names: string[]) => new Intl.ListFormat('pt-BR').format(names);
