<p align="center">
  <img src="./assets/LumeLogo.png" alt="Lume Logo" width="640"/>
</p>

<p align="center">
  <b>Seu workspace colaborativo, gratuito e open source</b><br/>
  Uma alternativa open source ao Notion para organizar páginas, projetos, tarefas, documentos e equipe. Sem assinatura, sem billing e com seus dados no seu controle.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-Released-green"/>
  <img src="https://img.shields.io/badge/license-MIT-green"/>
  <img src="https://img.shields.io/badge/web%20%7C%20desktop%20%7C%20mobile-online-blue"/>
</p>

## O que é o Lume?

O **Lume** é um aplicativo de workspace feito para ser uma alternativa gratuita e open source ao Notion. Ele reúne, em um só lugar:

- **Páginas e documentos** com editor visual simples, títulos, listas, tarefas, tabelas, imagens e código.
- **Organização em bancos de dados** com visões de tabela, quadro kanban, calendário, lista, galeria e formulários.
- **Projetos e tarefas** com prazos, responsáveis, propriedades personalizadas e acompanhamento.
- **Colaboração em tempo real** com outras pessoas, comentários, menções e edição offline.
- **E-mail integrado (Lume Mail)** para ler, escrever, organizar pastas e buscar mensagens no workspace.
- **IA opcional** para ajudar na escrita e nos estudos, usando a API que você mesmo configurar.
- **Acesso em qualquer lugar** pelo navegador, como aplicativo de computador ou no celular.

O Lume é um projeto independente, sem afiliação com o Notion. A licença é **MIT** e não existe plano pago, assinatura, faturamento ou limite comercial.

## Prints

| Editor de páginas                             | Bancos de dados                                   | Tema e componentes                                    |
| --------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| ![Editor](./docs/screenshots/editor-dark.png) | ![Database](./docs/screenshots/database-dark.png) | ![Styleguide](./docs/screenshots/styleguide-dark.png) |

Veja mais imagens em [`docs/screenshots/index.html`](./docs/screenshots/index.html).

## Como começar

### Usar pelo navegador

Acesse **https://lume-workspace.vercel.app** e crie sua conta gratuitamente.

> O site na Vercel mostra a interface do Lume. Para salvar seus dados em produção, conecte a API ao seu banco PostgreSQL seguindo [`docs/VERCEL.md`](./docs/VERCEL.md) ou use uma das opções abaixo no seu computador/servidor.

### Rodar no seu computador com Docker

Se você tem Docker instalado, é só copiar e colar:

```bash
git clone https://github.com/bryanrafaelbueno/Lume
cd Lume
cp .env.example .env
docker compose up --build
```

Depois abra **http://localhost:8080**, clique em **Criar uma conta gratuita** e comece a usar.

### Rodar localmente para desenvolvimento

```bash
git clone https://github.com/bryanrafaelbueno/Lume
cd Lume
pnpm install --allow-build=esbuild
pnpm db:migrate
pnpm db:seed
pnpm dev       # API em http://localhost:8787
pnpm dev:web   # site em http://localhost:5173
```

O comando `pnpm db:seed` mostra no terminal o usuário e a senha gerados para você entrar. Você também pode criar sua própria conta na tela de cadastro.

## O que você pode fazer no Lume

### Para o dia a dia

- Criar páginas e subpáginas para notas, documentação, estudos e planejamento.
- Montar listas de tarefas com caixas de seleção, prazos e responsáveis.
- Organizar projetos em tabelas, quadros kanban, calendários e linhas do tempo.
- Criar formulários para receber respostas de outras pessoas.
- Pesquisar rapidamente em todo o workspace com `Ctrl + K`.
- Usar no modo escuro, claro ou alto contraste.

### Com outras pessoas

- Convidar membros, administradores e convidados para cada workspace.
- Editar a mesma página ao mesmo tempo e ver quem está presente.
- Comentar, responder, mencionar pessoas e acompanhar o histórico de versões.
- Compartilhar uma página por link público quando quiser.
- Continuar editando mesmo sem internet; as alterações são sincronizadas depois.

### Lume Mail

- Conectar contas Gmail, Microsoft 365 ou IMAP.
- Ler mensagens na caixa de entrada, enviar e-mails e salvar rascunhos.
- Buscar por assunto, remetente ou conteúdo.
- Marcar com estrela, arquivar, excluir e restaurar mensagens.

### IA opcional

A IA não vem ligada por padrão e não é gratuita nem ilimitada. Se você quiser usar os recursos de IA, configure sua própria chave de API (OpenAI, Anthropic ou Ollama) em **Configurações - IA (opcional)**. O custo do provedor escolhido é de sua responsabilidade e a chave fica criptografada no servidor.

## Perguntas frequentes

**O Lume é realmente gratuito?**
Sim. O código é open source sob licença MIT. Não há planos pagos, assinatura, billing ou cobrança da plataforma.

**Onde ficam meus dados?**
Quando você roda o Lume no seu computador ou servidor, os dados ficam no seu PostgreSQL. Você controla backup, acesso e hospedagem.

**Preciso de IA para usar o Lume?**
Não. O Lume funciona normalmente sem IA. A IA é um recurso opcional que usa a API configurada por você.

**Funciona no celular e no computador?**
Sim. O Lume funciona no navegador como PWA instalável, tem aplicativo desktop Electron e build mobile com Capacitor.

**Consigo usar offline?**
Sim. O editor mantém uma fila local e sincroniza as alterações quando a conexão volta.

**O Lume é uma cópia do Notion?**
Não. É uma implementação independente, feita do zero, com identidade visual própria (Lume Design System) e sem afiliação com o Notion.

**Posso hospedar no meu servidor?**
Sim. Você pode usar Docker Compose ou PostgreSQL próprio. Veja [`docs/RUNBOOK.md`](./docs/RUNBOOK.md).

## Para desenvolvedores

O guia técnico completo está em [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md). Lá estão arquitetura, comandos, testes, API, variáveis de ambiente e opções de deploy.

Documentação útil:

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md): visão técnica da arquitetura
- [`api/openapi.yaml`](./api/openapi.yaml): API pública
- [`docs/RUNBOOK.md`](./docs/RUNBOOK.md): operação e manutenção
- [`docs/CONFORMANCE_REPORT.md`](./docs/CONFORMANCE_REPORT.md): conformidade e verificação
- [`docs/VERCEL.md`](./docs/VERCEL.md): publicação web na Vercel

## Licença

MIT. Lume é um projeto open source, sem billing e sem recursos pagos.
