# 📖 Guia de Uso — ChatSum

---

## 📋 Índice

1. [Visão Geral do Popup](#-visão-geral-do-popup)
2. [Gerar um Resumo](#-gerar-um-resumo)
3. [Aba Histórico](#-aba-histórico)
4. [Seletor de IA](#-seletor-de-ia)
5. [Resumo de Ligações (áudio)](#️-resumo-de-ligações-áudio)
6. [Modos de Resumo](#-modos-de-resumo)
7. [Prompts Personalizados](#-prompts-personalizados)
8. [Configurações](#configuracoes)
9. [Dicas de Uso](#-dicas-de-uso)

---

## 🖼️ Visão Geral do Popup

<p align="left"> <img src="docs/images/configuracao/extensao.png" width="500"> </p>

---

## 🚀 Gerar um Resumo

### Passo a passo

**1.** Abra um ticket no Movidesk e deixe a conversa carregada na tela.

**2.** Clique no ícone 📋 do ChatSum na barra do Chrome.

**3.** Escolha o **Modo de Resumo** e o **Provedor de IA** desejados.

**4.** Clique em **"🔍 Capturar e Resumir"**.

**5.** Aguarde. O status mostrará o progresso:
```
⏳ Capturando chat...
⏳ Chat capturado! Enviando para IA...
✅ Resumo gerado com sucesso via Gemini!
```

**6.** Com o resumo na tela, clique em **"📋 Copiar com Formatação"** e cole no seu sistema de chamados — ou, se a opção **Colar Automaticamente** estiver ativada (veja [Configurações](#-configurações)), o resumo (incluindo imagens do chat) já é inserido diretamente no campo de documentação do ticket, sem precisar copiar e colar manualmente.

### O que acontece durante a captura

- A extensão clica automaticamente em todos os botões **"Carregar mais"** do chat (aguardando 3 segundos por clique)
- Captura o número do ticket e a razão social do cliente automaticamente
- Envia o chat para o servidor de IA
- Salva o resultado no **Histórico** automaticamente

### Se o popup for fechado durante o processamento

Não há problema. Na próxima vez que abrir a extensão, ela detectará que há um processamento em andamento e tentará recuperar o resumo do servidor automaticamente após 5 segundos.

---

## 📜 Aba Histórico

O histórico salva automaticamente os **últimos 20 resumos** gerados (de chats **e de ligações**), persistindo entre sessões mesmo após fechar o Chrome.

### Como usar

1. Clique na aba **📜 Histórico** no topo do popup
2. Use os botões **◀ ▶** para navegar entre os resumos
3. O índice **"1 / 5"** mostra qual resumo está sendo exibido (1 = mais recente)

### Informações exibidas por resumo

| Campo | Descrição |
|---|---|
| 🏢 Razão Social | Nome do cliente (extraído automaticamente) |
| 🎫 Ticket | Número do ticket (extraído automaticamente) |
| 🤖 IA | Provedor de IA que gerou o resumo |
| 🕒 Hora | Data e hora da geração |
<p align="left"> <img src="docs/images/configuracao/extensao-historico.png" width="500"> </p>

### Editar razão social ou ticket

Se a extração automática pegou dados incorretos, clique diretamente no campo — uma caixa de edição será aberta para corrigir.

Os resumos de **ligações** aparecem como **📞 Ligação (telefone)**, com a data e a hora da ligação, e o campo do ticket vazio: clique nele para informar o número.

### Links de artigos nos resumos de chat

Links de artigos da base de conhecimento (`/kb/` em `atendimento.linearsistemas.com.br` ou `linearsistemas.movidesk.com`) que o técnico enviou no chat entram no resumo, sem os parâmetros depois do `?`. O servidor **confere todo link do resumo contra o chat**: se a IA escrever um link que não foi enviado no chat, ele é removido (melhor sem link do que com link errado).

### Copiar resumo do histórico

Clique em **"📋 Copiar Resumo"** para copiar o conteúdo do item que está sendo visualizado.

---

## 🤖 Seletor de IA

O seletor de IA fica no topo do popup ao lado do modo de resumo.

| Opção | Provedor | Característica |
|---|---|---|
| ✨ Gemini | Google | Padrão, boa qualidade. Permite escolher o modelo: **2.5 Flash** (padrão) ou **3.5 Flash-Lite** |
| ⚡ Groq | Groq | Muito rápido |
| 🧠 GPT | OpenAI | Alta qualidade, pago |

### Fallback automático

Se o modelo selecionado estiver indisponível (cota diária esgotada, erro 503 ou timeout), o sistema tenta automaticamente o próximo, nesta ordem: **Gemini 2.5 → Gemini 3.5 Flash-Lite → Groq → OpenAI** (começando pelo modelo que você escolheu). O aviso mostra o modelo usado:

```
⚠️ Resumo gerado via Gemini 3.5 Lite (fallback — Gemini 2.5 indisponível)
```

### Limites de quota (plano gratuito)

| Provedor / modelo | Limite |
|---|---|
| Gemini 2.5 Flash | ~20 requisições/dia |
| Gemini 3.5 Flash (só áudio) | ~20 requisições/dia (valor assumido; o Google não publica, confira no AI Studio) |
| Gemini 3.5 Flash-Lite | ~500 requisições/dia |
| Groq | 1 resumo por minuto (o popup mostra uma contagem regressiva) |
| OpenAI | Conforme créditos |

---

## 🎙️ Resumo de Ligações (áudio)

Para atendimentos por telefone gravados. O áudio é transcrito e resumido pelo Gemini com o mesmo formato 🔴🟡🟢 dos chats. É independente do resumo de chat: as configurações, o prompt e a página são separados.

### Configurar (uma vez)

Clique em ⚙️ → aba **🎙️ Áudio** (ou em **⚙️ Configurações de áudio** na própria página de áudios):

| Opção | O que faz |
|---|---|
| **📁 Pasta de gravações** | Pasta onde o telefone grava as ligações (escolha uma vez). O Chrome pode pedir um clique em "Permitir acesso" quando for reaberto. |
| **📞 Empresa do cliente (histórico do MicroSIP)** | Opcional. Escolha o arquivo `call_log.db` do MicroSIP para a empresa aparecer nas ligações recebidas. Veja [Empresa do cliente](#empresa-do-cliente-histórico-do-microsip). |
| **👥 Unificar ligações do mesmo cliente** | Ligações pendentes, no mesmo dia e com o mesmo telefone, viram um único resumo (padrão: ligado). |
| **📋 Copiar o áudio para a pasta do dia** | Padrão: ligado. Desligado: só o resumo (`.txt`) vai para a pasta do dia. |
| **🗑️ Apagar o áudio original depois de resumir** | Padrão: desligado (o original fica com `[RESUMIDO]` no nome). Pede confirmação; a exclusão **não passa pela Lixeira do Windows**. |
| **✨ Modelo de IA do áudio** | **Gemini 3.5 Flash** (padrão, melhor qualidade, cota de ~20/dia), Gemini 2.5 Flash, 3.5 Flash-Lite ou "Mesmo modelo da aba Geral". Áudio só funciona com Gemini; se a cota do modelo acabar, o próximo assume (3.5 Flash → 2.5 Flash → 3.5 Flash-Lite). |
| **📝 Prompt do áudio** | Padrão do sistema (ligações) ou **personalizado**, independente do prompt dos chats. Ao escolher "Personalizado" o editor já vem com o prompt padrão para você ajustar; **🔄 Restaurar Padrão** volta ao original. |

Clique em **💾 Salvar configurações de áudio**. A página de áudios, se estiver aberta, passa a usar as mudanças sem recarregar. Essas opções **não alteram os resumos de chat**, e as abas Geral e Prompts continuam valendo só para o chat (exceto o modelo, que o áudio pode herdar).

### Abrir

No popup, clique em **🎙️ Áudios**. A página abre em uma aba do Chrome e mostra a pasta e um resumo da configuração.

### Resumir

- A lista mostra os áudios **pendentes** da pasta (os que ainda não têm `[RESUMIDO]` no início do nome), do mais recente para o mais antigo. O filtro **Pendentes de** limita o período (padrão: últimos 7 dias).
- **🔄 Atualizar lista** procura áudios novos na pasta e tira da lista os que já foram resumidos. A página também atualiza sozinha quando você volta para a aba, e mostra o horário da última leitura.
- Use **Resumir** em uma linha, marque várias linhas e clique em **Resumir selecionados**, ou use **Resumir todos**. Os resumos são feitos **um de cada vez**; a página precisa ficar aberta até terminar. **Parar após este** interrompe a fila.
- Acima de **15 resumos** a página pede confirmação.
- Também dá para **arrastar áudios** (de qualquer pasta) para a área pontilhada ou clicar nela para selecionar.
- Os resumos gerados aparecem **um por vez** na parte de baixo, como na aba Histórico: use **◄ ►** para navegar (o **1 / N** é sempre o último gerado e o ► leva aos mais antigos). Se você estiver lendo um resumo antigo quando chegar outro, a tela continua nele. Cada resumo tem o botão **📋 Copiar com formatação** (negrito, como nos chats). Todos também vão para a aba **📜 Histórico** do popup (20 itens, junto com os resumos de chat). **🧹 Limpar lista** tira os resumos da tela; os resumos continuam no `.txt` e no Histórico.

### Empresa do cliente (histórico do MicroSIP)

O nome do arquivo gravado só traz o telefone (`AAAAMMDD-HHMMSS-TELEFONE-incoming|outgoing-SeuNome.mp3`; o último campo é o nome da **sua** conta no MicroSIP). Para mostrar também a razão social, a extensão lê o **histórico de chamadas do MicroSIP**, o mesmo de onde vem o nome que aparece na janela "Chamada recebida".

**Configurar (uma vez):** o MicroSIP guarda o histórico em `%APPDATA%\MicroSIP\call_log.db`, mas o **Chrome não deixa extensões abrirem arquivos dentro de `AppData`** (ele mostra "não foi possível abrir arquivos nesta pasta porque contém arquivos de sistema"). A solução é um **atalho do mesmo arquivo** em `C:\ChatSum` (um *hard link* do Windows: não é uma cópia, sempre mostra o conteúdo atual do histórico; não precisa de administrador e o arquivo original não é alterado). A pasta fica fora do OneDrive de propósito, porque o histórico tem nomes e telefones de clientes.

1. ⚙️ → aba **🎙️ Áudio** → **📞 Empresa do cliente** → **⬇️ Baixar script para criar o atalho**.
2. Execute o arquivo baixado (`chatsum-criar-atalho-historico.bat`, duplo clique). Se o Chrome avisar sobre o tipo de arquivo, escolha **Manter**; se o Windows avisar, **Mais informações → Executar assim mesmo**. O script cria `C:\ChatSum` e o atalho, e mostra `[OK]` ou o erro.
3. Clique em **📞 Escolher call_log.db…**: o caminho `C:\ChatSum\call_log.db` é copiado para a área de transferência. Cole (Ctrl+V) no campo "Nome do arquivo" da janela do Windows e tecle Enter. O Chrome pode pedir um clique em **Permitir leitura** quando for reaberto.

**Se parar de funcionar:** a seção mostra o estado do arquivo e a **data da última chamada** lida (se ela ficar parada em uma data antiga, o atalho pode ter quebrado). Quando o arquivo não puder ser lido, o botão passa a **🔧 Baixar script para recriar o atalho**. Execute-o de novo: ele apaga **só o atalho antigo** (nunca o `call_log.db` do MicroSIP) e cria outro. Isso acontece, por exemplo, se o MicroSIP apagar e recriar o `call_log.db`. O atalho só funciona no mesmo disco do MicroSIP. Na versão portátil do MicroSIP o arquivo fica na pasta do `MicroSIP.exe`: abra o `.bat` no Bloco de Notas e ajuste a linha `set "ORIGEM=..."`.

**O que muda quando a empresa é identificada:**

| Onde | Resultado |
|---|---|
| Lista de áudios | Empresa em destaque, com o telefone logo abaixo |
| Cartão do resumo e `.txt` | A empresa aparece no título, no cabeçalho do `.txt` e como `* Empresa: **NOME**.` no começo do resumo |
| Aba 📜 Histórico | O título passa de `📞 Ligação (telefone)` para `📞 EMPRESA · (telefone)` |
| Cópia do áudio e `.txt` na pasta do dia | `AAAAMMDD-HHMMSS-TELEFONE-incoming-SeuNome - EMPRESA.mp3` (caracteres que o Windows não aceita viram espaço; limite de 60 caracteres) |
| Original na pasta de gravações | **Não é renomeado** além do `[RESUMIDO]` no início |

**Quando a empresa não é identificada, tudo continua como antes** (só o telefone):

- **Ligações feitas:** o MicroSIP só registra o número, sem nome.
- **Ligações sem registro no histórico:** o MicroSIP guarda apenas as últimas ~1.000 chamadas e apaga as mais antigas (no uso atual, cerca de 3 semanas).
- Histórico não configurado, sem permissão de leitura ou arquivo inválido: a página avisa na faixa abaixo da pasta e segue só com o telefone.

> ⏳ **Dados guardados e prazo:** para não perder o nome quando o MicroSIP apagar a chamada antiga, a extensão guarda no navegador deste computador (`chrome.storage.local`, chave `audioEmpresas`) o **telefone, a data/hora da gravação e o nome da empresa** de cada ligação identificada, **por 90 dias**. Passado esse prazo o registro é apagado sozinho. Os nomes são gravados quando a página de áudios é aberta ou atualizada, então **abra a página de áudios pelo menos uma vez a cada poucas semanas** para não perder nomes de ligações novas. Para apagar tudo antes, use **🧹 Apagar nomes guardados** na mesma seção das configurações. O `call_log.db` é só lido, nunca alterado.

**Privacidade:** a empresa fica só neste computador (tela, `.txt`, nome dos arquivos e Histórico do popup). Não é enviada ao servidor nem à IA. Se você compartilhar o `.txt` ou a cópia do áudio, o nome da empresa vai junto no nome do arquivo.

**A IA não escreve a empresa:** o nome dito na ligação costuma ser entendido errado, então o prompt do áudio manda a IA usar "o cliente". O nome correto vem só do histórico do MicroSIP: quando a empresa é identificada, a extensão acrescenta `* Empresa: **NOME**.` logo abaixo de **🔴 PROBLEMA RELATADO** (no resumo da tela, no `.txt`, no Histórico e ao copiar). **Quando não há empresa no histórico (ligações feitas, sem registro ou histórico não configurado), nenhuma linha de empresa é acrescentada.** A IA não recebe o nome da empresa.

### Mesmo cliente no mesmo dia

Com **Unificar ligações do mesmo cliente** ligado, ligações **pendentes** com o **mesmo telefone no mesmo dia** viram uma linha e geram **um único resumo**, em ordem cronológica. Ligações já marcadas como `[RESUMIDO]` não entram.

### O que acontece com os arquivos

Para cada resumo gerado:

| Resultado | Onde |
|---|---|
| Resumo em `.txt` (mesmo nome do áudio; unificados: nome do 1º áudio + `_unificado`; com a empresa identificada, ` - EMPRESA` antes da extensão) | `Pasta\AAAA-MM-DD\` |
| Cópia do áudio (com ` - EMPRESA` no nome quando a empresa foi identificada) | `Pasta\AAAA-MM-DD\` (se **Copiar o áudio** estiver ligado) |
| Original | Renomeado com `[RESUMIDO] ` no início, ou apagado se **Apagar o áudio original** estiver ligado |

- **🗑️ Apagar áudios já resumidos:** apaga os originais marcados `[RESUMIDO]`. O botão informa quantos têm cópia conferida na pasta do dia.
- Com a cópia desligada e **Apagar original** ligado, só o `.txt` fica salvo; as configurações pedem confirmação porque o áudio é perdido.
- A cópia só é considerada boa depois de conferir o tamanho; o original nunca é apagado antes disso.

### Limites e observações

- Formatos: mp3, wav, aac, ogg, flac, aiff. Tamanho máximo padrão: 100 MB por arquivo (`AUDIO_MAX_MB`); até 10 áudios por resumo unificado.
- O **telefone** do cliente fica só no seu computador (nome do arquivo e `.txt`); ele **não é enviado** ao servidor nem ao Gemini. O **áudio**, porém, é enviado ao Google para ser transcrito.
- O resumo cobre **somente o que foi dito na ligação**. Ações feitas fora dela (acesso remoto, atualizações, testes) não entram: revise e complemente antes de documentar.
- Se a cota diária do modelo escolhido acabar, o outro Gemini assume. Se for o limite por minuto, a página espera e tenta de novo sozinha (até 3 vezes). Se os dois modelos esgotarem, a fila para.
- Cada resumo de áudio conta como 1 requisição no contador do modelo que o gerou.

---

## 🎯 Modos de Resumo

### Último Técnico (padrão)

Resume **apenas as ações do técnico que está logado**, ignorando outros técnicos.

**Use quando:** documentar o seu atendimento no ticket.

**Exemplo de saída:**
```
🔴 PROBLEMA RELATADO:
* Cliente relatou erro ao emitir NFC-e no PDV 03.
* Mensagem de erro: "Rejeição 252 - Documento duplicado".

🟡 ANÁLISE TÉCNICA:
* Acessei o servidor via acesso remoto e verifiquei os XML pendentes.
* Identifiquei divergências nos registros do PDV 03.

🟢 SOLUÇÃO APRESENTADA:
* Recriei os XML faltantes no PDV 03.
* Abri os supervisores de venda e consulta no servidor.
* Cliente confirmou o funcionamento.
* Ticket Finalizado.
```

### Completo

Resume **todos os técnicos** que participaram do atendimento.

**Use quando:** fazer handover para outro técnico ou documentar atendimentos em equipe.

---

## 📝 Prompts Personalizados

### Acessar o editor

1. Clique em ⚙️ → aba **Prompts**
2. No dropdown, selecione **"Personalizado"**
3. O editor será exibido

### Contador de caracteres

O editor mostra em tempo real quantos caracteres o prompt tem:

```
3.950 / 10.000 caracteres
💡 Quanto maior o prompt, maior o tempo de geração do resumo.
```

- **Normal:** contador cinza
- **⚠️ Aviso (85%):** contador laranja — `⚠️ 1.500 restantes`
- **🚫 Limite (100%):** contador vermelho — `⛔ 22 acima do limite!`

### Variável obrigatória

Use `{ultimo_tecnico}` no prompt para indicar onde o nome do técnico deve ser inserido:

```
Resuma o atendimento de {ultimo_tecnico} usando APENAS suas mensagens.
```

### Validar e salvar

1. Clique em **"✓ Validar"** para verificar o prompt
2. Se aparecer **"✅ Prompt válido!"**, clique em **"💾 Salvar Prompt"**

### Restaurar prompt padrão

Clique em **"🔄 Restaurar Padrão"** para voltar ao prompt original do sistema.

---

## <a id="configuracoes"></a>

Acesse em: clique no ícone do ChatSum → ⚙️

### Aba Geral

| Opção | Descrição |
|---|---|
| Modo Padrão | Define o modo de resumo padrão ao abrir |
| Provedor de IA | Define qual IA usar por padrão |
| Auto-copiar | Copia o resumo automaticamente após gerar |
| Colar Automaticamente | Insere o resumo (texto + imagens do chat) diretamente no campo de documentação do ticket no Movidesk, sem precisar copiar e colar manualmente |
| Notificações | Ativa notificações do Chrome |

<p align="left"> <img src="docs/images/configuracao/geral-extensao.png" width="500"> </p>

> **Nota:** A opção **Colar Automaticamente** requer que a aba de documentação do ticket esteja aberta no Movidesk. Caso o campo não seja encontrado, a extensão avisa e você pode colar manualmente com **"📋 Copiar com Formatação"**.

### Aba Servidor

| Opção | Descrição |
|---|---|
| Modo Desenvolvedor | Usa `localhost:8000` (servidor local) |
| URL do Servidor | URL do servidor Railway (quando não é modo dev) |
| Testar Conexão | Verifica se o servidor está acessível |

> **Dica:** Se usar servidor local, marque **"Modo Desenvolvedor"**. Para Railway, desmarque e configure a URL.

<p align="left"> <img src="docs/images/configuracao/servidor-extensao.png" width="500"> </p>


### Aba Prompts

Editor de prompt personalizado com contador de caracteres.

<p align="left"> <img src="docs/images/configuracao/prompt-extensao.png" width="500"> </p>

### Aba Áudio

Configurações do resumo de ligações (pasta, histórico do MicroSIP para a empresa do cliente, unificar, copiar, apagar, modelo e prompt do áudio). Veja [Resumo de Ligações](#️-resumo-de-ligações-áudio).

### Aba Avançado

| Opção | Descrição |
|---|---|
| Resetar Contador | Zera o contador de requisições do dia |
| Limpar Cache | Remove todos os resumos e configurações salvas |
| Exportar Configurações | Baixa um JSON com todas as configurações |
| Importar Configurações | Carrega configurações de um arquivo JSON |
| Modo Debug | Ativa logs detalhados no console do Chrome |

<p align="left"> <img src="docs/images/configuracao/extensao-avancado.png" width="500"> </p>

---

## 💡 Dicas de Uso

### Captura completa do chat

Para chats longos com vários botões "Carregar mais", a extensão clica automaticamente em todos. Isso pode levar alguns segundos dependendo do número de páginas — aguarde o status mudar para "Chat capturado!".

### Múltiplas abas abertas

Quando tiver vários tickets abertos no Movidesk, certifique-se de **clicar na aba do ticket desejado** antes de clicar em Capturar. A extensão sempre lê os dados da aba que está ativa no momento.

### Economizar quota da IA

- Verifique o contador **"📊 Requisições hoje: X"** no topo do popup
- A cota do Gemini é por modelo: se o 2.5 acabar, o 3.5 Flash-Lite assume sozinho
- Se o Gemini estiver com 503 (sobrecarga), troque para Groq no seletor

### Copiar com formatação

O botão **"Copiar com Formatação"** copia em HTML — ao colar em sistemas que aceitam HTML (tickets, e-mails, Google Docs), o texto aparece formatado com negrito e cores. Em editores de texto simples, aparece sem formatação.

### Colar automaticamente na documentação

Com a opção **Colar Automaticamente** ativada, o resumo — incluindo eventuais imagens capturadas do chat — é inserido diretamente no campo de documentação do ticket assim que fica pronto, dispensando o copiar e colar manual. Ideal para quem quer agilizar o fechamento de tickets.

### Histórico como backup

O histórico funciona como backup automático. Mesmo que você feche o ticket no Movidesk, o resumo continua disponível nos últimos 20 itens do histórico.

---

## 📊 Monitorando o Uso

O contador no topo do popup mostra os resumos do dia **por modelo** e, abaixo, um total discreto:

```
📊 Hoje — Gemini 2.5: 8 · Gemini 3.5 Lite: 4
Total hoje: 12
```

O resumo conta no modelo que realmente o gerou (se houve fallback, conta no modelo de destino). Groq e GPT só aparecem quando usados.

Reseta automaticamente à meia-noite. Para resetar manualmente: ⚙️ → Avançado → **Resetar Contador**.

---

## 🆘 Precisa de ajuda?

- 📦 [Guia de Instalação](INSTALL.md)
- 🐛 [Reportar problema](https://github.com/tairony-cristian/chatsum-extension/issues)
- 📧 Email: taironycristian@yahoo.com.br