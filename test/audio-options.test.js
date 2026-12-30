/**
 * Testes da aba "Áudio" das configurações, carregada JUNTO com o options.js real.
 * Garante duas coisas: a aba nova funciona, e nada do que já existia na página de opções
 * (abas, salvar Geral, prompts do chat) foi afetado por ela.
 *
 * Requer jsdom (não faz parte do projeto):
 *   npm install jsdom --prefix <pasta>   e   set JSDOM_DIR=<pasta>\node_modules\jsdom
 * Uso: node test/audio-options.test.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pasta, ArquivoSolto, bancoFalso } = require('./fake-fs.js');

const { JSDOM, VirtualConsole } = require(process.env.JSDOM_DIR || 'jsdom');

const EXT = path.join(__dirname, '..', 'extension');
const HTML = fs.readFileSync(path.join(EXT, 'options', 'options.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const OPTIONS_JS = fs.readFileSync(path.join(EXT, 'options', 'options.js'), 'utf8').replace(/^import .*$/m, ''); // ESTADOS não é usado
const PASTA_JS = fs.readFileSync(path.join(EXT, 'audio', 'pasta.js'), 'utf8');
const CALLLOG_JS = fs.readFileSync(path.join(EXT, 'audio', 'call-log.js'), 'utf8');
const CALL_LOG_DB = fs.readFileSync(path.join(__dirname, 'fixtures', 'call_log_exemplo.db'));
const AUDIO_OPTIONS_JS = fs.readFileSync(path.join(EXT, 'options', 'audio-options.js'), 'utf8');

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
const pausa = (ms = 25) => new Promise((r) => setTimeout(r, ms));
async function esperar(cond, ms = 3000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('esperar() estourou o tempo');
}

const PROMPT_PADRAO_AUDIO = 'PROMPT PADRÃO DO ÁUDIO com {ultimo_tecnico}. '.repeat(4);

/**
 * Abre options.html como no Chrome: os scripts comuns (pasta.js e audio-options.js) rodam logo,
 * e o options.js (módulo) roda depois, com sua própria inicialização assíncrona.
 */
async function abrir({ storage = {}, hash = '', handle = null, confirmacoes = [], semSeletorDePasta = false, servidorOffline = false, historico = null, arquivoEscolhido = null } = {}) {
  const url = `chrome-extension://abc/options/options.html${hash}`;
  const dom = new JSDOM(HTML, { url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  const dados = JSON.parse(JSON.stringify(storage));
  const chavesGravadas = new Set();
  const cliques = { confirm: [], fetch: [] };

  w.chrome = {
    storage: {
      local: {
        async get(chaves) {
          if (chaves === null) return JSON.parse(JSON.stringify(dados));
          const out = {};
          (Array.isArray(chaves) ? chaves : [chaves]).forEach((k) => k in dados && (out[k] = JSON.parse(JSON.stringify(dados[k]))));
          return out;
        },
        async set(o) {
          Object.keys(o).forEach((k) => chavesGravadas.add(k));
          Object.assign(dados, JSON.parse(JSON.stringify(o)));
        },
        async clear() {
          Object.keys(dados).forEach((k) => delete dados[k]);
        },
        async remove(k) {
          (Array.isArray(k) ? k : [k]).forEach((x) => delete dados[x]);
        },
      },
    },
    tabs: { async query() { return []; }, sendMessage: async () => {} },
    runtime: { getURL: (p) => `chrome-extension://abc/${p}` },
  };
  w.confirm = (m) => {
    cliques.confirm.push(m);
    return confirmacoes.length ? confirmacoes.shift() : true;
  };
  w.fetch = async (u) => {
    cliques.fetch.push(u);
    if (servidorOffline) throw new Error('offline');
    if (u.endsWith('/resumidor/prompt-audio')) return { ok: true, json: async () => ({ prompt: PROMPT_PADRAO_AUDIO }) };
    if (u.endsWith('/resumidor/prompt-default')) return { ok: true, json: async () => ({ prompt: 'PROMPT PADRÃO DO CHAT '.repeat(5) }) };
    throw new Error('rota inesperada ' + u);
  };
  w.indexedDB = bancoFalso(handle, historico);
  if (!semSeletorDePasta) w.showDirectoryPicker = async () => handle;
  // Seletor de arquivo: devolve o arquivo combinado no teste (ou simula o usuário cancelando)
  w.showOpenFilePicker = async () => {
    if (!arquivoEscolhido) throw Object.assign(new Error('cancelado'), { name: 'AbortError' });
    return [arquivoEscolhido];
  };
  const erros = [];
  w.addEventListener('error', (e) => erros.push(e.message));

  w.eval(CALLLOG_JS);
  w.eval(PASTA_JS);
  w.eval(AUDIO_OPTIONS_JS); // antes do options.js, como no navegador
  w.eval(OPTIONS_JS);
  const $ = (id) => w.document.getElementById(id);
  await esperar(() => $('audPromptCount').textContent !== '' && $('audModeloInfo').textContent !== '');
  await pausa(30); // deixa o options.js terminar a inicialização
  return { w, $, dados, chavesGravadas, cliques, erros, banco: w.indexedDB };
}

const CHAT_PADRAO = {
  modoResumo: 'completo', iaProvider: 'groq', geminiModel: 'gemini-3.5-flash-lite',
  autoCopiar: true, autoColar: true, copiarImagens: true, notificacoes: false,
  promptAtivo: 'custom', promptPersonalizado: 'PROMPT DO CHAT QUE JÁ EXISTE '.repeat(3),
  serverUrl: 'https://exemplo.up.railway.app', modoDesenvolvedor: false,
};

(async () => {
  // ─────────────────────────────────────────────
  // O que já existia continua igual
  // ─────────────────────────────────────────────
  await teste('todas as abas (as antigas e a nova) trocam ao clicar', async () => {
    const p = await abrir();
    assert.equal(p.erros.length, 0, p.erros.join(';'));
    const abas = [...p.w.document.querySelectorAll('.tab-btn')].map((b) => b.dataset.tab);
    assert.deepEqual(abas, ['geral', 'servidor', 'prompts', 'audio', 'avancado', 'sobre']);
    for (const aba of abas) {
      await esperar(() => {
        p.w.document.querySelector(`.tab-btn[data-tab="${aba}"]`).click();
        return p.$(`tab-${aba}`).classList.contains('active');
      });
      const ativas = [...p.w.document.querySelectorAll('.tab-content.active')].map((s) => s.id);
      assert.deepEqual(ativas, [`tab-${aba}`], `só a aba ${aba} deve estar ativa`);
    }
  });

  await teste('aba Geral: salvar grava as mesmas chaves de sempre e nenhuma de áudio', async () => {
    const p = await abrir({ storage: CHAT_PADRAO });
    p.$('iaProviderInfo'); // existe
    p.w.document.querySelector('input[name="iaProvider"][value="gemini"]').click();
    p.w.document.querySelector('input[name="geminiModel"][value="gemini-3.5-flash-lite"]').click();
    p.$('btnSalvarGeral').click();
    await esperar(() => p.chavesGravadas.has('iaProvider'));
    assert.equal(p.dados.iaProvider, 'gemini');
    assert.equal(p.dados.geminiModel, 'gemini-3.5-flash-lite');
    for (const k of ['modoResumo', 'autoCopiar', 'autoColar', 'notificacoes']) assert.ok(p.chavesGravadas.has(k), k);
    assert.deepEqual([...p.chavesGravadas].filter((k) => /^audio/i.test(k)), []);
  });

  await teste('aba Prompts (chat): carrega, valida e salva sem tocar nas chaves de áudio', async () => {
    const p = await abrir({ storage: CHAT_PADRAO });
    assert.equal(p.$('promptSelector').value, 'custom');
    assert.equal(p.$('promptCustom').value, CHAT_PADRAO.promptPersonalizado);
    p.$('promptCustom').value = 'NOVO PROMPT DO CHAT '.repeat(5);
    p.$('btnSalvarPrompt').click();
    await esperar(() => p.chavesGravadas.has('promptPersonalizado'));
    assert.equal(p.dados.promptAtivo, 'custom');
    assert.equal(p.dados.promptPersonalizado, 'NOVO PROMPT DO CHAT '.repeat(5));
    assert.deepEqual([...p.chavesGravadas].filter((k) => /^audio/i.test(k)), []);
  });

  await teste('aba Prompts (chat): restaurar padrão continua buscando o prompt do CHAT', async () => {
    const p = await abrir({ storage: CHAT_PADRAO, confirmacoes: [true] });
    p.$('btnResetPrompt').click();
    await esperar(() => p.$('promptCustom').value.startsWith('PROMPT PADRÃO DO CHAT'));
    assert.ok(p.cliques.fetch.some((u) => u.endsWith('/resumidor/prompt-default')));
    assert.ok(!p.cliques.fetch.some((u) => u.endsWith('/resumidor/prompt-audio')));
  });

  await teste('Exportar configurações continua funcionando com a aba nova instalada', async () => {
    const p = await abrir({ storage: { ...CHAT_PADRAO, audioPrefs: { unificar: false } } });
    assert.ok(p.$('btnExportar'));
    assert.ok(p.$('btnLimparCache'));
    assert.ok(p.$('btnResetContador'));
  });

  // ─────────────────────────────────────────────
  // Aba Áudio
  // ─────────────────────────────────────────────
  await teste('aba Áudio: avisa que é preciso ter a IA do Gemini (e o aviso fica dentro da aba)', async () => {
    const p = await abrir();
    const aviso = p.$('audAvisoGemini');
    assert.ok(aviso, 'o aviso deveria existir');
    assert.ok(p.$('tab-audio').contains(aviso), 'o aviso deve estar na aba Áudio');
    assert.match(aviso.textContent, /necessário ter a IA do Gemini/);
    assert.match(aviso.textContent, /GEMINI_API_KEY/);
    for (const outra of ['geral', 'servidor', 'prompts', 'avancado', 'sobre']) {
      assert.ok(!p.$(`tab-${outra}`).contains(aviso), `o aviso não pode aparecer na aba ${outra}`);
    }
  });

  await teste('aba Áudio: valores iniciais (padrões) e informação do modelo da aba Geral', async () => {
    const p = await abrir({ storage: { geminiModel: 'gemini-3.5-flash-lite' } });
    assert.equal(p.$('audUnificar').checked, true);
    assert.equal(p.$('audCopiar').checked, true);
    assert.equal(p.$('audApagar').checked, false);
    assert.equal(p.$('audModelo').value, 'gemini-3.5-flash');
    assert.equal(p.$('audPromptAtivo').value, 'default');
    assert.equal(p.$('audEditorPrompt').style.display, 'none');
    assert.match(p.$('audModeloInfo').textContent, /Gemini 3\.5 Flash-Lite/);
    assert.equal(p.$('audPastaStatus').textContent, 'nenhuma pasta configurada');
  });

  await teste('aba Áudio: carrega o que foi salvo', async () => {
    const p = await abrir({
      storage: {
        audioPrefs: { unificar: false, copiar: false, apagarOriginal: true, apagarSemCopiaConfirmado: true, modelo: 'gemini-3.5-flash-lite', periodo: 30 },
        audioPromptAtivo: 'custom', audioPromptPersonalizado: 'prompt do áudio '.repeat(5),
      },
    });
    assert.equal(p.$('audUnificar').checked, false);
    assert.equal(p.$('audCopiar').checked, false);
    assert.equal(p.$('audApagar').checked, true);
    assert.equal(p.$('audModelo').value, 'gemini-3.5-flash-lite');
    assert.equal(p.$('audPromptAtivo').value, 'custom');
    assert.equal(p.$('audEditorPrompt').style.display, 'block');
    assert.equal(p.$('audPromptCustom').value, 'prompt do áudio '.repeat(5));
  });

  await teste('aba Áudio: salvar grava SÓ chaves de áudio e preserva o período da página', async () => {
    const p = await abrir({ storage: { ...CHAT_PADRAO, audioPrefs: { periodo: 30, unificar: true } } });
    p.$('audUnificar').checked = false;
    p.$('audModelo').value = 'gemini-2.5-flash';
    p.$('audBtnSalvar').click();
    await esperar(() => p.chavesGravadas.has('audioPrefs'));
    assert.deepEqual([...p.chavesGravadas].sort(), ['audioPrefs', 'audioPromptAtivo', 'audioPromptPersonalizado']);
    assert.equal(p.dados.audioPrefs.unificar, false);
    assert.equal(p.dados.audioPrefs.modelo, 'gemini-2.5-flash');
    assert.equal(p.dados.audioPrefs.periodo, 30, 'o período escolhido na página não pode ser perdido');
    for (const [k, v] of Object.entries(CHAT_PADRAO)) assert.deepEqual(p.dados[k], v, `a chave do chat "${k}" foi alterada`);
  });

  await teste('aba Áudio: "mesmo" antigo (sem marcador) aparece como 3.5 Flash; "mesmo" explícito é mantido', async () => {
    const antigo = await abrir({ storage: { audioPrefs: { modelo: 'mesmo' } } });
    assert.equal(antigo.$('audModelo').value, 'gemini-3.5-flash');
    const explicito = await abrir({ storage: { audioPrefs: { modelo: 'mesmo', modeloVersao: 2 } } });
    assert.equal(explicito.$('audModelo').value, 'mesmo');
  });

  await teste('aba Áudio: salvar "mesmo" grava o marcador modeloVersao 2 (escolha explícita)', async () => {
    const p = await abrir({ storage: { ...CHAT_PADRAO } });
    p.$('audModelo').value = 'mesmo';
    p.$('audBtnSalvar').click();
    await esperar(() => p.chavesGravadas.has('audioPrefs'));
    assert.equal(p.dados.audioPrefs.modelo, 'mesmo');
    assert.equal(p.dados.audioPrefs.modeloVersao, 2);
  });

  await teste('aba Áudio: o seletor lista o 3.5 Flash primeiro', async () => {
    const p = await abrir({});
    assert.equal(p.$('audModelo').options[0].value, 'gemini-3.5-flash');
  });

  // ── histórico do MicroSIP (empresa do cliente) ──
  const logOk = () => new ArquivoSolto('call_log.db', CALL_LOG_DB);

  await teste('histórico do MicroSIP: sem arquivo, a seção mostra "nenhum arquivo" e só o essencial', async () => {
    const p = await abrir({});
    assert.equal(p.$('audHistoricoStatus').textContent, 'nenhum arquivo configurado');
    assert.equal(p.$('audBtnRemoverHistorico').style.display, 'none');
    assert.equal(p.$('audBtnPermitirHistorico').style.display, 'none');
  });

  await teste('histórico do MicroSIP: avisa o prazo de 90 dias e o limite de ~1.000 chamadas do MicroSIP', async () => {
    const p = await abrir({});
    const grupo = p.$('audBtnEscolherHistorico').closest('.setting-group').textContent;
    assert.match(grupo, /90 dias/);
    assert.match(grupo, /1\.000 chamadas/);
    assert.match(grupo, /não é enviado ao servidor nem à IA/);
  });

  await teste('histórico do MicroSIP: escolher arquivo válido guarda, avisa a página de áudios e mostra o período', async () => {
    const p = await abrir({ arquivoEscolhido: logOk() });
    p.$('audBtnEscolherHistorico').click();
    await esperar(() => /404 chamadas/.test(p.$('audHistoricoStatus').textContent));
    assert.ok(p.banco.store.has('historico-microsip'));
    assert.ok(p.dados.audioHistoricoAtualizadoEm > 0);
    assert.equal(p.$('audBtnRemoverHistorico').style.display, '');
    assert.deepEqual([...p.chavesGravadas], ['audioHistoricoAtualizadoEm']);
  });

  await teste('histórico do MicroSIP: baixar o script entrega o .bat do atalho e avisa como usar', async () => {
    const p = await abrir({});
    const blobs = [];
    p.w.URL.createObjectURL = (b) => (blobs.push(b), 'blob:teste');
    p.w.URL.revokeObjectURL = () => {};
    const nomes = [];
    const orig = p.w.HTMLAnchorElement.prototype.click;
    p.w.HTMLAnchorElement.prototype.click = function () {
      nomes.push(this.download);
    };
    p.$('audBtnBaixarScript').click();
    await esperar(() => blobs.length === 1);
    p.w.HTMLAnchorElement.prototype.click = orig;
    assert.deepEqual(nomes, ['chatsum-criar-atalho-historico.bat']);
    const texto = Buffer.from(await blobs[0].arrayBuffer()).toString('utf8');
    assert.match(texto, /mklink \/H/);
    assert.match(texto, /C:\\ChatSum/);
    await esperar(() => /baixado/.test(p.$('toast').textContent));
    assert.match(p.$('audBtnBaixarScript').textContent, /criar o atalho/);
    assert.equal(p.$('audHistoricoAjuda').style.display, 'none');
  });

  await teste('histórico do MicroSIP: status mostra a data da última chamada (para notar atalho parado)', async () => {
    const p = await abrir({ historico: logOk() });
    await esperar(() => /404 chamadas/.test(p.$('audHistoricoStatus').textContent));
    assert.match(p.$('audHistoricoStatus').textContent, /última chamada: \d{2}\/\d{2}\/\d{2,4},? \d{2}:\d{2}/);
  });

  await teste('histórico do MicroSIP: arquivo ilegível troca o botão para "recriar o atalho" e explica', async () => {
    const ruim = new ArquivoSolto('call_log.db', Buffer.from('isto não é um banco de dados '.repeat(20)));
    const p = await abrir({ historico: ruim });
    await esperar(() => /⚠️/.test(p.$('audHistoricoStatus').textContent));
    assert.match(p.$('audBtnBaixarScript').textContent, /recriar o atalho/);
    assert.equal(p.$('audHistoricoAjuda').style.display, 'block');
    assert.match(p.$('audHistoricoAjuda').textContent, /apaga só o atalho antigo/);
  });

  await teste('histórico do MicroSIP: ao escolher, o caminho padrão vai para a área de transferência', async () => {
    const p = await abrir({ arquivoEscolhido: null });
    const copiados = [];
    Object.defineProperty(p.w.navigator, 'clipboard', { value: { writeText: async (t) => copiados.push(t) }, configurable: true });
    p.$('audBtnEscolherHistorico').click();
    await esperar(() => copiados.length === 1);
    assert.equal(copiados[0], 'C:\\ChatSum\\call_log.db');
    await esperar(() => /Caminho copiado \(C:\\ChatSum\\call_log\.db\)/.test(p.$('toast').textContent));
  });

  await teste('histórico do MicroSIP: sem acesso à área de transferência o seletor abre do mesmo jeito', async () => {
    const ok = logOk();
    const p = await abrir({ arquivoEscolhido: ok });
    Object.defineProperty(p.w.navigator, 'clipboard', { value: { writeText: async () => { throw new Error('negado'); } }, configurable: true });
    p.$('audBtnEscolherHistorico').click();
    await esperar(() => /404 chamadas/.test(p.$('audHistoricoStatus').textContent));
    assert.ok(p.banco.store.has('historico-microsip'));
  });

  await teste('histórico do MicroSIP: arquivo que não é o call_log.db não é guardado', async () => {
    const ruim = new ArquivoSolto('outro.db', Buffer.from('isto não é um banco de dados '.repeat(20)));
    const p = await abrir({ arquivoEscolhido: ruim });
    p.$('audBtnEscolherHistorico').click();
    await esperar(() => /não serve/.test(p.$('toast').textContent));
    assert.ok(!p.banco.store.has('historico-microsip'));
    assert.equal(p.$('audHistoricoStatus').textContent, 'nenhum arquivo configurado');
  });

  await teste('histórico do MicroSIP: cancelar o seletor não muda nada', async () => {
    const p = await abrir({ arquivoEscolhido: null });
    p.$('audBtnEscolherHistorico').click();
    await pausa(60);
    assert.ok(!p.banco.store.has('historico-microsip'));
    assert.equal(p.chavesGravadas.size, 0);
  });

  await teste('histórico do MicroSIP: já configurado mostra o status; sem permissão aparece o botão', async () => {
    const arq = logOk();
    const p = await abrir({ historico: arq });
    await esperar(() => /call_log\.db: 404 chamadas/.test(p.$('audHistoricoStatus').textContent));
    const sem = logOk();
    sem.permissao = 'prompt';
    const q = await abrir({ historico: sem });
    await esperar(() => /pede permissão/.test(q.$('audHistoricoStatus').textContent));
    assert.match(q.$('audHistoricoStatus').textContent, /pede permissão/);
    assert.equal(q.$('audBtnPermitirHistorico').style.display, '');
    q.$('audBtnPermitirHistorico').click();
    await esperar(() => /404 chamadas/.test(q.$('audHistoricoStatus').textContent));
  });

  await teste('histórico do MicroSIP: deixar de usar confirma e só esquece o arquivo', async () => {
    const arq = logOk();
    const p = await abrir({ historico: arq, confirmacoes: [false] });
    await esperar(() => /404 chamadas/.test(p.$('audHistoricoStatus').textContent));
    p.$('audBtnRemoverHistorico').click();
    await pausa(40);
    assert.ok(p.banco.store.has('historico-microsip'), 'recusou: continua configurado');
    p.cliques.confirm.length = 0;
    const q = await abrir({ historico: arq });
    await esperar(() => /404 chamadas/.test(q.$('audHistoricoStatus').textContent));
    q.$('audBtnRemoverHistorico').click();
    await esperar(() => q.$('audHistoricoStatus').textContent === 'nenhum arquivo configurado');
    assert.match(q.cliques.confirm[0], /não será apagado/);
    assert.ok(!q.banco.store.has('historico-microsip'));
  });

  await teste('histórico do MicroSIP: apagar nomes guardados confirma, remove só audioEmpresas e avisa a página', async () => {
    const p = await abrir({ storage: { ...CHAT_PADRAO, audioEmpresas: { '20270101100000|31900000001': 'A', '20270101110000|31900000002': 'B' } } });
    p.$('audBtnLimparEmpresas').click();
    await esperar(() => !('audioEmpresas' in p.dados));
    assert.match(p.cliques.confirm[0], /2 nome\(s\)/);
    assert.ok(p.dados.audioHistoricoAtualizadoEm > 0);
    for (const [k, v] of Object.entries(CHAT_PADRAO)) assert.deepEqual(p.dados[k], v, `a chave do chat "${k}" foi alterada`);
  });

  await teste('histórico do MicroSIP: sem nomes guardados não pergunta nada', async () => {
    const p = await abrir({});
    p.$('audBtnLimparEmpresas').click();
    await pausa(60);
    assert.equal(p.cliques.confirm.length, 0);
  });

  await teste('aba Áudio: apagar original pede confirmação e recusar desfaz', async () => {
    const p = await abrir({ confirmacoes: [false] });
    p.$('audApagar').click();
    assert.match(p.cliques.confirm[0], /Lixeira/);
    assert.equal(p.$('audApagar').checked, false);
  });

  await teste('aba Áudio: apagar original com a cópia desligada avisa que o áudio será perdido', async () => {
    const p = await abrir({ confirmacoes: [true, true] });
    p.$('audCopiar').checked = false;
    p.$('audCopiar').dispatchEvent(new p.w.Event('change'));
    p.$('audApagar').click();
    assert.match(p.cliques.confirm.at(-1), /PERDIDO/);
    p.$('audBtnSalvar').click();
    await esperar(() => p.chavesGravadas.has('audioPrefs'));
    assert.equal(p.dados.audioPrefs.apagarOriginal, true);
    assert.equal(p.dados.audioPrefs.copiar, false);
    assert.equal(p.dados.audioPrefs.apagarSemCopiaConfirmado, true);
  });

  await teste('aba Áudio: desligar a cópia com "apagar" ativo pede confirmação e pode ser recusado', async () => {
    const p = await abrir({ storage: { audioPrefs: { apagarOriginal: true } }, confirmacoes: [false] });
    p.$('audCopiar').click();
    assert.match(p.cliques.confirm[0], /PERDIDO/);
    assert.equal(p.$('audCopiar').checked, true);
  });

  await teste('aba Áudio: religar a cópia limpa a confirmação de "apagar sem cópia"', async () => {
    const p = await abrir({ storage: { audioPrefs: { copiar: false, apagarOriginal: true, apagarSemCopiaConfirmado: true } } });
    p.$('audCopiar').click(); // religa
    p.$('audBtnSalvar').click();
    await esperar(() => p.chavesGravadas.has('audioPrefs'));
    assert.equal(p.dados.audioPrefs.apagarSemCopiaConfirmado, false);
  });

  // ── prompt do áudio ──
  await teste('prompt do áudio: ao escolher "Personalizado" começa do prompt padrão do áudio', async () => {
    const p = await abrir();
    p.$('audPromptAtivo').value = 'custom';
    p.$('audPromptAtivo').dispatchEvent(new p.w.Event('change'));
    await esperar(() => p.$('audPromptCustom').value === PROMPT_PADRAO_AUDIO);
    assert.equal(p.$('audEditorPrompt').style.display, 'block');
    assert.ok(p.cliques.fetch.some((u) => u.endsWith('/resumidor/prompt-audio')));
    assert.equal(p.$('audPromptCount').textContent, PROMPT_PADRAO_AUDIO.length.toLocaleString('pt-BR'));
    assert.equal(p.dados.audioPromptPadraoCache, PROMPT_PADRAO_AUDIO);
  });

  await teste('prompt do áudio: salvar personalizado grava só as chaves do áudio', async () => {
    const p = await abrir({ storage: CHAT_PADRAO });
    p.$('audPromptAtivo').value = 'custom';
    p.$('audPromptAtivo').dispatchEvent(new p.w.Event('change'));
    await esperar(() => p.$('audPromptCustom').value !== '');
    p.$('audPromptCustom').value = 'Meu prompt de ligações com {ultimo_tecnico}, bem objetivo. '.repeat(2);
    p.$('audBtnSalvar').click();
    await esperar(() => p.chavesGravadas.has('audioPromptAtivo'));
    assert.equal(p.dados.audioPromptAtivo, 'custom');
    assert.equal(p.dados.audioPromptPersonalizado, 'Meu prompt de ligações com {ultimo_tecnico}, bem objetivo. '.repeat(2));
    assert.equal(p.dados.promptAtivo, 'custom', 'o prompt do chat não pode ser tocado');
    assert.equal(p.dados.promptPersonalizado, CHAT_PADRAO.promptPersonalizado);
  });

  await teste('prompt do áudio: personalizado curto demais não é salvo', async () => {
    const p = await abrir({ storage: { audioPrefs: { unificar: true } } });
    p.$('audPromptAtivo').value = 'custom';
    p.$('audPromptAtivo').dispatchEvent(new p.w.Event('change'));
    await esperar(() => p.$('audPromptCustom').value !== '');
    p.$('audPromptCustom').value = 'curto';
    p.$('audBtnSalvar').click();
    await pausa(60);
    assert.ok(!p.chavesGravadas.has('audioPrefs'), 'nada deve ser gravado');
    assert.match(p.w.document.getElementById('toast').textContent, /muito curto/);
  });

  await teste('prompt do áudio: validar mostra o resultado', async () => {
    const p = await abrir();
    p.$('audPromptAtivo').value = 'custom';
    p.$('audPromptAtivo').dispatchEvent(new p.w.Event('change'));
    await esperar(() => p.$('audPromptCustom').value !== '');
    p.$('audBtnValidar').click();
    assert.match(p.$('audPromptStatus').textContent, /Prompt válido/);
    p.$('audPromptCustom').value = 'x'.repeat(10001);
    p.$('audBtnValidar').click();
    assert.match(p.$('audPromptStatus').textContent, /muito longo/);
  });

  await teste('prompt do áudio: restaurar padrão busca o prompt do ÁUDIO e pede confirmação', async () => {
    const p = await abrir({ storage: { audioPromptAtivo: 'custom', audioPromptPersonalizado: 'prompt antigo '.repeat(6) }, confirmacoes: [true] });
    p.$('audBtnRestaurar').click();
    await esperar(() => p.$('audPromptCustom').value === PROMPT_PADRAO_AUDIO);
    assert.match(p.cliques.confirm[0], /perdidas/);
    assert.ok(!p.cliques.fetch.some((u) => u.endsWith('/resumidor/prompt-default')), 'não pode buscar o prompt do chat');
  });

  await teste('prompt do áudio: servidor offline usa a última versão conhecida', async () => {
    const p = await abrir({
      storage: { audioPromptAtivo: 'custom', audioPromptPersonalizado: 'prompt antigo '.repeat(6), audioPromptPadraoCache: 'PADRÃO EM CACHE '.repeat(5) },
      confirmacoes: [true],
      servidorOffline: true,
    });
    p.$('audBtnRestaurar').click();
    await esperar(() => p.$('audPromptCustom').value === 'PADRÃO EM CACHE '.repeat(5));
  });

  // ── pasta ──
  await teste('pasta: escolher guarda a pasta e avisa a página de áudios', async () => {
    const handle = new Pasta();
    const p = await abrir({ handle: null });
    p.w.showDirectoryPicker = async () => handle;
    p.$('audBtnEscolherPasta').click();
    await esperar(() => p.chavesGravadas.has('audioPastaAtualizadaEm'));
    await esperar(() => /Recordings/.test(p.$('audPastaStatus').textContent));
    assert.equal(p.w.indexedDB.store.get('gravacoes'), handle);
    assert.deepEqual([...p.chavesGravadas], ['audioPastaAtualizadaEm']);
  });

  await teste('pasta: cancelar o seletor não altera nada', async () => {
    const p = await abrir();
    p.w.showDirectoryPicker = async () => {
      throw Object.assign(new Error('cancelou'), { name: 'AbortError' });
    };
    p.$('audBtnEscolherPasta').click();
    await pausa(60);
    assert.equal(p.chavesGravadas.size, 0);
    assert.equal(p.$('audPastaStatus').textContent, 'nenhuma pasta configurada');
  });

  await teste('pasta: sem permissão mostra o botão e permitir libera', async () => {
    const handle = new Pasta();
    handle.permissao = 'prompt';
    const p = await abrir({ handle });
    await esperar(() => p.$('audBtnPermitir').style.display !== 'none');
    assert.match(p.$('audPastaStatus').textContent, /pede permissão/);
    p.$('audBtnPermitir').click();
    await esperar(() => /✅ Recordings/.test(p.$('audPastaStatus').textContent));
    assert.equal(p.$('audBtnPermitir').style.display, 'none');
  });

  await teste('pasta: navegador sem seletor de pastas desativa o botão com aviso', async () => {
    const p = await abrir({ semSeletorDePasta: true });
    assert.equal(p.$('audBtnEscolherPasta').disabled, true);
  });

  // ── atalho vindo da página de áudios ──
  await teste('abrir com #audio já mostra a aba Áudio (e as outras ficam fechadas)', async () => {
    const p = await abrir({ hash: '#audio' });
    assert.equal(p.$('tab-audio').classList.contains('active'), true);
    assert.equal(p.$('tab-geral').classList.contains('active'), false);
    const ativos = [...p.w.document.querySelectorAll('.tab-btn.active')].map((b) => b.dataset.tab);
    assert.deepEqual(ativos, ['audio']);
  });

  await teste('com a página já aberta, mudar o hash para #audio troca a aba', async () => {
    const p = await abrir();
    assert.equal(p.$('tab-geral').classList.contains('active'), true);
    p.w.location.hash = '#audio';
    await esperar(() => p.$('tab-audio').classList.contains('active'));
    assert.equal(p.$('tab-geral').classList.contains('active'), false);
  });

  await teste('sem #audio a página abre na aba Geral, como sempre', async () => {
    const p = await abrir();
    assert.equal(p.$('tab-geral').classList.contains('active'), true);
    assert.equal(p.$('tab-audio').classList.contains('active'), false);
  });

  console.log(`${aprovados} testes aprovados, ${falhas.length} com falha`);
  falhas.forEach((f) => console.log('FALHOU: ' + f));
  process.exit(falhas.length ? 1 : 0);
})();
