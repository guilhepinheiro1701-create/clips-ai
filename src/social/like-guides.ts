/**
 * How to get an account liking, network by network, shown in Settings,
 * Curtidas on the site and on the phone (so in the owner's language). Menu
 * names are from guides found in December 2026 (the networks' own help pages
 * could not be opened from here); when one is renamed, change it here.
 */
import type { Platform } from './types';

export interface GuidePart { title: string; steps: string[]; link?: { label: string; href: string } }
export interface LikeGuide { needs: string; parts: GuidePart[]; trouble: Array<{ when: string; do: string }> }

const PASTE = 'A página vai parar em um endereço que não carrega. É assim mesmo: copie o endereço inteiro da barra do navegador, volte aqui, cole e toque em Concluir.';
const TEST = 'Toque em “Testar no último post”. Se aparecer “Curtiu”, está pronto: daqui em diante ela curte sozinha.';
const META_APPS = 'https://developers.facebook.com/apps';

export const LIKE_GUIDES: Partial<Record<Platform, LikeGuide>> = {
  youtube: {
    needs: 'Qualquer conta Google sua que tenha um canal no YouTube. O canal pode estar vazio.',
    parts: [
      {
        title: 'A conta que posta',
        steps: [
          'Ligue a chave ao lado da conta que posta.',
          'Se aparecer “Falta sua permissão”, toque em Conectar de novo e escolha essa mesma conta.',
          'Na lista de permissões do Google, deixe tudo marcado, principalmente a de gerenciar o YouTube.',
          PASTE,
          TEST,
        ],
      },
      {
        title: 'Criar um canal, se a outra conta não tiver',
        steps: [
          'Abra o youtube.com com a outra conta Google.',
          'Toque na foto do perfil e em Configurações. Na parte Conta, abra “Adicionar ou gerenciar canais”.',
          'Toque em Criar um canal, escolha um nome e confirme.',
        ],
        link: { label: 'Ajuda do YouTube', href: 'https://support.google.com/youtube/answer/1646861?hl=pt-BR' },
      },
      {
        title: 'Adicionar a outra conta',
        steps: [
          'Toque em Adicionar outra conta. O Google abre em outra aba.',
          'Escolha a outra conta. Se ela tiver mais de um canal, escolha o canal que vai curtir.',
          'Se aparecer “O Google não verificou este app”, toque em Avançado e em continuar. O app é o seu.',
          'Deixe as permissões marcadas e confirme.',
          PASTE,
          TEST,
        ],
      },
    ],
    trouble: [
      { when: 'O vídeo mostra menos curtidas do que contas ligadas', do: 'O YouTube decide quais curtidas entram no número público. Várias contas da mesma pessoa curtindo os mesmos vídeos costumam ficar de fora, e insistir pode contar como engajamento falso. Deixe só a conta que posta.' },
      { when: 'O Google diz “acesso bloqueado” ou “acesso negado”', do: 'Seu app está em modo de teste. No Google Cloud, abra Google Auth Platform › Público-alvo e toque em Publicar app, ou adicione o e-mail da outra conta em Usuários de teste.' },
      { when: 'Parou de curtir depois de 7 dias', do: 'É o limite do modo de teste. Publique o app em Google Auth Platform › Público-alvo e conecte a conta de novo.' },
      { when: 'Diz que essa é a conta que posta', do: 'O Google entrou com a conta de sempre. Adicione de novo e escolha a outra na lista.' },
    ],
  },
  instagram: {
    needs: 'Uma conta profissional (Criador de conteúdo ou Empresa) ligada a uma Página do Facebook só dela. É regra da Meta: conta pessoal não curte por app. Tudo é de graça.',
    parts: [
      {
        title: 'Dar a permissão ao seu app, uma vez só',
        steps: [
          'Abra o seu app no Meta for Developers e vá em Casos de uso.',
          'No caso de uso do Instagram, abra Personalizar e, em Permissões, adicione instagram_manage_engagement.',
          'Aqui, ligue a chave da conta que posta, toque em Conectar de novo e aceite tudo.',
          PASTE,
          TEST,
        ],
        link: { label: 'Meta for Developers', href: META_APPS },
      },
      {
        title: 'Deixar a outra conta profissional',
        steps: [
          'No app do Instagram, entre com a outra conta e abra o perfil.',
          'Toque no menu ☰ e em “Tipo de conta e ferramentas”.',
          'Toque em “Mudar para conta profissional” e escolha Criador de conteúdo.',
          'Escolha uma categoria e pule o que for opcional. O perfil precisa ficar público.',
        ],
      },
      {
        title: 'Ligar a outra conta a uma Página',
        steps: [
          'Ainda com a outra conta, abra o perfil e toque em Editar perfil.',
          'Em “Informações comerciais públicas”, toque em Página.',
          'Entre com o seu Facebook, o mesmo que você usa para conectar o ClipForge.',
          'Escolha uma Página que não esteja ligada a outro Instagram, ou crie uma ali mesmo. Ela pode ficar vazia.',
        ],
      },
      {
        title: 'Adicionar a outra conta',
        steps: [
          'Toque em Adicionar outra conta. A Meta abre em outra aba.',
          'Se ela lembrar da conexão antiga, toque em editar as configurações em vez de continuar direto.',
          'Deixe marcadas as contas de antes e marque também a nova, tanto no Instagram quanto nas Páginas.',
          PASTE,
          TEST,
        ],
      },
    ],
    trouble: [
      { when: 'Diz que todas as contas já estão aqui', do: 'A conta nova não foi marcada. Adicione de novo, edite as configurações e marque ela e a Página dela.' },
      { when: 'A conta nova não aparece na lista da Meta', do: 'Ou ela ainda é pessoal, ou não está ligada a uma Página, ou o seu Facebook não tem controle total dessa Página.' },
      { when: 'A Meta recusa o login por permissão inválida', do: 'Falta adicionar instagram_manage_engagement ao seu app. Até lá, desligue a chave para conseguir conectar.' },
    ],
  },
  facebook: {
    needs: 'Outra Página sua. A Meta não deixa perfil pessoal curtir por app, só Páginas. Tudo é de graça.',
    parts: [
      {
        title: 'Dar a permissão ao seu app, uma vez só',
        steps: [
          'Abra o seu app no Meta for Developers e vá em Casos de uso.',
          'No caso de uso de gerenciar Páginas, abra Personalizar e, em Permissões, adicione pages_manage_engagement.',
          'Aqui, ligue a chave da Página que posta, toque em Conectar de novo e aceite tudo.',
          PASTE,
          TEST,
        ],
        link: { label: 'Meta for Developers', href: META_APPS },
      },
      {
        title: 'Criar outra Página, se você não tiver',
        steps: [
          'Entre no Facebook com o seu perfil, o mesmo que administra a Página que posta.',
          'Abra a criação de Páginas pelo link abaixo ou por Criar › Página.',
          'Dê um nome, escolha uma categoria e toque em Criar Página. O resto é opcional.',
        ],
        link: { label: 'Criar uma Página', href: 'https://www.facebook.com/pages/create' },
      },
      {
        title: 'Adicionar a outra Página',
        steps: [
          'Toque em Adicionar outra conta. A Meta abre em outra aba.',
          'Se ela lembrar da conexão antiga, toque em editar as configurações em vez de continuar direto.',
          'Deixe marcadas as Páginas de antes e marque também a nova.',
          PASTE,
          TEST,
        ],
      },
    ],
    trouble: [
      { when: 'Diz que todas as contas já estão aqui', do: 'A Página nova não foi marcada. Adicione de novo, edite as configurações e marque ela.' },
      { when: 'A Página nova não aparece na lista da Meta', do: 'O perfil que entrou não tem controle total dela. Entre com o perfil que criou a Página.' },
      { when: 'A Meta recusa o login por permissão inválida', do: 'Falta adicionar pages_manage_engagement ao seu app. Até lá, desligue a chave para conseguir conectar.' },
    ],
  },
};
