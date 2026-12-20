/**
 * Regressão do RESUMO DE CHAT: roda o popup da versão de referência (por padrão origin/main, a que está
 * em produção; sem remoto, HEAD) e o popup atual com as mesmas entradas e compara tudo o que sai do fluxo de chat:
 * pedido ao servidor, o que é gravado, mensagens da tela, histórico e contador.
 *
 * Única diferença tolerada: o histórico guarda mais itens que versões antigas (limite 10 -> 20);
 * os itens que as duas guardam têm de ser iguais.
 *
 * Requer jsdom (não faz parte do projeto):
 *   npm install jsdom --prefix <pasta>   e   set JSDOM_DIR=<pasta>\node_modules\jsdom
 * Uso: node test/popup-regressao.test.js            (compara com origin/main)
 *      set POPUP_BASE=<ref> && node test/popup-regressao.test.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { JSDOM, VirtualConsole } = require(process.env.JSDOM_DIR || 'jsdom');

const REPO = path.join(__dirname, '..');
function refPadrao() {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main'], { cwd: REPO, stdio: 'ignore' });
    return 'origin/main';
  } catch (_) {
    return 'HEAD';
  }
}
const BASE = process.env.POPUP_BASE || refPadrao();
const git = (arq) => execFileSync('git', ['show', `${BASE}:${arq}`], { cwd: REPO, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
const atual = (arq) => fs.readFileSync(path.join(REPO, arq), 'utf8');
const strip = (h) => h.replace(/<script[^>]*><\/script>/g, '');

const VERSOES = {
  base: { html: strip(git('extension/popup/popup.html')), js: git('extension/popup/popup.js') },
  atual: { html: strip(atual('extension/popup/popup.html')), js: atual('extension/popup/popup.js') },
};

let aprovados = 0;
const falhas = [];
async function teste(nome, fn) {
  try {
    await fn();
    aprovados++;
  } catch (e) {
    falhas.push(`${nome}\n    ${e.stack.split('\n').slice(0, 5).join('\n    ')}`);
  }
}
async function esperar(cond, ms = 4000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('esperar() estourou o tempo');
}
const pausa = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const CHAT = '[10:00] Cliente:\nO PDV da loja 2 está dando rejeição ao emitir NFC-e.\n\n[10:02] Tairony Cristian:\nAcessei e ajustei a numeração.\n\n[10:10] Cliente:\nFuncionou, obrigado!';
const RESPOSTA_CONTEUDO = {
  success: true, chat: CHAT, ultimoTecnico: 'Tairony Cristian', todosTecnicos: ['Tairony Cristian', 'Outro Tecnico'],
  ticket: { razaoSocial: 'SUPERMERCADO EXEMPLO LTDA', numero: '1387768' }, imagens: [],
};
const RESUMO_SERVIDOR = {
  resumo: '🔴 PROBLEMA RELATADO:\n* **PDV** com rejeição.\n\n🟢 SOLUÇÃO APRESENTADA:\n* Ajustei a **numeração**.\n* **Ticket Finalizado.**',
  timestamp: '2026-12-20T10:11:00', ultimoTecnico: 'Tairony Cristian', modo: 'ultimo_tecnico',
  iaUsada: 'gemini', iaSolicitada: 'gemini', modeloUsado: 'gemini-2.5-flash', modeloSolicitado: 'gemini-2.5-flash',
};

function mascarar(v) {
  if (Array.isArray(v)) return v.map(mascarar);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, /timestamp|^hora$|^data$|dataContador/i.test(k) ? '<tempo>' : mascarar(x)]));
  }
  return v;
}

/** Abre o popup de uma versão com um cenário e devolve tudo o que pode ser comparado. */
async function rodar(versao, { storage = {}, servidor = { status: 200, corpo: RESUMO_SERVIDOR }, conteudo = RESPOSTA_CONTEUDO, acao = 'capturar' } = {}) {
  const { html, js } = VERSOES[versao];
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'chrome-extension://abc/popup/popup.html', virtualConsole: new VirtualConsole() });
  const w = dom.window;
  const dados = JSON.parse(JSON.stringify(storage));
  const chamadas = [];
  const clipboard = [];
  const erros = [];

  w.AbortSignal = AbortSignal;
  w.AbortController = AbortController;
  w.fetch = async (url, opts = {}) => {
    const rel = url.replace(/^https?:\/\/[^/]+/, '');
    chamadas.push({ rel, metodo: opts.method || 'GET', corpo: opts.body ? JSON.parse(opts.body) : null });
    if (rel === '/resumidor/providers') return { ok: true, status: 200, json: async () => ({ gemini: true, groq: true, openai: false }) };
    if (rel === '/resumidor/resumir') {
      return { ok: servidor.status === 200, status: servidor.status, json: async () => servidor.corpo, text: async () => JSON.stringify(servidor.corpo) };
    }
    throw new Error('rota inesperada ' + rel);
  };
  w.chrome = {
    storage: {
      local: {
        async get(chaves) {
          const out = {};
          (Array.isArray(chaves) ? chaves : [chaves]).forEach((k) => k in dados && (out[k] = JSON.parse(JSON.stringify(dados[k]))));
          return out;
        },
        async set(o) {
          Object.assign(dados, JSON.parse(JSON.stringify(o)));
        },
        async remove(k) {
          (Array.isArray(k) ? k : [k]).forEach((x) => delete dados[x]);
        },
      },
    },
    tabs: {
      async query(filtro = {}) {
        // consulta por URL (ex: página de áudios já aberta?) não acha nada; a aba ativa é o ticket
        return filtro.url ? [] : [{ id: 1, url: 'https://x.movidesk.com/ticket' }];
      },
      sendMessage(tabId, msg, cb) {
        setTimeout(() => cb(conteudo), 0);
      },
      async create() {},
      async update() {},
    },
    windows: { async update() {} },
    runtime: { openOptionsPage() {}, lastError: undefined, getURL: (p) => `chrome-extension://abc/${p}`, onMessage: { addListener() {} } },
    scripting: { async executeScript() { return [{ result: { success: true } }]; } },
  };
  w.ClipboardItem = class {
    constructor(o) {
      this.o = o;
    }
  };
  Object.defineProperty(w.navigator, 'clipboard', {
    value: {
      write: async (itens) => clipboard.push(Object.keys(itens[0].o)),
      writeText: async (t) => clipboard.push(['texto', t.length]),
    },
  });
  w.prompt = () => '1387768';
  w.confirm = () => true;
  w.addEventListener('error', (e) => erros.push(e.message));

  w.eval(js);
  const $ = (id) => w.document.getElementById(id);
  await esperar(() => $('status').textContent === 'Aguardando ação...');

  if (acao === 'capturar') {
    $('resumir').click();
    await esperar(() => /Resumo gerado|Limite diário|❌|⚠️|Limite da API|Muitas requisições/i.test($('status').textContent), 6000);
    await pausa(80);
  }
  return {
    w, $, erros, clipboard,
    resultado: {
      chamadas: mascarar(chamadas),
      armazenamento: mascarar(dados),
      status: $('status').textContent,
      statusClasse: $('status').className,
      resultadoHtml: $('resultado').innerHTML,
      contador: $('contador').textContent,
      botoes: { capturar: $('resumir').style.display, copiar: $('copiarResumo').style.display, apagar: $('apagarResumo').style.display },
      clipboard,
    },
  };
}

async function comparar(cenario) {
  const a = await rodar('base', cenario);
  const b = await rodar('atual', cenario);
  assert.equal(a.erros.length, 0, 'erro de script na versão base: ' + a.erros);
  assert.equal(b.erros.length, 0, 'erro de script na versão atual: ' + b.erros);
  return { a: a.resultado, b: b.resultado };
}

(async () => {
  await teste('chat: resumo bem-sucedido é idêntico ao da versão em produção', async () => {
    const { a, b } = await comparar({});
    const post = a.chamadas.find((c) => c.rel === '/resumidor/resumir');
    assert.ok(post, 'o pedido de resumo não foi feito (teste inválido)');
    assert.equal(post.corpo.texto, CHAT);
    assert.deepEqual(post.corpo.todosTecnicos, ['Tairony Cristian', 'Outro Tecnico']);
    assert.match(a.status, /Resumo gerado com sucesso/);
    assert.equal(a.armazenamento.historicoResumos.length, 1);
    assert.deepEqual(b, a);
  });

  await teste('chat: pedido ao servidor não ganhou nem perdeu campos (inclui prompt do chat)', async () => {
    const storage = { promptAtivo: 'custom', promptPersonalizado: 'PROMPT DO CHAT '.repeat(5), iaProvider: 'gemini', geminiModel: 'gemini-3.5-flash-lite', modoResumo: 'completo' };
    const { a, b } = await comparar({ storage });
    const pa = a.chamadas.find((c) => c.rel === '/resumidor/resumir').corpo;
    const pb = b.chamadas.find((c) => c.rel === '/resumidor/resumir').corpo;
    assert.deepEqual(Object.keys(pb).sort(), Object.keys(pa).sort());
    assert.equal(pb.promptCustom, 'PROMPT DO CHAT '.repeat(5));
    assert.equal(pb.geminiModel, 'gemini-3.5-flash-lite');
    assert.equal(pb.modo, 'completo');
    assert.deepEqual(b, a);
  });

  await teste('chat: copiar automaticamente e colar na documentação continuam iguais', async () => {
    const { a, b } = await comparar({ storage: { autoCopiar: true, autoColar: true, copiarImagens: false } });
    assert.ok(a.clipboard.length >= 1, 'deveria ter copiado');
    assert.deepEqual(b, a);
  });

  await teste('chat: fallback para outro modelo é mostrado igual', async () => {
    const corpo = { ...RESUMO_SERVIDOR, modeloUsado: 'gemini-3.5-flash-lite', modeloSolicitado: 'gemini-2.5-flash' };
    const { a, b } = await comparar({ servidor: { status: 200, corpo } });
    assert.match(a.status, /fallback/);
    assert.deepEqual(b, a);
  });

  await teste('chat: cota diária esgotada mostra a mesma mensagem', async () => {
    const { a, b } = await comparar({ servidor: { status: 429, corpo: { detail: 'x', quota_type: 'daily', retry_after: null } } });
    assert.match(a.status, /Limite diário/);
    assert.deepEqual(b, a);
  });

  await teste('chat: captura sem resposta ou curta mostra os mesmos erros', async () => {
    for (const conteudo of [null, { success: false, chat: 'Não achei o chat' }, { ...RESPOSTA_CONTEUDO, chat: 'curto' }]) {
      const { a, b } = await comparar({ conteudo });
      assert.match(a.status, /❌/);
      assert.deepEqual(b, a);
    }
  });

  await teste('histórico: guarda até 20 itens e, fora isso, o armazenamento é idêntico', async () => {
    const antigos = Array.from({ length: 25 }, (_, i) => ({ resumoOriginal: `resumo antigo ${i}`, resumoHtml: '', razaoSocial: `cliente ${i}`, numero: String(i), iaUsada: 'gemini', hora: '09:00', data: '19/12/2026' }));
    const a = (await rodar('base', { storage: { historicoResumos: antigos } })).resultado;
    const b = (await rodar('atual', { storage: { historicoResumos: antigos } })).resultado;
    const ha = a.armazenamento.historicoResumos;
    const hb = b.armazenamento.historicoResumos;
    assert.equal(hb.length, 20, 'o histórico atual guarda 20 itens');
    assert.match(hb[0].resumoOriginal, /PROBLEMA RELATADO/, 'o resumo novo entra no topo');
    const n = Math.min(ha.length, hb.length);
    assert.deepEqual(hb.slice(0, n), ha.slice(0, n), 'os itens que as duas versões guardam devem ser iguais');
    const { historicoResumos: _a, ...restoA } = a.armazenamento;
    const { historicoResumos: _b, ...restoB } = b.armazenamento;
    assert.deepEqual(restoB, restoA, 'fora o histórico, o armazenamento deve ser idêntico');
    assert.deepEqual({ ...b, armazenamento: null }, { ...a, armazenamento: null });
  });

  await teste('histórico: item de chat é exibido igual nas duas versões', async () => {
    const item = { resumoOriginal: '🔴 PROBLEMA RELATADO:\n* **PDV** ok.', resumoHtml: '', razaoSocial: 'LOJA X', numero: '555', iaUsada: 'gemini-2.5-flash', hora: '08:11', data: '20/12/2026' };
    const lerHist = async (v) => {
      const p = await rodar(v, { storage: { historicoResumos: [item] }, acao: 'nenhuma' });
      p.$('tabHistorico').click();
      await pausa();
      return ['histRazaoSocial', 'histTicket', 'histIA', 'histHora', 'histResumo', 'historicoIndice'].map((id) => p.$(id).innerHTML);
    };
    assert.deepEqual(await lerHist('atual'), await lerHist('base'));
  });

  await teste('histórico: resumo de ligação aparece, e o ticket pode ser preenchido', async () => {
    const ligacao = {
      tipo: 'ligacao', resumoOriginal: '🔴 PROBLEMA RELATADO:\n* **PDV** com rejeição.\n\n🟢 SOLUÇÃO APRESENTADA:\n* **Orientação prestada.**',
      resumoHtml: '', razaoSocial: '📞 Ligação (31) 90000-0001', numero: '', iaUsada: 'gemini-3.5-flash-lite', hora: '08:13', data: '20/12/2026',
    };
    const chat = { resumoOriginal: 'resumo de chat', resumoHtml: '', razaoSocial: 'LOJA X', numero: '555', iaUsada: 'gemini', hora: '07:00', data: '20/12/2026' };
    const p = await rodar('atual', { storage: { historicoResumos: [ligacao, chat] }, acao: 'nenhuma' });
    p.$('tabHistorico').click();
    await pausa();
    assert.equal(p.$('histRazaoSocial').textContent, '📞 Ligação (31) 90000-0001');
    assert.equal(p.$('histTicket').textContent, '—');
    assert.equal(p.$('histIA').textContent, '✨ Gemini 3.5 Lite');
    assert.equal(p.$('histHora').textContent, '20/12/2026 08:13');
    assert.match(p.$('histResumo').innerHTML, /<b>PDV<\/b>/);
    assert.equal(p.$('historicoIndice').textContent, '1 / 2');

    p.$('histTicket').click(); // prompt() devolve 1387768
    await pausa();
    assert.equal(p.$('histTicket').textContent, '#1387768');

    p.$('btnHistProximo').click(); // o item de chat segue normal
    await pausa();
    assert.equal(p.$('histRazaoSocial').textContent, 'LOJA X');
    assert.equal(p.$('histTicket').textContent, '#555');
  });

  await teste('popup: o botão Áudios abre a página de áudios e não interfere nas abas do chat', async () => {
    const aberturas = [];
    const p = await rodar('atual', { acao: 'nenhuma' });
    p.w.chrome.tabs.create = async (o) => aberturas.push(o.url);
    p.w.close = () => {};
    p.$('abrirAudios').click();
    await esperar(() => aberturas.length === 1);
    assert.equal(aberturas[0], 'chrome-extension://abc/audio/audio.html');
    assert.equal(p.$('abaResumir').classList.contains('active'), true);
    assert.equal(p.$('tabResumir').classList.contains('active'), true);
    p.$('tabHistorico').click();
    await pausa();
    assert.equal(p.$('abaHistorico').classList.contains('active'), true);
  });

  console.log(`${aprovados} testes aprovados, ${falhas.length} com falha (referência: ${BASE})`);
  falhas.forEach((f) => console.log('FALHOU: ' + f));
  process.exit(falhas.length ? 1 : 0);
})();
