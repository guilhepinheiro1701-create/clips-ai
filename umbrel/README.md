# ClipForge no Umbrel

No uso normal, tudo roda no Umbrel: site, banco, arquivos, transcrição e IA.
O PC só serve para montar a imagem, uma vez por versão, e pode ficar desligado
depois.

| Parte | Serviço externo que o app também aceita | No Umbrel |
|---|---|---|
| Títulos e escolha dos clipes | Anthropic, OpenAI | app Ollama, modelo `qwen3.5:4b-q4_K_M`; se ele falhar, o motor interno |
| Transcrição | Deepgram, OpenAI | whisper.cpp na GPU (CUDA), modelo `large-v3-turbo-q5_0`, dentro da imagem; sem GPU, na CPU |
| Arquivos | S3 | pasta `data/files` do app |
| Banco e fila de tarefas | nenhum | PostgreSQL, pasta `data/postgres` |
| Login | nenhum | só o login do Umbrel (`SINGLE_USER`): o ClipForge não tem contas |
| Corte, legendas e vídeo final | nenhum | ffmpeg; o vídeo final usa NVENC na GPU quando existe |

O pacote não define nenhuma chave de API. As senhas internas são derivadas da
semente do Umbrel (`exports.sh`) e não ficam gravadas no pacote.

## O que ainda usa a internet

- **Importar de um link** (YouTube, Twitch, Kick e outros, ou link direto para
  um vídeo), buscar o chat de uma live e estender um clipe de live. Enviar um
  arquivo não usa a internet.
- **Baixar a imagem do PostgreSQL** (Docker Hub), na instalação e nas
  atualizações. A do ClipForge vem do registro no próprio Umbrel.
- O ícone na tela do Umbrel vem do GitHub. Sem internet, só ele pode faltar.

Se a transcrição falhar, o trabalho para e mostra o erro
(`TRANSCRIPTION_FALLBACK=false`). Fora do Umbrel, o app continua como antes:
usa um texto de demonstração, que não é a fala do vídeo, e avisa no projeto.

## Limites

- Processa um vídeo ou renderiza um clipe por vez (`WORKER_EXCLUSIVE`). As
  montagens ficam fora dessa fila e podem rodar junto, mas dentro dos mesmos
  limites.
- App: até 6 threads de CPU, com prioridade menor, e 6 GB de memória.
  PostgreSQL: até 1 thread e 512 MB. Os limites não valem para o Ollama, que é
  outro app e também atende o Murmur.
- O Ollama do Umbrel está configurado para manter um modelo carregado por vez.
  Usar o ClipForge e o Murmur juntos pode trocar o modelo e deixar os dois
  mais lentos.
- O juntos Energia não sabe quando o ClipForge está trabalhando e pode
  suspender o Umbrel no meio de um vídeo. Deixe trabalhos longos fora do
  horário de sono. Não testei se eles continuam depois da suspensão.
- A placa (RTX 3050, 4 GB) é dividida com o Ollama, o Murmur e o juntosVRAM.
  O ClipForge tira o modelo do Ollama da placa antes do whisper
  (`OLLAMA_UNLOAD_FOR_WHISPER`), mas o Murmur pode carregar outro no meio.
  Se faltar memória na placa, o whisper refaz a transcrição na CPU (mais
  lento) e o Ollama põe na placa só o que couber.
- **CUDA quebra depois que o Umbrel dorme.** O Ollama mostra "GPU discovery
  watchdog timed out" e roda tudo na CPU. Para consertar sem reiniciar, pare
  Ollama, Murmur e ClipForge e rode
  `sudo rmmod nvidia_uvm && sudo modprobe nvidia_uvm`; depois ligue-os de
  novo.

## Desempenho medido no Umbrel (02/12)

Um vídeo de 92 s, com fala em português, levou **9 min 24 s** para ser
processado, e o clipe, mais 5 s para ser renderizado. Quase todo o tempo foi da
IA: 8 min 04 s, contra 1 min 05 s da transcrição. O Ollama do Umbrel roda os
modelos **só na CPU**: escreve cerca de 9 tokens/s e lê cerca de 50 tokens/s
(medido com `qwen3.5:4b`, `qwen-vram` e `qwen3:4b-instruct`). Uma das 3
chamadas à IA voltou incompleta, e essa avaliação ficou com o motor interno.
Durante o teste, o Umbrel ficou em 35% de CPU em média, com pico de 52%, e o
juntos respondeu normalmente o tempo todo.

Isso foi antes da GPU. Vídeos longos vão demorar proporcionalmente mais.

## GPU no Ollama (medido no Umbrel em 02/12)

`qwen3.5:4b-q4_K_M`, contexto de 16k, prompt de 2 mil tokens. O Ollama, sozinho,
põe só parte do modelo na placa; `OLLAMA_NUM_GPU=99` põe tudo:

| Camadas na GPU | VRAM | Leitura | Escrita |
|---|---|---|---|
| padrão do Ollama | 2,19 GB | 950 tokens/s | 15 tokens/s |
| 21 | 2,26 GB | 1.090 tokens/s | 18 tokens/s |
| 27 | 2,71 GB | 1.320 tokens/s | 26 tokens/s |
| todas (`99`) | 3,12 GB | 1.740 tokens/s | 48 tokens/s |

Com um prompt de 14 mil tokens, o modelo inteiro na placa leu tudo em 8,3 s e
escreveu a 41 tokens/s. O contexto do ClipForge vai até 16k
(`OLLAMA_MAX_CTX`); acima disso, não cabe tudo na placa de 4 GB.

## Links do YouTube

O YouTube às vezes recusa a conexão de casa com "Sign in to confirm you're not
a bot" (e HTTP 429), mesmo para vídeos públicos. Até a 1.2.0 o app mostrava
isso como "vídeo privado". Agora diz que é o YouTube recusando o servidor.

A causa, medida em 03/12: o YouTube bloqueia o IPv4 de casa (HTTP 302 para a
página de checagem) e libera o IPv6. O PC funcionava porque o Windows sai por
IPv6; os contêineres do Umbrel só têm IPv4. Desde a 1.4.0, os links do YouTube
passam pelo serviço `youtube-ipv6` do próprio app: um proxy que roda na rede
do host, escuta só na ponte interna dos apps (`10.21.0.1:8796`), só atende
essa rede e só abre túneis HTTPS para domínios do YouTube e do Google.
Twitch, Kick e outros sites continuam saindo direto.

Se ainda assim o YouTube recusar, em Settings > YouTube cookies adicione um `cookies.txt` de um
navegador logado no YouTube (extensão "Get cookies.txt LOCALLY", por exemplo).
Prefira uma conta Google secundária. O arquivo fica em
`data/youtube-cookies.txt`, só o app lê, e o site nunca mostra o conteúdo.
Twitch, Kick e enviar arquivo não precisam disso.

## Servidor de IA: Ollama ou juntosVRAM

Em Settings > AI server dá para escolher quem lê a transcrição e escolhe os
clipes:

- **Ollama** (padrão): `qwen3.5:4b-q4_K_M`, inteiro na RTX 3050, cerca de 48
  tokens/s escrevendo e 1.700 lendo. Roda só no Umbrel.
- **juntosVRAM**: `Qwen3-14B-Q4_K_M`, dividido entre a RTX 3050 e a RTX 4060
  do PC. Modelo maior e mais esperto, mas escreve a 15–17 tokens/s e lê bem
  mais devagar, e só funciona com o PC ligado. O contexto é o que foi
  carregado no painel do juntosVRAM (8192 hoje, `OLLAMA_ALT_MAX_CTX`); o
  ClipForge corta os pedidos nesse tamanho. Ele não lê imagens.

Enquanto o juntosVRAM está carregado, ele ocupa cerca de 2,9 GB da 3050: o
whisper vai para a CPU e o Ollama fica quase todo na CPU. Para o ClipForge
usar a placa inteira, descarregue o modelo no painel do juntosVRAM.

## Antes de instalar

1. O app Ollama precisa estar instalado, com o modelo `qwen3.5:4b-q4_K_M`.
2. A stack `registro` precisa estar rodando no Portainer, com a imagem do
   ClipForge. Ela foi criada em 02/12 com
   [`registro/docker-compose.yml`](registro/docker-compose.yml): escuta só em
   `127.0.0.1:5000` no Umbrel e não responde pela rede de casa. A imagem
   `clipforge:1.0.0` já está nela, com as 22 camadas, e continuou lá depois de
   reiniciar o contêiner do registro.

   Em 02/12, o Umbrel instalou o app baixando a imagem desse registro.
   **Ainda não testado:** se o registro volta depois de reiniciar o Umbrel
   inteiro (ele usa `restart: always`). Se o registro parar, os apps que já
   estão rodando continuam, mas instalar, atualizar e reinstalar falham.

## Montar a imagem

Na raiz do projeto, para usar os modelos do whisper que já estão em
`.local-ai/models`:

```powershell
docker build --platform linux/amd64 --target umbrel --build-context models=.local-ai/models -t clipforge-umbrel:1.4.0 .
```

Sem `--build-context`, o build baixa os modelos (cerca de 575 MB) do Hugging
Face e confere o checksum. Usar `docker compose up` na raiz continua montando a
imagem normal, sem o que é exclusivo do Umbrel. O processador precisa ter AVX2,
como o i5-12450H do servidor.

O Norton deste PC inspeciona o HTTPS, e os contêineres não confiam no
certificado dele: o `npm ci` falha com `UNABLE_TO_VERIFY_LEAF_SIGNATURE`. Para
montar assim, exporte a raiz "Norton Web/Mail Shield Root" do Windows para um
`.pem` e acrescente ao comando `--secret id=extra_ca,src=<arquivo.pem>`. Ela só
vale durante os downloads e não fica na imagem.

## Enviar a imagem para o Umbrel

O usuário `umbrel` não pode usar o Docker do servidor, então a imagem vai por
um túnel SSH até o registro. O túnel roda dentro do Docker deste PC (rede
`host`), porque o Docker Desktop não enxerga uma porta aberta no Windows.

```powershell
docker run -d --name clips-tunel --network host -v "$HOME/.ssh/umbrel_claude:/k:ro" -v "$HOME/.ssh/known_hosts:/kh:ro" alpine:3.22 sh -c "apk add -q --no-cache openssh-client && cp /k /tmp/k && chmod 600 /tmp/k && exec ssh -N -i /tmp/k -o UserKnownHostsFile=/kh -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -L 127.0.0.1:5000:127.0.0.1:5000 umbrel@192.168.0.220"
```

```powershell
docker tag clipforge-umbrel:1.4.0 localhost:5000/clipforge:1.4.0
```

```powershell
docker push localhost:5000/clipforge:1.4.0
```

```powershell
docker rm -f clips-tunel
```

Confira o endereço do Umbrel antes: ele já mudou entre .219 e .220. O
`docker push` mostra o digest que vai no `docker-compose.yml`.

## Instalar

1. Esta pasta segue o formato de loja da comunidade. O id `juntos-clips` usa o
   prefixo da loja `juntos`, que já existe: copie só a pasta `juntos-clips`
   para o repositório dela e publique.
2. No Umbrel, atualize a loja e instale o **ClipForge**, que usa a porta 8794.
   Antes, confirme que nenhum app instalado usa essa porta.
3. Abra o app pela tela do Umbrel e entre com o login do Umbrel. O ClipForge
   não pede outro login (`SINGLE_USER`), então deixe o login do Umbrel ligado
   e não libere essa porta no roteador.
4. Em Settings, confira se aparecem Ollama, whisper local e yt-dlp. Processe um
   vídeo curto antes de enviar um longo e teste também o envio de um arquivo
   grande: não testei o proxy do Umbrel com uploads.

## Atualizar

Monte e envie a imagem com uma versão nova, como acima. Atualize a linha
`image:` (versão e digest) no `docker-compose.yml` e `version` no
`umbrel-app.yml`, depois publique a loja. Os dados ficam em `data/` e
continuam lá. Se uma mudança no banco apagar dados, o app não inicia e mostra o
motivo no log (`DB_ACCEPT_DATA_LOSS=false`). Faça um backup antes de resolver
isso. Se um site parar de funcionar nos downloads, atualize a versão do yt-dlp
no `Dockerfile` e monte uma imagem nova.

Versões antigas continuam no registro. Para liberar espaço, apague-as pela API
do registro e rode a limpeza dele (`registry garbage-collect`).

Desinstalar o app apaga os vídeos, os clipes e o banco.
