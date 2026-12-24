import { describe, expect, it } from 'vitest';
import { inPortuguese } from '@/lib/errors-pt';
import { logInPortuguese } from '@/lib/log-pt';

describe('logInPortuguese', () => {
  it.each([
    ['Worker picked up the job (attempt 2).', 'Trabalho começou (tentativa 2).'],
    ['Pipeline completed: 1 clips generated.', 'Análise pronta: 1 clipe criado.'],
    ['Transcribed 84 segments with Whisper (large) (pt).', '84 trechos transcritos com Whisper (large) (pt).'],
    ['Read 12,345 chat messages (3,100/hour) via gql.', '12.345 mensagens do chat lidas (3.100 por hora).'],
    ['The AI read the transcript in 3 parts and proposed 9 clips; 4 of the final picks came from it.', 'A IA leu a transcrição em 3 partes e sugeriu 9 clipes; 4 dos escolhidos vieram dela.'],
    ['Job failed permanently: You need to sign in to do that.', 'O trabalho falhou de vez: Entre na sua conta para fazer isso.'],
    ['Ollama failed on 2 of 10 moments (timeout).', 'Ollama falhou em 2 de 10 momentos (timeout).'],
  ])('%s', (english, said) => expect(logInPortuguese(english)).toBe(said));
  it('passes what it does not know', () => expect(logInPortuguese('Something new.')).toBe('Something new.'));
  it('puts the names of the clips in the sentence', () =>
    expect(inPortuguese('Render these clips first: "A", "B".')).toBe('Renderize primeiro: "A", "B".'));
});
