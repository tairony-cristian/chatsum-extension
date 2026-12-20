/**
 * Testes da interface da página de áudios (audio.html + audio.js) com jsdom,
 * pasta simulada em memória e servidor simulado. Nenhum áudio real é enviado.
 *
 * As opções (unificar, copiar, apagar, modelo, prompt) vêm de Configurações → Áudio;
 * aqui elas são simuladas gravando no armazenamento, como a página de configurações faz.
 *
 * Requer jsdom (não faz parte do projeto):
 *   npm install jsdom --prefix <pasta>   e   set JSDOM_DIR=<pasta>\node_modules\jsdom
 * Uso: node test/audio-ui.test.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pasta, bancoFalso } = require('./fake-fs.js');

const { JSDOM } = require(process.env.JSDOM_DIR || 'jsdom');

const RAIZ = path.join(__dirname, '..', 'extension', 'audio');
const HTML = fs.readFileSync(path.join(RAIZ, 'audio.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const CORE = fs.readFileSync(path.join(RAIZ, 'audio-core.js'), 'utf8');
const PASTA_JS = fs.readFileSync(path.join(RAIZ, 'pasta.js'), 'utf8');
const UI = fs.readFileSync(path.join(RAIZ, 'audio.js'), 'utf8');

let aprovados = 0;
const falhas = [];
async function teste(nome, fn) {
  try {
    await fn();
    aprovados++;
  } catch (e) {
    falhas.push(`${nome}\n    ${e.stack.split('\n').slice(0, 4).join('\n    ')}`);
  }
}
const pausa = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// ── apoio ───────────────────────────────────────────────────
const hoje = new Date();
const ISO = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
function nomeAudio(hhmmss, tel, dir = 'incoming', iso = ISO) {
  return `${iso.replace(/-/g, '')}-${hhmmss}-${tel}-${dir}-Tairony_Cristian.mp3`;
}
const C1 = nomeAudio('081322', '31900000001');
const C2 = nomeAudio('104000', '31900000001', 'outgoing');
const C3 = nomeAudio('150500', '31900000001');
const D1 = nomeAudio('091000', '31900000002');

function servidorFalso(roteiro) {
  const s = { posts: [], gets: 0, jobs: new Map(), roteiro: [...roteiro] };
  s.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST' && url.endsWith('/resumidor/audio')) {
      const e = opts.body.e;
      const campo = (nome) => {
        const f = e.find(([k]) => k === nome);
        return f ? f[1] : null;
      };
      s.posts.push({
        arquivos: e.filter(([k]) => k === 'arquivos').map(([, f, n]) => ({ nome: n, tamanho: f.size })),
        ligacoes: JSON.parse(campo('ligacoes')),
        tecnico: campo('ultimoTecnico'),
        modelo: campo('geminiModel'),
        promptCustom: campo('promptCustom'),
      });
      const id = `job${s.posts.length}`;
      const proximo = s.roteiro.length ? s.roteiro.shift() : OK();
      s.jobs.set(id, proximo);
      return { ok: true, status: 202, json: async () => ({ jobId: id }) };
    }
    const m = /\/resumidor\/audio\/(.+)$/.exec(url);
    if (m) {
      s.gets++;
      return { ok: true, status: 200, json: async () => s.jobs.get(m[1]) };
    }
    throw new Error('rota inesperada ' + url);
  };
  return s;
}

const OK = (extra = {}) => ({ status: 'done', resumo: '🔴 PROBLEMA RELATADO:\n* **PDV** com erro.', modeloUsado: 'gemini-2.5-flash', modeloSolicitado: 'gemini-2.5-flash', semFala: false, ...extra });
const ERRO = (erro) => ({ status: 'error', erro });

async function esperar(cond, ms = 4000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('esperar() estourou o tempo');
}

async function abrir({ raiz, roteiro = [], confirmacoes = [], storage = {}, semHandle = false, tabsAbertas = [] } = {}) {
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const servidor = servidorFalso(roteiro);
  const cliques = { confirm: [], clipboard: [], tabs: [] };
  const dados = JSON.parse(JSON.stringify(storage));
  const escutas = [];
  const chavesGravadas = new Set();

  w.setTimeout = (fn) => setTimeout(fn, 0); // tempo acelerado (esperas e contagens)
  w.AbortSignal = AbortSignal;
  w.FormData = class {
    constructor() {
      this.e = [];
    }
    append(k, v, n) {
      this.e.push([k, v, n]);
    }
  };
  w.fetch = servidor.fetch;
  w.confirm = (msg) => {
    cliques.confirm.push(msg);
    return confirmacoes.length ? confirmacoes.shift() : true;
  };
  w.indexedDB = bancoFalso(semHandle || !raiz ? null : raiz);
  w.showDirectoryPicker = async () => raiz;
  w.ClipboardItem = class {
    constructor(o) {
      this.o = o;
    }
  };
  Object.defineProperty(w.navigator, 'clipboard', {
    value: {
      write: async (itens) => {
        const o = itens[0].o;
        cliques.clipboard.push({ html: await o['text/html'].text(), texto: await o['text/plain'].text() });
      },
      writeText: async () => {},
    },
  });
  w.chrome = {
    runtime: { getURL: (p) => `chrome-extension://abc/${p}` },
    tabs: {
      async query() {
        return tabsAbertas;
      },
      async create(o) {
        cliques.tabs.push(['create', o.url]);
      },
      async update(id, o) {
        cliques.tabs.push(['update', id, o.url]);
      },
    },
    storage: {
      onChanged: { addListener: (fn) => escutas.push(fn) },
      local: {
        async get(chaves) {
          const out = {};
          (Array.isArray(chaves) ? chaves : [chaves]).forEach((k) => k in dados && (out[k] = JSON.parse(JSON.stringify(dados[k]))));
          return out;
        },
        async set(o) {
          const mud = {};
          for (const k of Object.keys(o)) {
            chavesGravadas.add(k);
            mud[k] = { newValue: JSON.parse(JSON.stringify(o[k])) };
          }
          Object.assign(dados, JSON.parse(JSON.stringify(o)));
          setTimeout(() => escutas.forEach((fn) => fn(mud, 'local')), 0); // como no Chrome: avisa todas as páginas
        },
      },
    },
  };
  const erros = [];
  w.addEventListener('error', (e) => erros.push(e.message));
  w.eval(CORE);
  w.eval(PASTA_JS);
  w.eval(UI);

  const $ = (id) => w.document.getElementById(id);
  const linhas = () => [...w.document.querySelectorAll('#tabelaCorpo tr:not(.cabecalho-dia)')];
  await esperar(
    () =>
      $('btnTodos').textContent.includes('(') &&
      $('resumoConfig').textContent !== '' &&
      (!raiz || semHandle || $('pastaStatus').textContent !== 'nenhuma pasta configurada')
  );
  // Simula a página de Configurações gravando no armazenamento
  const mudar = async (o) => {
    await w.chrome.storage.local.set(o);
    await pausa(30);
  };
  return { w, $, linhas, servidor, cliques, dados, erros, raiz, mudar, chavesGravadas };
}

async function rodarFila(p, botao) {
  p.$(botao).click();
  await esperar(() => !p.$('mensagem').hidden && /resumo\(s\) gerado/.test(p.$('mensagem').textContent), 8000);
}

function raizCom(nomes, comMove = false) {
  const r = new Pasta(comMove);
  nomes.forEach((n, i) => r.adicionar(n, 1000 + i));
  return r;
}

// ── testes ──────────────────────────────────────────────────
(async () => {
  await teste('lista pendentes, unifica o mesmo cliente do dia e mostra os totais', async () => {
    const p = await abrir({ raiz: raizCom([C1, C2, C3, D1]) });
    assert.equal(p.linhas().length, 2);
    assert.match(p.w.document.querySelector('.tag-grupo').textContent, /3 ligações → 1 resumo/);
    assert.equal(p.$('btnTodos').textContent, '▶▶ Resumir todos (2)');
    assert.equal(p.$('btnSelecionados').disabled, true);
    assert.equal(p.erros.length, 0, p.erros.join(';'));
  });

  await teste('a página não tem mais as opções (ficam em Configurações → Áudio)', async () => {
    const p = await abrir({ raiz: raizCom([C1]) });
    for (const id of ['optUnificar', 'optCopiar', 'optApagar', 'selModelo', 'btnEscolherPasta']) {
      assert.equal(p.$(id), null, `${id} não deveria existir na página`);
    }
    assert.ok(p.$('selPeriodo'), 'o filtro de período fica na página');
    assert.ok(p.$('btnConfig'));
  });

  await teste('unificar desligado nas configurações separa as ligações', async () => {
    const p = await abrir({ raiz: raizCom([C1, C2, C3]), storage: { audioPrefs: { unificar: false } } });
    assert.equal(p.linhas().length, 3);
    assert.equal(p.$('btnTodos').textContent, '▶▶ Resumir todos (3)');
  });

  await teste('mudar uma opção em Configurações vale na página sem recarregar', async () => {
    const p = await abrir({ raiz: raizCom([C1, C2, C3]) });
    assert.equal(p.linhas().length, 1);
    await p.mudar({ audioPrefs: { unificar: false } });
    await esperar(() => p.linhas().length === 3);
    assert.match(p.$('resumoConfig').textContent, /Unificar mesmo cliente: não/);
  });

  await teste('resumo da configuração aparece na página', async () => {
    const p = await abrir({ raiz: raizCom([C1]) });
    const t = p.$('resumoConfig').textContent;
    assert.match(t, /Unificar mesmo cliente: sim/);
    assert.match(t, /Copiar áudio para a pasta do dia: sim/);
    assert.match(t, /Original: marcar com \[RESUMIDO\]/);
    assert.match(t, /Modelo: Gemini 3\.5(?! Lite) · Prompt: padrão/);
    assert.match(t, /Prompt: padrão/);
  });

  await teste('marcar todos / selecionar uma linha atualiza o botão', async () => {
    const p = await abrir({ raiz: raizCom([C1, D1]) });
    p.$('chkTodos').click();
    await esperar(() => p.$('btnSelecionados').textContent.includes('(2)'));
    assert.equal(p.$('btnSelecionados').disabled, false);
    p.$('chkTodos').click();
    await esperar(() => p.$('btnSelecionados').textContent.includes('(0)'));
    p.linhas()[0].querySelector('input[type=checkbox]').click();
    assert.equal(p.$('btnSelecionados').textContent, '▶ Resumir selecionados (1)');
  });

  await teste('resumir todos: 1 pedido por grupo, sem telefone no envio, arquivos organizados', async () => {
    const raiz = raizCom([C1, C2, C3, D1]);
    const p = await abrir({ raiz });
    await rodarFila(p, 'btnTodos');

    assert.equal(p.servidor.posts.length, 2);
    const unif = p.servidor.posts.find((x) => x.arquivos.length === 3);
    assert.deepEqual(unif.arquivos.map((a) => a.nome), ['audio.mp3', 'audio.mp3', 'audio.mp3']);
    assert.deepEqual(unif.ligacoes, [
      { hora: '08:13', direcao: 'incoming' },
      { hora: '10:40', direcao: 'outgoing' },
      { hora: '15:05', direcao: 'incoming' },
    ]);
    assert.equal(unif.tecnico, 'Tairony Cristian');
    assert.equal(unif.modelo, 'gemini-3.5-flash');
    for (const post of p.servidor.posts) for (const a of post.arquivos) assert.ok(!/\d{8,}/.test(a.nome), 'telefone vazou no nome');

    const dia = raiz.dirs.get(ISO);
    assert.deepEqual(dia.nomes(), [C1, C2, C3, D1, C1.replace('.mp3', '_unificado.txt'), D1.replace('.mp3', '.txt')].sort());
    assert.deepEqual(raiz.nomes(), [C1, C2, C3, D1].map((n) => '[RESUMIDO] ' + n).sort());
    assert.equal(p.linhas().length, 0);
    assert.equal(p.$('resIndice').textContent, '1 / 2');
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 1, 'só um resumo na tela por vez');
    assert.match(p.$('contador').textContent, /Gemini 2\.5: 2/);
    assert.match(p.$('contador').textContent, /Total hoje: 2/);
    assert.equal(p.$('btnApagarResumidos').textContent, '🗑️ Apagar áudios já resumidos (4)');
  });

  await teste('contador soma no modelo que realmente respondeu (fallback)', async () => {
    const p = await abrir({ raiz: raizCom([C1]), roteiro: [OK({ modeloUsado: 'gemini-3.5-flash-lite' })] });
    await rodarFila(p, 'btnTodos');
    assert.match(p.$('contador').textContent, /Gemini 3\.5 Lite: 1/);
    assert.match(p.$('contador').textContent, /Gemini 2\.5: 0/);
    assert.match(p.w.document.querySelector('.resultado .topo').textContent, /Gemini 3\.5 Lite \(fallback\)/);
  });

  // ── modelo ──
  await teste('modelo do áudio: "mesmo da aba Geral" (escolha explícita) usa o modelo do chat', async () => {
    const p = await abrir({
      raiz: raizCom([C1]),
      storage: { geminiModel: 'gemini-3.5-flash-lite', audioPrefs: { modelo: 'mesmo', modeloVersao: 2 } },
    });
    assert.match(p.$('resumoConfig').textContent, /Modelo: Gemini 3\.5 Lite \(igual à aba Geral\)/);
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].modelo, 'gemini-3.5-flash-lite');
  });

  await teste('modelo do áudio: padrão é o 3.5 Flash, mesmo com outro modelo no chat', async () => {
    const p = await abrir({ raiz: raizCom([C1]), storage: { geminiModel: 'gemini-3.5-flash-lite' } });
    assert.match(p.$('resumoConfig').textContent, /Modelo: Gemini 3\.5(?! Lite)/);
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].modelo, 'gemini-3.5-flash');
  });

  await teste('modelo do áudio: "mesmo" antigo (sem marcador) migra para o 3.5 Flash', async () => {
    const p = await abrir({
      raiz: raizCom([C1]),
      storage: { geminiModel: 'gemini-2.5-flash', audioPrefs: { modelo: 'mesmo' } },
    });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].modelo, 'gemini-3.5-flash');
  });

  await teste('contador do áudio mostra os 3 modelos Gemini', async () => {
    const p = await abrir({ raiz: raizCom([C1]) });
    const t = p.$('contador').textContent;
    assert.match(t, /Gemini 3\.5: 0/);
    assert.match(t, /Gemini 2\.5: 0/);
    assert.match(t, /Gemini 3\.5 Lite: 0/);
  });

  await teste('modelo próprio do áudio vence o da aba Geral', async () => {
    const p = await abrir({
      raiz: raizCom([C1]),
      storage: { geminiModel: 'gemini-2.5-flash', audioPrefs: { modelo: 'gemini-3.5-flash-lite' } },
    });
    assert.match(p.$('resumoConfig').textContent, /Modelo: Gemini 3\.5 Lite(?! \(igual)/);
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].modelo, 'gemini-3.5-flash-lite');
  });

  await teste('trocar o modelo do chat em outra aba muda o do áudio (quando "mesmo" explícito)', async () => {
    const p = await abrir({ raiz: raizCom([C1]), storage: { audioPrefs: { modelo: 'mesmo', modeloVersao: 2 } } });
    await p.mudar({ geminiModel: 'gemini-3.5-flash-lite' });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].modelo, 'gemini-3.5-flash-lite');
  });

  // ── prompt do áudio ──
  await teste('prompt personalizado do áudio é enviado ao servidor', async () => {
    const texto = 'Resuma a ligação de {ultimo_tecnico} de forma curta. '.repeat(3);
    const p = await abrir({ raiz: raizCom([C1]), storage: { audioPromptAtivo: 'custom', audioPromptPersonalizado: texto } });
    assert.match(p.$('resumoConfig').textContent, /Prompt: personalizado/);
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].promptCustom, texto.trim());
  });

  await teste('prompt do áudio no padrão: nada é enviado (servidor usa o dele)', async () => {
    const p = await abrir({ raiz: raizCom([C1]), storage: { audioPromptAtivo: 'default', audioPromptPersonalizado: 'texto guardado mas desligado' } });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].promptCustom, null);
  });

  await teste('o prompt de CHAT (promptAtivo/promptPersonalizado) nunca vai no pedido de áudio', async () => {
    const p = await abrir({ raiz: raizCom([C1]), storage: { promptAtivo: 'custom', promptPersonalizado: 'PROMPT DO CHAT '.repeat(10) } });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts[0].promptCustom, null);
  });

  // ── isolamento do chat ──
  await teste('a página só grava chaves de áudio, contador e histórico (nada do chat)', async () => {
    const chat = {
      geminiModel: 'gemini-3.5-flash-lite', iaProvider: 'groq', modoResumo: 'completo',
      promptAtivo: 'custom', promptPersonalizado: 'meu prompt de chat '.repeat(5), autoCopiar: true, autoColar: true,
      serverUrl: 'https://exemplo.up.railway.app', ultimoResumo: 'x', timestampResumo: 'y',
    };
    const p = await abrir({ raiz: raizCom([C1, D1]), storage: chat });
    p.$('selPeriodo').value = '30';
    p.$('selPeriodo').dispatchEvent(new p.w.Event('change'));
    await pausa(30);
    await rodarFila(p, 'btnTodos');
    const permitidas = new Set(['contadorModelos', 'dataContador', 'historicoResumos', 'audioPrefs']);
    const indevidas = [...p.chavesGravadas].filter((k) => !permitidas.has(k));
    assert.deepEqual(indevidas, [], `gravou chaves fora do áudio: ${indevidas}`);
    for (const [k, v] of Object.entries(chat)) assert.deepEqual(p.dados[k], v, `a chave do chat "${k}" foi alterada`);
  });

  // ── fila e confirmações ──
  await teste('mais de 15 resumos pede confirmação; recusar não envia nada', async () => {
    const nomes = Array.from({ length: 17 }, (_, i) => nomeAudio('080000', `3190000${String(1000 + i)}`));
    const p = await abrir({ raiz: raizCom(nomes), confirmacoes: [false] });
    p.$('btnTodos').click();
    await pausa(50);
    assert.equal(p.cliques.confirm.length, 1);
    assert.match(p.cliques.confirm[0], /17 resumos \(17 áudios\)/);
    assert.equal(p.servidor.posts.length, 0);
  });

  await teste('mais de 15 resumos: confirmando, todos são processados um a um', async () => {
    const nomes = Array.from({ length: 16 }, (_, i) => nomeAudio('080000', `3190000${String(2000 + i)}`));
    const p = await abrir({ raiz: raizCom(nomes), confirmacoes: [true] });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts.length, 16);
    assert.ok(p.servidor.posts.every((x) => x.arquivos.length === 1));
  });

  await teste('15 resumos ou menos não pedem confirmação', async () => {
    const nomes = Array.from({ length: 15 }, (_, i) => nomeAudio('080000', `3190000${String(3000 + i)}`));
    const p = await abrir({ raiz: raizCom(nomes) });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.cliques.confirm.length, 0);
  });

  await teste('limite por minuto: espera e tenta de novo o mesmo grupo', async () => {
    const p = await abrir({
      raiz: raizCom([C1]),
      roteiro: [ERRO({ status_code: 429, quota_type: 'per_minute', retry_after: 3, detail: 'x' }), OK()],
    });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts.length, 2);
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 1);
  });

  await teste('cota diária esgotada para a fila e não toca nos originais restantes', async () => {
    const raiz = raizCom([C1, D1]);
    const p = await abrir({ raiz, roteiro: [ERRO({ status_code: 429, quota_type: 'daily', detail: 'x' })] });
    p.$('btnTodos').click();
    await esperar(() => /cota diária/.test(p.$('mensagem').textContent), 8000);
    assert.equal(p.servidor.posts.length, 1);
    assert.deepEqual(raiz.nomes(), [C1, D1].sort());
    assert.equal(raiz.dirs.size, 0);
  });

  await teste('erro de um áudio não impede os outros e o original com erro fica intacto', async () => {
    const raiz = raizCom([C1, D1]);
    const p = await abrir({ raiz, roteiro: [ERRO({ status_code: 503, detail: 'Servidor Gemini indisponível.' }), OK()] });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.servidor.posts.length, 2);
    assert.equal(p.linhas().length, 1);
    assert.match(p.linhas()[0].textContent, /indisponível/);
    assert.equal(raiz.nomes().filter((n) => n.startsWith('[RESUMIDO]')).length, 1);
  });

  await teste('áudio sem fala não altera o original', async () => {
    const raiz = raizCom([C1]);
    const p = await abrir({ raiz, roteiro: [OK({ resumo: '⚠️ Áudio sem fala compreensível.', semFala: true })] });
    p.$('btnTodos').click();
    await esperar(() => /Sem fala/.test(p.linhas()[0]?.textContent || ''), 5000);
    await esperar(() => !p.$('mensagem').hidden);
    assert.deepEqual(raiz.nomes(), [C1]);
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 0);
  });

  // ── originais: marcar, apagar, sem cópia ──
  await teste('apagar original (configurado): remove o original só depois da cópia', async () => {
    const raiz = raizCom([C1]);
    const p = await abrir({ raiz, storage: { audioPrefs: { apagarOriginal: true } } });
    assert.match(p.$('resumoConfig').textContent, /Original: apagar depois de resumir/);
    await rodarFila(p, 'btnTodos');
    assert.deepEqual(raiz.nomes(), []);
    assert.ok(raiz.dirs.get(ISO).files.has(C1));
  });

  await teste('sem cópia + apagar confirmado nas configurações: só o txt fica', async () => {
    const raiz = raizCom([C1]);
    const p = await abrir({ raiz, storage: { audioPrefs: { copiar: false, apagarOriginal: true, apagarSemCopiaConfirmado: true } } });
    await rodarFila(p, 'btnTodos');
    assert.deepEqual(raiz.nomes(), []);
    assert.deepEqual(raiz.dirs.get(ISO).nomes(), [C1.replace('.mp3', '.txt')]);
  });

  await teste('sem cópia + apagar NÃO confirmado: o original é mantido', async () => {
    const raiz = raizCom([C1]);
    const p = await abrir({ raiz, storage: { audioPrefs: { copiar: false, apagarOriginal: true, apagarSemCopiaConfirmado: false } } });
    await rodarFila(p, 'btnTodos');
    assert.deepEqual(raiz.nomes(), [C1]);
    assert.match(p.w.document.querySelector('.resultado .salvo').textContent, /mantido/);
  });

  await teste('apagar já resumidos: separa com e sem cópia e permite apagar só os com cópia', async () => {
    const raiz = new Pasta();
    raiz.adicionar('[RESUMIDO] ' + C1, 500);
    raiz.adicionar('[RESUMIDO] ' + D1, 600);
    raiz.adicionar(C2, 700); // pendente: nunca é apagado
    const dia = await raiz.getDirectoryHandle(ISO, { create: true });
    dia.adicionar(C1, 500); // cópia conferida só do C1
    const p = await abrir({ raiz, confirmacoes: [true, false] });
    assert.equal(p.$('btnApagarResumidos').textContent, '🗑️ Apagar áudios já resumidos (2)');
    p.$('btnApagarResumidos').click();
    await esperar(() => raiz.files.size === 2);
    assert.match(p.cliques.confirm[0], /1 com cópia conferida/);
    assert.match(p.cliques.confirm[0], /1 SEM cópia/);
    assert.deepEqual(raiz.nomes(), [C2, '[RESUMIDO] ' + D1].sort());
    assert.ok(dia.files.has(C1), 'a cópia da pasta do dia não pode ser apagada');
  });

  // ── arrastar, copiar, período ──
  await teste('arrastar áudio de fora: entra na lista como arrastado e é resumido sem mexer em originais', async () => {
    const raiz = raizCom([]);
    const p = await abrir({ raiz });
    const arquivo = new File([Buffer.alloc(300, 1)], C1, { lastModified: Date.now() });
    const ev = new p.w.Event('drop', { bubbles: true, cancelable: true });
    ev.dataTransfer = { files: [arquivo, new File([Buffer.alloc(5)], 'nota.txt')] };
    p.$('dropZone').dispatchEvent(ev);
    await esperar(() => p.linhas().length === 1);
    assert.match(p.linhas()[0].textContent, /arrastado/);
    assert.match(p.$('mensagem').textContent, /1 arquivo\(s\) ignorado\(s\)/);
    await rodarFila(p, 'btnTodos');
    assert.ok(raiz.dirs.get(ISO).files.has(C1));
    assert.ok(raiz.dirs.get(ISO).files.has(C1.replace('.mp3', '.txt')));
  });

  await teste('copiar resumo: HTML com negrito e texto simples sem marcadores', async () => {
    const p = await abrir({ raiz: raizCom([C1]) });
    await rodarFila(p, 'btnTodos');
    p.w.document.querySelector('.resultado .topo button').click();
    await esperar(() => p.cliques.clipboard.length === 1);
    assert.match(p.cliques.clipboard[0].html, /<b>PDV<\/b>/);
    assert.ok(!p.cliques.clipboard[0].texto.includes('**'));
    assert.match(p.cliques.clipboard[0].texto, /PDV com erro/);
  });

  await teste('filtro de período esconde os antigos e avisa quantos', async () => {
    const antigo = nomeAudio('081322', '31900000001', 'incoming', '2026-01-10');
    const p = await abrir({ raiz: raizCom([C1, antigo]) });
    assert.equal(p.linhas().length, 1);
    assert.match(p.$('vazio').textContent, /1 áudio\(s\) mais antigo\(s\) ocultos/);
    p.$('selPeriodo').value = '0';
    p.$('selPeriodo').dispatchEvent(new p.w.Event('change'));
    await esperar(() => p.linhas().length === 2);
  });

  await teste('trocar o período grava só o período e preserva as demais opções de áudio', async () => {
    const p = await abrir({ raiz: raizCom([C1]), storage: { audioPrefs: { unificar: false, copiar: false, modelo: 'gemini-3.5-flash-lite' } } });
    p.$('selPeriodo').value = '30';
    p.$('selPeriodo').dispatchEvent(new p.w.Event('change'));
    await esperar(() => p.dados.audioPrefs.periodo === 30);
    assert.equal(p.dados.audioPrefs.unificar, false);
    assert.equal(p.dados.audioPrefs.copiar, false);
    assert.equal(p.dados.audioPrefs.modelo, 'gemini-3.5-flash-lite');
  });

  // ── pasta ──
  await teste('pasta sem permissão: pede para permitir de novo e depois carrega', async () => {
    const raiz = raizCom([C1]);
    raiz.permissao = 'prompt';
    const p = await abrir({ raiz });
    await esperar(() => !p.$('btnReconectar').hidden);
    assert.equal(p.linhas().length, 0);
    p.$('btnReconectar').click();
    await esperar(() => p.linhas().length === 1);
    assert.equal(p.$('btnReconectar').hidden, true);
  });

  await teste('sem pasta configurada: orienta e leva às configurações (aba Áudio)', async () => {
    const p = await abrir({ raiz: raizCom([C1]), semHandle: true });
    assert.equal(p.linhas().length, 0);
    await esperar(() => !p.$('btnConfigurarPasta').hidden);
    assert.match(p.$('vazio').textContent, /Configure a pasta de gravações/);
    p.$('btnConfigurarPasta').click();
    await esperar(() => p.cliques.tabs.length === 1);
    assert.deepEqual(p.cliques.tabs[0], ['create', 'chrome-extension://abc/options/options.html#audio']);
  });

  await teste('configurações já abertas: reaproveita a aba em vez de abrir outra', async () => {
    const p = await abrir({ raiz: raizCom([C1]), tabsAbertas: [{ id: 42 }] });
    p.$('btnConfig').click();
    await esperar(() => p.cliques.tabs.length === 1);
    assert.deepEqual(p.cliques.tabs[0], ['update', 42, 'chrome-extension://abc/options/options.html#audio']);
  });

  await teste('pasta escolhida em Configurações é carregada sem recarregar a página', async () => {
    const raiz = raizCom([C1, D1]);
    const p = await abrir({ raiz, semHandle: true });
    assert.equal(p.linhas().length, 0);
    p.w.indexedDB.store.set('gravacoes', raiz); // a página de Configurações guarda a pasta e avisa
    await p.mudar({ audioPastaAtualizadaEm: Date.now() });
    await esperar(() => p.linhas().length === 2);
    assert.equal(p.$('btnConfigurarPasta').hidden, true);
  });

  // ── atualizar lista ──
  await teste('botão Atualizar: traz áudios novos, tira os já resumidos e mostra a hora', async () => {
    const raiz = raizCom([C1, D1]);
    const p = await abrir({ raiz });
    assert.equal(p.linhas().length, 2);
    raiz.adicionar(nomeAudio('170000', '31900000003'), 800); // gravado depois de a página abrir
    raiz.files.set('[RESUMIDO] ' + D1, raiz.files.get(D1)); // D1 foi resumido fora da página
    raiz.files.delete(D1);
    p.$('btnAtualizar').click();
    await esperar(() => /1 áudio\(s\) novo\(s\)/.test(p.$('mensagem').textContent));
    assert.equal(p.linhas().length, 2);
    assert.ok(!p.linhas().some((l) => l.title.includes(D1)), 'o já resumido deve sair da lista');
    assert.ok(p.linhas().some((l) => l.title.includes('31900000003')));
    assert.match(p.$('ultimaAtualizacao').textContent, /Atualizado às \d{2}:\d{2}:\d{2}/);
    assert.equal(p.$('btnApagarResumidos').textContent, '🗑️ Apagar áudios já resumidos (1)');
  });

  await teste('botão Atualizar fica no bloco da lista e é liberado com a pasta conectada', async () => {
    const p = await abrir({ raiz: raizCom([C1]) });
    assert.equal(p.$('btnAtualizar').disabled, false);
    assert.ok(p.$('secLista') ? p.$('secLista').contains(p.$('btnAtualizar')) : p.w.document.querySelector('#secLista').contains(p.$('btnAtualizar')));
  });

  await teste('voltar para a aba atualiza sozinho, no máximo a cada 5 s', async () => {
    const raiz = raizCom([C1]);
    const p = await abrir({ raiz });
    raiz.adicionar(D1, 900);
    p.w.dispatchEvent(new p.w.Event('focus')); // logo depois de abrir: ainda não passou 5 s
    await pausa(60);
    assert.equal(p.linhas().length, 1);

    const agora = p.w.Date.now();
    p.w.Date.now = () => agora + 10000;
    p.w.dispatchEvent(new p.w.Event('focus'));
    await esperar(() => p.linhas().length === 2);
    assert.match(p.$('mensagem').textContent, /1 áudio\(s\) novo\(s\) na pasta/);
  });

  await teste('atualização automática não roda durante a fila', async () => {
    const raiz = raizCom([C1, D1]);
    const p = await abrir({ raiz });
    const agora = p.w.Date.now();
    p.w.Date.now = () => agora + 10000;
    p.$('btnTodos').click();
    raiz.adicionar(nomeAudio('180000', '31900000004'), 700);
    p.w.dispatchEvent(new p.w.Event('focus'));
    await esperar(() => /resumo\(s\) gerado/.test(p.$('mensagem').textContent), 8000);
    assert.equal(p.servidor.posts.length, 2, 'o áudio novo não pode entrar no meio da fila');
  });

  // ── navegação entre os resumos gerados (igual à aba Histórico do popup) ──
  const resumoX = (x) => OK({ resumo: `🔴 PROBLEMA RELATADO:\n* Caso **${x}**.` });
  const textoNaTela = (p) => p.w.document.querySelector('#resultados .corpo').textContent;

  await teste('resumos gerados: um por vez, com ◄ ► e o último gerado em primeiro', async () => {
    // 3 clientes diferentes; a fila processa do mais recente para o mais antigo e o último a sair é o "C"
    const nomes = [nomeAudio('100000', '31900000011'), nomeAudio('090000', '31900000012'), nomeAudio('080000', '31900000013')];
    const p = await abrir({ raiz: raizCom(nomes), roteiro: [resumoX('A'), resumoX('B'), resumoX('C')] });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 1, 'uma tela só, sem empilhar');
    assert.equal(p.$('resIndice').textContent, '1 / 3');
    assert.match(textoNaTela(p), /Caso C/, 'o primeiro é sempre o último resumo gerado');
    assert.equal(p.$('btnResAnterior').disabled, true);
    assert.equal(p.$('btnResProximo').disabled, false);

    p.$('btnResProximo').click();
    assert.equal(p.$('resIndice').textContent, '2 / 3');
    assert.match(textoNaTela(p), /Caso B/);
    assert.equal(p.$('btnResAnterior').disabled, false);

    p.$('btnResProximo').click();
    assert.equal(p.$('resIndice').textContent, '3 / 3');
    assert.match(textoNaTela(p), /Caso A/);
    assert.equal(p.$('btnResProximo').disabled, true);

    p.$('btnResAnterior').click();
    p.$('btnResAnterior').click();
    assert.equal(p.$('resIndice').textContent, '1 / 3');
    assert.match(textoNaTela(p), /Caso C/);
  });

  await teste('resumos gerados: com um só, as duas setas ficam desligadas', async () => {
    const p = await abrir({ raiz: raizCom([C1]) });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.$('resIndice').textContent, '1 / 1');
    assert.equal(p.$('btnResAnterior').disabled, true);
    assert.equal(p.$('btnResProximo').disabled, true);
  });

  await teste('resumos gerados: o botão Copiar copia o resumo que está na tela', async () => {
    const nomes = [nomeAudio('100000', '31900000011'), nomeAudio('090000', '31900000012')];
    const p = await abrir({ raiz: raizCom(nomes), roteiro: [resumoX('A'), resumoX('B')] });
    await rodarFila(p, 'btnTodos');
    p.$('btnResProximo').click(); // vai para o "A"
    p.w.document.querySelector('#resultados .topo button').click();
    await esperar(() => p.cliques.clipboard.length === 1);
    assert.match(p.cliques.clipboard[0].texto, /Caso A/);
  });

  await teste('resumos gerados: novo resumo aparece em 1 se você está no primeiro', async () => {
    const raiz = raizCom([nomeAudio('100000', '31900000011')]);
    const p = await abrir({ raiz, roteiro: [resumoX('A'), resumoX('B')] });
    await rodarFila(p, 'btnTodos');
    assert.match(textoNaTela(p), /Caso A/);
    raiz.adicionar(nomeAudio('110000', '31900000012'), 900);
    p.$('btnAtualizar').click();
    await esperar(() => p.linhas().length === 1);
    await rodarFila(p, 'btnTodos');
    assert.equal(p.$('resIndice').textContent, '1 / 2');
    assert.match(textoNaTela(p), /Caso B/, 'o novo é o 1');
  });

  await teste('resumos gerados: quem lê um resumo antigo continua nele quando chega outro', async () => {
    const raiz = raizCom([nomeAudio('100000', '31900000011'), nomeAudio('090000', '31900000012')]);
    const p = await abrir({ raiz, roteiro: [resumoX('A'), resumoX('B'), resumoX('D')] });
    await rodarFila(p, 'btnTodos'); // saem A e B; o último gerado (B) é o 1
    p.$('btnResProximo').click(); // lendo o antigo (A), posição 2 / 2
    assert.match(textoNaTela(p), /Caso A/);
    raiz.adicionar(nomeAudio('120000', '31900000013'), 900);
    p.$('btnAtualizar').click();
    await esperar(() => p.linhas().length === 1);
    await rodarFila(p, 'btnTodos');
    assert.equal(p.$('resIndice').textContent, '3 / 3', 'a posição acompanha, para não trocar o texto na sua frente');
    assert.match(textoNaTela(p), /Caso A/);
    p.$('btnResAnterior').click();
    p.$('btnResAnterior').click();
    assert.match(textoNaTela(p), /Caso D/, 'o primeiro continua sendo o último gerado');
  });

  await teste('resumos gerados: limpar lista esconde navegador e zera a posição', async () => {
    const nomes = [nomeAudio('100000', '31900000011'), nomeAudio('090000', '31900000012')];
    const p = await abrir({ raiz: raizCom(nomes), roteiro: [resumoX('A'), resumoX('B')] });
    await rodarFila(p, 'btnTodos');
    p.$('btnResProximo').click();
    p.$('btnLimparResultados').click();
    assert.equal(p.$('secResultados').hidden, true);
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 0);
    assert.equal(p.$('resultados').children.length, 0);
  });

  // ── histórico ──
  await teste('resumo de ligação vai para o Histórico do popup', async () => {
    const p = await abrir({
      raiz: raizCom([C1, C2, C3, D1]),
      roteiro: [OK({ resumo: '🔴 PROBLEMA RELATADO:\n* **PDV** com erro A.' }), OK({ resumo: '🔴 PROBLEMA RELATADO:\n* **PDV** com erro B.' })],
    });
    await rodarFila(p, 'btnTodos');
    const hist = p.dados.historicoResumos;
    assert.equal(hist.length, 2);
    const unif = hist.find((h) => /3 ligações/.test(h.razaoSocial));
    assert.equal(unif.razaoSocial, '📞 Ligação (31) 90000-0001 (3 ligações)');
    assert.equal(unif.numero, '');
    assert.equal(unif.hora, '08:13');
    assert.match(unif.data, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.equal(unif.iaUsada, 'gemini-2.5-flash');
    assert.equal(unif.tipo, 'ligacao');
    assert.match(unif.resumoOriginal, /PROBLEMA RELATADO/);
    assert.match(unif.resumoHtml, /<b>PDV<\/b>/);
    assert.ok(!JSON.stringify(hist).includes('audio.mp3'));
  });

  await teste('histórico mantém só os 20 mais recentes', async () => {
    const antigos = Array.from({ length: 20 }, (_, i) => ({ resumoOriginal: `resumo antigo ${i}`, razaoSocial: `cliente ${i}` }));
    const p = await abrir({ raiz: raizCom([C1]), storage: { historicoResumos: antigos } });
    await rodarFila(p, 'btnTodos');
    const hist = p.dados.historicoResumos;
    assert.equal(hist.length, 20);
    assert.match(hist[0].razaoSocial, /Ligação/);
    assert.equal(hist.at(-1).razaoSocial, 'cliente 18'); // o mais antigo saiu
  });

  await teste('resumo repetido não duplica no histórico', async () => {
    const repetido = '🔴 PROBLEMA RELATADO:\n* **PDV** com erro.';
    const p = await abrir({ raiz: raizCom([C1]), storage: { historicoResumos: [{ resumoOriginal: repetido, razaoSocial: 'x' }] } });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.dados.historicoResumos.length, 1);
  });

  // ── limpar lista de resultados ──
  await teste('limpar lista tira os cartões; resumos continuam no histórico', async () => {
    const p = await abrir({ raiz: raizCom([C1]) });
    await rodarFila(p, 'btnTodos');
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 1);
    p.$('btnLimparResultados').click();
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 0);
    assert.equal(p.$('secResultados').hidden, true);
    assert.equal(p.dados.historicoResumos.length, 1);
    assert.equal(p.cliques.confirm.length, 0, 'tudo estava salvo em .txt: sem confirmação');
  });

  await teste('sem permissão na hora de salvar: o cartão avisa e o histórico guarda o resumo', async () => {
    const raiz = raizCom([C1]);
    const p = await abrir({ raiz, confirmacoes: [false] });
    raiz.permissao = 'prompt'; // o navegador pediu a permissão de novo no meio do uso
    await rodarFila(p, 'btnTodos');
    assert.match(p.w.document.querySelector('.resultado .salvo').textContent, /Sem permissão na pasta/);
    assert.equal(p.dados.historicoResumos.length, 1);
    p.$('btnLimparResultados').click();
    await pausa();
    assert.match(p.cliques.confirm.at(-1), /não foram salvos em \.txt/);
    assert.equal(p.w.document.querySelectorAll('.resultado').length, 1, 'recusou: o cartão permanece');
  });

  console.log(`${aprovados} testes aprovados, ${falhas.length} com falha`);
  falhas.forEach((f) => console.log('FALHOU: ' + f));
  process.exit(falhas.length ? 1 : 0);
})();
