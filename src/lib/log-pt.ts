/**
 * A job's log in the owner's language. The workers write it in English (it is
 * also read by AIs over MCP); the site and the phone app show what this returns.
 * Each sentence is matched on its own; one that is unknown stays as it is.
 */
import { inPortuguese } from './errors-pt';

type Shape = [RegExp, string | ((m: string[]) => string)];
const n = (count: string, one: string, many: string) => `${count} ${count === '1' ? one : many}`;

const SHAPES: Shape[] = [
  // The job itself
  [/^Worker picked up the job \(attempt (\d+)\)\.$/, (m) => `Trabalho começou (tentativa ${m[1]}).`],
  [/^Attempt failed, retrying$/, 'A tentativa falhou, tentando de novo'],
  [/^Attempt (\d+) failed \((.*)\)\. Retrying\.$/s, (m) => `A tentativa ${m[1]} falhou (${inPortuguese(m[2]!)}). Tentando de novo.`],
  [/^Job failed permanently: (.*)$/s, (m) => `O trabalho falhou de vez: ${inPortuguese(m[1]!)}`],
  [/^Job cancelled by the user\.$/, 'Cancelado por você.'],
  [/^(\w+) failed: (.*)$/s, (m) => `Uma etapa falhou: ${inPortuguese(m[2]!)}`],
  [/^Step "(.+)" already completed — resuming past it\.$/, 'Uma etapa já estava pronta: seguindo da próxima.'],
  [/^Pipeline completed: (\d+) clips generated\.$/, (m) => `Análise pronta: ${n(m[1]!, 'clipe criado', 'clipes criados')}.`],
  // Reading the video
  [/^Media validated\.$/, 'Vídeo conferido.'],
  [/^Audio extracted at 16 kHz mono\.$/, 'Áudio extraído.'],
  [/^Browser preview proxy created\.$/, 'Cópia leve para prévia criada.'],
  [/^Could not build the preview proxy — .*$/s, 'Não deu para criar a cópia leve: o editor toca o arquivo original, que alguns navegadores não abrem.'],
  [/^Reusing the existing transcript\.$/, 'A transcrição já existia e foi reaproveitada.'],
  [/^The timeframe grew past what was transcribed before; transcribing it again\.$/, 'O trecho escolhido cresceu: transcrevendo de novo.'],
  [/^Transcribing only (\S+)–(\S+) of the video \(the project's timeframe\)\.$/, (m) => `Transcrevendo só de ${m[1]} a ${m[2]}, o trecho escolhido.`],
  [/^Transcribed (\d+) segments with (.+) \((.+)\)\.$/, (m) => `${n(m[1]!, 'trecho transcrito', 'trechos transcritos')} com ${m[2]} (${m[3]}).`],
  [/^(\d+) scenes detected\.$/, (m) => `${n(m[1]!, 'cena encontrada', 'cenas encontradas')}.`],
  [/^(\d+) speaker turn group\(s\) identified\.$/, (m) => `${n(m[1]!, 'pessoa falando', 'pessoas falando')}.`],
  [/^Could not sample audio loudness \((.*)\)\. (.*)$/s, (m) => `Não deu para medir o volume do áudio (${m[1]}). Os clipes saem só da transcrição.`],
  // Choosing the clips
  [/^The AI read the whole video first: (.*)$/s, (m) => `A IA leu o vídeo todo antes: ${m[1]}`],
  [/^The AI read the transcript in (\d+) parts? and proposed (\d+) clips?; (\d+) of the final picks came from it\.$/, (m) => `A IA leu a transcrição em ${n(m[1]!, 'parte', 'partes')} e sugeriu ${n(m[2]!, 'clipe', 'clipes')}; ${m[3]} dos escolhidos vieram dela.`],
  [/^Learning preset "(.+)": (\d+) example\(s\) to follow, (\d+) to avoid(.*)$/s, (m) => `Aprendizado "${m[1]}": ${n(m[2]!, 'exemplo para seguir', 'exemplos para seguir')}, ${m[3]} para evitar.`],
  [/^Detected (.+) \((\d+)% confidence.*$/s, (m) => `Tipo de vídeo: ${m[1]} (${m[2]}% de certeza).`],
  [/^Evaluated (\d+) candidate windows with ([^,.]+).*$/s, (m) => `${n(m[1]!, 'trecho avaliado', 'trechos avaliados')} com ${m[2]}.`],
  [/^Selected (\d+) highlights \((\d+) rejected as duplicates or low-scoring\)\.$/, (m) => `${n(m[1]!, 'momento escolhido', 'momentos escolhidos')} (${m[2]} descartados por repetição ou nota baixa).`],
  [/^Top candidate scored (\d+)\/100\.$/, (m) => `A melhor nota foi ${m[1]} de 100.`],
  [/^No candidates scored\.$/, 'Nenhum trecho recebeu nota.'],
  [/^Kept (\d+) clip\(s\) you had edited or rendered; skipped (\d+) new one\(s\) covering the same moments\.$/, (m) => `${n(m[1]!, 'clipe seu foi mantido', 'clipes seus foram mantidos')}; ${n(m[2]!, 'novo do mesmo momento ficou', 'novos dos mesmos momentos ficaram')} de fora.`],
  [/^Created (\d+) clips.*$/s, (m) => `${n(m[1]!, 'clipe criado', 'clipes criados')}.`],
  // Finishing them
  [/^Found a facecam .*$/s, 'Webcam encontrada no vídeo.'],
  [/^Facecam detection failed \((.*)\) — .*$/s, (m) => `Não deu para procurar a webcam (${m[1]}): os clipes seguem o quadro inteiro.`],
  [/^Source dimensions unknown — reframing skipped\.$/, 'O tamanho do vídeo é desconhecido: ficou sem reenquadrar.'],
  [/^Reframed (\d+) clips to (\S+) using .*$/s, (m) => `${n(m[1]!, 'clipe reenquadrado', 'clipes reenquadrados')} em ${m[2]}.`],
  [/^Subject detection failed for one clip \((.*)\) — .*$/s, (m) => `Não deu para achar o assunto de um clipe (${m[1]}): ele ficou centralizado.`],
  [/^Auto-zoom could not be planned for one clip \((.*)\) — .*$/s, (m) => `Um clipe ficou sem zoom automático (${m[1]}).`],
  [/^Thumbnail generation failed for one clip: (.*)$/s, (m) => `Um clipe ficou sem capa: ${m[1]}`],
  [/^Thumbnails generated\.$/, 'Capas criadas.'],
  [/^Generated captions for (\d+) clips\.$/, (m) => `Legendas prontas em ${n(m[1]!, 'clipe', 'clipes')}.`],
  [/^Applied the "(.+)" caption style\.$/, (m) => `Estilo de legenda "${m[1]}" aplicado.`],
  [/^No LLM configured — .*$/s, 'Sem modelo de IA configurado: as notas saíram do avaliador simples.'],
  [/^Where the time went \((.+) in all\): (.*)\.$/s, (m) => `Tempo total: ${m[1]}.`],
  // Streams
  [/^Read ([\d,]+) chat messages \(([\d,]+)\/hour\).*$/s, (m) => `${m[1]!.replace(/,/g, '.')} mensagens do chat lidas (${m[2]!.replace(/,/g, '.')} por hora).`],
  [/^(\d+)% of chat was alerts.*$/s, (m) => `${m[1]}% do chat era alerta, bits, raid ou comando: contado à parte, para doação não parecer momento.`],
  [/^Part of the chat replay could not be read; .*$/s, 'Uma parte do chat não abriu: ali vale só o áudio.'],
  [/^This VOD has almost no chat, .*$/s, 'Esta live quase não tem chat: os momentos saem da voz do streamer.'],
  [/^The chat replay could not be read \((.*)\)\. Moments will be .*$/s, (m) => `O chat não abriu (${m[1]}). Os momentos saem só do áudio, que perde a graça silenciosa.`],
  [/^Found (\d+) clips? viewers made of this broadcast .*$/s, (m) => `${n(m[1]!, 'clipe feito', 'clipes feitos')} por quem assistiu: contam como prova forte.`],
  [/^No viewer-made clips of this broadcast were listed .*$/s, 'Nenhum clipe feito por quem assistiu.'],
  [/^Viewer clips could not be listed .*$/s, 'Não deu para listar os clipes de quem assistiu: a live é lida sem eles.'],
  [/^Fetched the low-quality scan copy \((\d+) MB\) in (\d+) min.*$/s, (m) => `Cópia leve da live baixada (${m[1]} MB em ${m[2]} min).`],
  [/^Read the voice .* of (\d+) min of stream in (\d+)s\.$/s, (m) => `Voz e imagem de ${m[1]} min de live lidas em ${m[2]} s.`],
  [/^No AI model configured, so nobody watched.*$/s, 'Sem modelo de IA configurado, ninguém assistiu à live: os momentos saem do chat, da voz e da imagem.'],
  [/^(.+) cannot see images, so it did not watch.*$/s, (m) => `${m[1]} não enxerga imagens e não assistiu à live: os momentos saem do chat, da voz e da imagem.`],
  [/^(.+) watched the stream \((\d+) frames, .*flagged (\d+) spots? worth a look\.$/s, (m) => `${m[1]} assistiu à live (${m[2]} quadros) e marcou ${n(m[3]!, 'ponto', 'pontos')}.`],
  [/^Watched the liveliest (\d+) of (\d+) stretches within the (\d+)-min budget.*$/s, (m) => `A IA assistiu aos ${m[1]} trechos mais agitados de ${m[2]}, dentro de ${m[3]} min (AI_WATCH_BUDGET_MIN).`],
  [/^(.+) could not watch (\d+) of (\d+) parts of the stream \((.*)\)\.$/s, (m) => `${m[1]} não conseguiu assistir a ${m[2]} de ${m[3]} partes da live (${m[4]}).`],
  [/^The stream’s audio could not be scanned \((.*)\); .*$/s, (m) => `O áudio da live não pôde ser lido (${m[1]}): os momentos saem só do chat.`],
  [/^Chat trails the stream by about (\S+)s .*$/s, (m) => `O chat reage uns ${m[1]} s depois da live; isso já é descontado.`],
  [/^Could not measure chat's delay on this stream; assuming (\S+)s\.$/, (m) => `Não deu para medir o atraso do chat: usando ${m[1]} s.`],
  [/^Map of the live: (.*)$/s, (m) => `Mapa da live: ${m[1]}`],
  [/^Found (\d+) periods? worth a long video.*$/s, (m) => `${n(m[1]!, 'período dá', 'períodos dão')} um vídeo longo.`],
  [/^Found (\d+) candidate moments? from .*$/s, (m) => `${n(m[1]!, 'momento candidato', 'momentos candidatos')}; a transcrição e a IA escolhem os finais.`],
  [/^Downloaded (\d+) of (\d+) moments: SOURCE_LIMIT_SEC allows (\d+) minutes.*$/s, (m) => `Baixados ${m[1]} de ${m[2]} momentos: o limite por projeto é ${m[3]} minutos (SOURCE_LIMIT_SEC).`],
  [/^Downloading (\d+) sections? \((\d+) min of the (\d+) min stream\).*$/s, (m) => `Baixando ${n(m[1]!, 'trecho', 'trechos')} (${m[2]} min de uma live de ${m[3]} min).`],
  [/^Transcribed section (\d+) of (\d+) while the others download\.$/, (m) => `Trecho ${m[1]} de ${m[2]} transcrito enquanto os outros baixam.`],
  [/^Transcribed all (\d+) sections? while they downloaded.*$/s, (m) => `${n(m[1]!, 'trecho transcrito', 'trechos transcritos')} durante o download.`],
  [/^(?:Some sections could not be transcribed|No speech was heard in the sections) while downloading; .*$/s, 'O arquivo inteiro vai ser transcrito em seguida, para garantir.'],
  [/^Read (\d+) (?:period|moment)s? of the stream.*$/s, (m) => `${n(m[1]!, 'momento da live lido', 'momentos da live lidos')}.`],
  [/^That part of the stream was already downloaded.*$/s, 'Essa parte da live já estava baixada.'],
  [/^Fetching (\S+)–(\S+) of the stream\.$/, (m) => `Buscando de ${m[1]} a ${m[2]} da live.`],
  [/^Added (\d+)s of the stream .*$/s, (m) => `${m[1]} s da live entraram no projeto.`],
  [/^Clip now runs (\S+)–(\S+) in the stream \((\d+)s\)\.$/, (m) => `O clipe agora vai de ${m[1]} a ${m[2]} da live (${m[3]} s).`],
  // The AI stepping back
  [/^(.+) could not take the final pass \((.*)\); (.+) did it instead\.$/s, (m) => `${m[1]} não fez a revisão final (${m[2]}): ${m[3]} fez no lugar.`],
  [/^(.+) could not read the stream for context \((.*)\); .*$/s, (m) => `${m[1]} não leu a live inteira (${m[2]}): cada momento foi julgado sozinho.`],
  [/^(.+) could not judge the moments \((.*)\) — .*$/s, (m) => `${m[1]} não julgou os momentos (${m[2]}): a ordem saiu do chat e do áudio.`],
  [/^(.+) failed on (\d+) of (\d+) moments \((.*)\)\.$/s, (m) => `${m[1]} falhou em ${m[2]} de ${m[3]} momentos (${m[4]}).`],
  [/^No AI model configured — stream moments.*$/s, 'Sem modelo de IA configurado: a ordem dos momentos saiu do chat e do áudio.'],
  [/^(.+) could not compare the finalists \((.*)\); .*$/s, (m) => `${m[1]} não comparou os finalistas (${m[2]}): cada clipe ficou com a própria nota.`],
  [/^(.+) (?:is unavailable \(.*\)|failed) — used the built-in generator instead\.$/s, (m) => `${m[1]} não respondeu: o gerador simples escreveu no lugar.`],
];

export function logInPortuguese(message: string): string {
  const text = message.trim();
  for (const [shape, say] of SHAPES) { const m = text.match(shape); if (m) return typeof say === 'string' ? say : say(m); }
  return inPortuguese(message);
}
