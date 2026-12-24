/** How ClipForge itself works, for "where do I...". */
const notes = `
# ClipForge
## O que o ClipForge faz | clipforge app funciona como usar o que faz ajuda tutorial | app
Entra um vídeo longo (arquivo, link ou live), sai clipe vertical pronto: transcreve, escolhe momentos, enquadra, legenda, renderiza, manda para a Revisão e posta no YouTube, TikTok, Instagram e Facebook. Tudo roda no seu servidor.
## Criar projeto | criar projeto novo link enviar video subir importar | app
Botão + (Novo projeto): Arquivo, Link ou Live. Escolha quantos clipes, duração e formato. O processamento anda em etapas e o aviso chega quando termina. Um vídeo longo pode levar bastante tempo, porque roda um por vez.
## Editor | editor editar clipe cortar legenda camada texto layout abrir | app
Abra o clipe. À esquerda ficam a prévia e a linha do tempo; à direita, as abas Texto, Falas, Legenda, Quadro, Camadas, Som e Nota. Salve e depois Renderizar. "Desfazer" volta passos.
## Revisão | revisao aprovar corrigir pedir ajuste pendente | app
Clipes prontos esperam em Revisão. Dá para postar, agendar, aprovar sem postar ou pedir correção, com respostas rápidas. No celular é só arrastar o card para pular.
## Agenda e postagem | agenda agendar post horario fila postar rede | app
Agenda mostra o calendário; Postar mostra a fila, o que saiu e o que falhou. Cada vídeo vai uma vez por rede. Post que falhou pode ser reagendado.
## Como postar ou agendar um clipe | como postar publicar agendar clipe video app tiktok youtube instagram facebook passo | app
1. Abra o clipe, em Revisão ou em Projetos. 2. Se ainda não foi renderizado, toque em Renderizar e espere. 3. Toque em Postar este clipe. 4. Escolha as redes e confira título, legenda e hashtags. 5. Escolha Agora ou Agendar, com dia e hora, e confirme. No TikTok, enquanto o app não é aprovado por eles, o vídeo chega na caixa de entrada do TikTok e você termina lá. O Lumi também pode preparar o post: basta você dizer qual clipe e tocar em confirmar.
## Conectar uma rede social | conectar conta rede social tiktok youtube instagram facebook login ligar | app
Em Configurações, Redes sociais, escolha a rede e toque em Conectar. O login é no site da própria rede. Se aparecer "Conectar de novo", a permissão venceu: repita. Em Configurações, Curtidas, dá para ligar as curtidas da própria conta e adicionar até três outras contas suas por rede. Elas curtem 2 minutos depois do post (o TikTok não permite).
## Widgets, Now Bar e modo descanso | widget tela inicial now bar notificacao ao vivo descanso deitado paisagem celular | app
Só no app do celular, em Configurações. Widgets: 22 cartões para a tela inicial, toque em Adicionar. Ao vivo e Now Bar: notificação com contagem do próximo post, views por rede e outras, desligada até você ligar. Modo descanso: com o celular deitado e parado por um minuto, os cartões passam sozinhos.
## Métricas no app | metricas tela views producao painel | app
Métricas > Views mostra total, por dia, por canal e os mais vistos. Produção mostra quanto foi feito.
## Aprendizado e seu gosto | aprendizado preset exemplos ensinar ia gosto neuronios | app
Em Aprendizado você dá exemplos do que quer e do que não quer, e a IA que escolhe clipes ajusta os pesos. Renderizar, apagar e cortar também ensinam. "Seu gosto" fica em Ajustes.
## Ajustes importantes | ajustes configuracoes redes conta ia claude avisos notificacoes | app
Redes sociais: conectar contas e liberar métricas. Curtidas: contas que curtem os seus posts sozinhas. IA: qual modelo escolhe os clipes. Claude: endereço e token do MCP, e a rotina que o Lumi aciona. Avisos no celular: o que chega. Cookies do YouTube: quando um link é recusado.
## O que o Lumi pode fazer | lumi voce pode fazer capacidade ajuda quem e | app
Ler todos os números, explicar, comparar, desenhar gráficos e tabelas na conversa, criar projetos, clipes e correções simples, mexer em favoritos, metas e aprendizado, e mandar pedidos ao Claude. Para postar, agendar, mudar ou apagar, mostra um cartão e só age depois do seu toque. Roda no próprio servidor, sem mandar a conversa para fora, a não ser o pedido que você manda ao Claude.
## Quando pedir ao Claude | claude pedir mandar tarefa dificil editar varios videos produzir | app
O Claude é melhor para produzir em quantidade e editar a fundo: escolher cortes lendo a transcrição toda, achar lances na internet, montar camadas, corrigir várias notas da revisão. O Lumi escreve o pedido, você confirma, e a resposta do Claude volta para a conversa. O que fica pronto aparece em Revisão.
## Vídeo do YouTube recusado | youtube link recusado bloqueado cookies erro baixar | app
Se o link pede para provar que não é robô, salve os cookies em Ajustes > Cookies do YouTube. Se for vídeo privado, com idade restrita ou só para membros, não baixa.
## Render ou processamento lento | lento demora travado render processando placa gpu | app
O servidor faz uma coisa por vez e a placa é pequena (4 GB), dividida entre transcrição, render e IA. Enquanto ela trabalha num vídeo, o Lumi responde mais devagar.
## Modos de postagem | modo postagem regrado sem leis manual automatico sozinho aprovado | app
Ficam em Ajustes > Modos. Manual: nada sai sozinho. Regrado: o clipe aprovado na Revisão ganha o próximo horário livre em cada rede. Sem leis: todo clipe pronto entra na fila, aprovado ou não; só fica de fora o que você mandou corrigir, arquivou ou cancelou. Dá para escolher horários, redes e, no Sem leis, uma nota mínima. O aviso chega antes, e voltar ao Manual tira da fila o que o modo agendou.
## Mapa de horários | mapa horario calor melhor hora dia semana heatmap | app
Mostra dia da semana por faixa de horário, comparando cada vídeo com o normal da própria rede: 1 é normal, 2 é o dobro. Célula com menos de 5 vídeos é pista. É melhor que tabela da internet porque usa os seus vídeos.
## Como o Lumi aprende | lumi aprender corrigir licao ensinar errado memoria esquecer | app
Quando você corrige ou diz como prefere ("nunca use emoji", "tá errado, é assim"), a regra vira uma lição, entra em todas as conversas e aparece em O que o Lumi sabe, onde pode ser apagada. Uma vez por dia ele também estuda os números do canal e atualiza as próprias lições.
## Cartões do Lumi | cartao grafico desenhar canvas tabela galeria pizza comparar copiar | app
O Lumi pode mostrar números, linha, barras, pizza, tabela, lista, galeria de vídeos, ranking com fotos, mapa de horários, calendário, plano com tarefas, comparação de dois lados, prós e contras, textos prontos para copiar, metas, confirmação e pedido ao Claude.
`;
export default notes;
