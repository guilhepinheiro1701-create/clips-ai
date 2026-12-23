/** How ClipForge itself works, for "where do I...". */
const notes = `
# ClipForge
## O que o ClipForge faz | clipforge app funciona como usar o que faz ajuda tutorial | app
Entra um vídeo longo (arquivo, link ou live), sai clipe vertical pronto: transcreve, escolhe momentos, enquadra, legenda, renderiza, manda para a Revisão e posta no YouTube, TikTok, Instagram e Facebook. Tudo roda no servidor do dono.
## Criar projeto | criar projeto novo link enviar video subir importar | app
Botão + (Novo projeto): Arquivo, Link ou Live. Escolha quantos clipes, duração e formato. O processamento anda em etapas e o aviso chega quando termina. Um vídeo longo pode levar bastante tempo, porque roda um por vez.
## Editor | editor editar clipe cortar legenda camada texto layout abrir | app
Abra o clipe. À esquerda ficam a prévia e a linha do tempo; à direita, as abas Texto, Falas, Legenda, Quadro, Camadas, Som e Nota. Salve e depois Renderizar. "Desfazer" volta passos.
## Revisão | revisao aprovar corrigir pedir ajuste pendente | app
Clipes prontos esperam em Revisão. Dá para postar, agendar, aprovar sem postar ou pedir correção, com respostas rápidas. No celular é só arrastar o card para pular.
## Agenda e postagem | agenda agendar post horario fila postar rede | app
Agenda mostra o calendário; Postar mostra a fila, o que saiu e o que falhou. Cada vídeo vai uma vez por rede. Post que falhou pode ser reagendado.
## Métricas no app | metricas tela views producao painel | app
Métricas > Views mostra total, por dia, por canal e os mais vistos. Produção mostra quanto foi feito.
## Aprendizado e seu gosto | aprendizado preset exemplos ensinar ia gosto neuronios | app
Em Aprendizado o dono dá exemplos do que quer e do que não quer, e a IA que escolhe clipes ajusta os pesos. Renderizar, apagar e cortar também ensinam. "Seu gosto" fica em Ajustes.
## Ajustes importantes | ajustes configuracoes redes conta ia claude avisos notificacoes | app
Redes sociais: conectar contas e liberar métricas. IA: qual modelo escolhe os clipes. Claude: endereço e token do MCP, e a rotina que o Lumi aciona. Avisos no celular: o que chega. Cookies do YouTube: quando um link é recusado.
## O que o Lumi pode fazer | lumi voce pode fazer capacidade ajuda quem e | app
Ler todos os números, explicar, comparar, desenhar gráficos e tabelas na conversa, criar projetos, clipes e correções simples, mexer em favoritos, metas e aprendizado, e mandar pedidos ao Claude. Para postar, agendar, mudar ou apagar, mostra um cartão e só age depois do toque do dono. Roda no próprio servidor, sem mandar a conversa para fora, a não ser o pedido que o dono manda ao Claude.
## Quando pedir ao Claude | claude pedir mandar tarefa dificil editar varios videos produzir | app
O Claude é melhor para produzir em quantidade e editar a fundo: escolher cortes lendo a transcrição toda, achar lances na internet, montar camadas, corrigir várias notas da revisão. O Lumi escreve o pedido, o dono confirma, e a resposta do Claude volta para a conversa. O que fica pronto aparece em Revisão.
## Vídeo do YouTube recusado | youtube link recusado bloqueado cookies erro baixar | app
Se o link pede para provar que não é robô, salve os cookies em Ajustes > Cookies do YouTube. Se for vídeo privado, com idade restrita ou só para membros, não baixa.
## Render ou processamento lento | lento demora travado render processando placa gpu | app
O servidor faz uma coisa por vez e a placa é pequena (4 GB), dividida entre transcrição, render e IA. Enquanto ela trabalha num vídeo, o Lumi responde mais devagar.
`;
export default notes;
