/**
 * Aba "Áudio" das configurações.
 *
 * Independente do resto da página de opções: lê e grava SOMENTE chaves do áudio
 * (audioPrefs, audioPromptAtivo, audioPromptPersonalizado, audioPromptPadraoCache, audioPastaAtualizadaEm).
 * Só LÊ geminiModel (modelo da aba Geral) e dados do servidor; nunca grava nas chaves do chat.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  if (!$('tab-audio')) return;

  const PASTA = window.PastaGravacoes;
  const PADRAO = {
    unificar: true,
    copiar: true,
    apagarOriginal: false,
    apagarSemCopiaConfirmado: false,
    periodo: 7,
    modelo: 'gemini-3.5-flash', // padrão do áudio; 'mesmo' só vale se escolhido (modeloVersao 2)
  };
  const NOMES_MODELOS = {
    'gemini-3.5-flash': 'Gemini 3.5 Flash',
    'gemini-2.5-flash': 'Gemini 2.5 Flash',
    'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  };
  const PROMPT_MIN = 50;
  const PROMPT_MAX = 10000;

  let apagarSemCopiaConfirmado = false;
  let handle = null;

  // ── utilitários ──────────────────────────────

  function toast(mensagem, tipo = 'info') {
    const t = $('toast');
    if (!t) return;
    t.textContent = mensagem;
    t.className = `toast toast-${tipo} show`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 3000);
  }

  async function urlServidor() {
    try {
      const c = await chrome.storage.local.get(['modoDesenvolvedor', 'serverUrl']);
      if (c.modoDesenvolvedor === true) return 'http://localhost:8000';
      if (c.serverUrl && c.serverUrl.trim()) return c.serverUrl.trim().replace(/\/+$/, '');
    } catch (_) {
      /* usa o padrão */
    }
    return 'http://localhost:8000';
  }

  /** Abre a aba sem depender do options.js (que registra seus botões de forma assíncrona). */
  function abrirAbaPeloHash() {
    if (location.hash !== '#audio') return;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'audio'));
    document.querySelectorAll('.tab-content').forEach((s) => s.classList.toggle('active', s.id === 'tab-audio'));
  }

  // ── pasta ────────────────────────────────────

  async function mostrarPasta() {
    const status = $('audPastaStatus');
    $('audBtnPermitir').style.display = 'none';
    try {
      handle = await PASTA.ler();
    } catch (_) {
      handle = null;
    }
    if (!handle) {
      status.textContent = 'nenhuma pasta configurada';
      return;
    }
    if (await PASTA.temPermissao(handle)) {
      status.textContent = `✅ ${handle.name}`;
    } else {
      status.textContent = `${handle.name} (o navegador pede permissão de novo)`;
      $('audBtnPermitir').style.display = '';
    }
  }

  async function escolherPasta() {
    try {
      handle = await PASTA.escolher();
      // Avisa a página de áudios (se estiver aberta) para ler a pasta nova
      await chrome.storage.local.set({ audioPastaAtualizadaEm: Date.now() });
      await mostrarPasta();
      toast('✅ Pasta de gravações salva', 'success');
    } catch (e) {
      if (e && e.name !== 'AbortError') toast(`❌ Não foi possível abrir a pasta: ${e.message}`, 'error');
    }
  }

  async function permitirAcesso() {
    try {
      if (await PASTA.pedirPermissao(handle)) {
        await chrome.storage.local.set({ audioPastaAtualizadaEm: Date.now() });
        await mostrarPasta();
      } else {
        toast('⚠️ Acesso à pasta não permitido', 'warning');
      }
    } catch (e) {
      toast(`❌ ${e.message}`, 'error');
    }
  }

  // ── prompt ───────────────────────────────────

  function atualizarContador() {
    $('audPromptCount').textContent = $('audPromptCustom').value.length.toLocaleString('pt-BR');
  }

  function validarPrompt(texto) {
    if (!texto.trim()) return 'Prompt não pode estar vazio';
    if (texto.length < PROMPT_MIN) return `Prompt muito curto (mínimo ${PROMPT_MIN} caracteres)`;
    if (texto.length > PROMPT_MAX) return `Prompt muito longo (máximo ${PROMPT_MAX} caracteres)`;
    return null;
  }

  /** Prompt padrão do áudio: do servidor; se estiver offline, a última versão conhecida. */
  async function obterPromptPadrao() {
    try {
      const r = await fetch(`${await urlServidor()}/resumidor/prompt-audio`);
      if (r.ok) {
        const { prompt } = await r.json();
        await chrome.storage.local.set({ audioPromptPadraoCache: prompt });
        return { prompt, offline: false };
      }
    } catch (_) {
      /* cai no cache */
    }
    const { audioPromptPadraoCache } = await chrome.storage.local.get('audioPromptPadraoCache');
    return { prompt: audioPromptPadraoCache || '', offline: true };
  }

  async function restaurarPrompt() {
    if (!confirm('Restaurar o prompt padrão do áudio? As alterações no editor serão perdidas.')) return;
    const { prompt, offline } = await obterPromptPadrao();
    if (!prompt) {
      toast('❌ Não foi possível obter o prompt padrão (servidor offline)', 'error');
      return;
    }
    $('audPromptCustom').value = prompt;
    atualizarContador();
    toast(offline ? '⚠️ Prompt padrão restaurado (offline: última versão conhecida)' : '✅ Prompt padrão restaurado', offline ? 'warning' : 'success');
  }

  function validarPromptClick() {
    const erro = validarPrompt($('audPromptCustom').value);
    $('audPromptStatus').innerHTML = erro
      ? `<div style="color: #e63946;">❌ <strong>${erro}</strong></div>`
      : '<div style="color: #2a9d8f;">✅ <strong>Prompt válido!</strong> Pronto para salvar.</div>';
    toast(erro ? `❌ ${erro}` : '✅ Prompt válido!', erro ? 'error' : 'success');
  }

  async function aoTrocarPrompt() {
    const personalizado = $('audPromptAtivo').value === 'custom';
    $('audEditorPrompt').style.display = personalizado ? 'block' : 'none';
    // Primeira vez no modo personalizado: começa do prompt padrão para o técnico só ajustar
    if (personalizado && !$('audPromptCustom').value.trim()) {
      const { prompt } = await obterPromptPadrao();
      $('audPromptCustom').value = prompt;
      atualizarContador();
    }
  }

  // ── modelo ───────────────────────────────────

  async function atualizarInfoModelo() {
    const { geminiModel } = await chrome.storage.local.get('geminiModel');
    const geral = NOMES_MODELOS[geminiModel] || NOMES_MODELOS['gemini-2.5-flash'];
    $('audModeloInfo').textContent = `Modelo atual da aba Geral: ${geral}.`;
  }

  // ── carregar e salvar ────────────────────────

  async function carregar() {
    const s = await chrome.storage.local.get(['audioPrefs', 'audioPromptAtivo', 'audioPromptPersonalizado']);
    const p = { ...PADRAO, ...(s.audioPrefs || {}) };
    $('audUnificar').checked = p.unificar;
    $('audCopiar').checked = p.copiar;
    $('audApagar').checked = p.apagarOriginal;
    // 'mesmo' sem o marcador era só o padrão antigo: migra para o 3.5 Flash
    const mesmoExplicito = p.modelo === 'mesmo' && p.modeloVersao === 2;
    $('audModelo').value = mesmoExplicito || NOMES_MODELOS[p.modelo] ? p.modelo : PADRAO.modelo;
    apagarSemCopiaConfirmado = !!p.apagarSemCopiaConfirmado;
    $('audPromptAtivo').value = s.audioPromptAtivo === 'custom' ? 'custom' : 'default';
    $('audPromptCustom').value = s.audioPromptPersonalizado || '';
    $('audEditorPrompt').style.display = $('audPromptAtivo').value === 'custom' ? 'block' : 'none';
    atualizarContador();
    await atualizarInfoModelo();
    await mostrarPasta();
  }

  async function salvar() {
    const ativo = $('audPromptAtivo').value;
    const texto = $('audPromptCustom').value;
    if (ativo === 'custom') {
      const erro = validarPrompt(texto);
      if (erro) {
        toast(`❌ ${erro}`, 'error');
        return;
      }
    }
    try {
      // Mescla com o que já existe para preservar o filtro de período da página de áudios
      const { audioPrefs } = await chrome.storage.local.get('audioPrefs');
      await chrome.storage.local.set({
        audioPrefs: {
          ...PADRAO,
          ...(audioPrefs || {}),
          unificar: $('audUnificar').checked,
          copiar: $('audCopiar').checked,
          apagarOriginal: $('audApagar').checked,
          apagarSemCopiaConfirmado,
          modelo: $('audModelo').value,
          modeloVersao: 2,
        },
        audioPromptAtivo: ativo,
        audioPromptPersonalizado: texto,
      });
      $('audPromptStatus').innerHTML = '';
      toast('✅ Configurações de áudio salvas', 'success');
    } catch (e) {
      toast(`❌ Erro ao salvar: ${e.message}`, 'error');
    }
  }

  // ── opções com risco: confirmam na hora, como antes ──

  function ligarOpcoesDeRisco() {
    $('audCopiar').addEventListener('change', (e) => {
      if (!e.target.checked && $('audApagar').checked) {
        const ok = confirm(
          'O original está configurado para ser apagado depois de resumir.\n' +
            'Sem a cópia, o áudio será PERDIDO e só o resumo (.txt) ficará salvo.\n\nDesligar a cópia mesmo assim?'
        );
        if (!ok) {
          e.target.checked = true;
          return;
        }
        apagarSemCopiaConfirmado = true;
      }
      if (e.target.checked) apagarSemCopiaConfirmado = false;
    });

    $('audApagar').addEventListener('change', (e) => {
      if (!e.target.checked) {
        apagarSemCopiaConfirmado = false;
        return;
      }
      const semCopia = !$('audCopiar').checked;
      const ok = confirm(
        semCopia
          ? 'A cópia do áudio está desligada.\nCom esta opção, o áudio será PERDIDO depois do resumo: só o resumo (.txt) ficará salvo.\n\nApagar os originais mesmo assim?'
          : 'Depois de resumir e copiar o áudio para a pasta do dia, o original será apagado da pasta de gravações.\n' +
              'A exclusão não passa pela Lixeira do Windows.\n\nAtivar?'
      );
      if (!ok) {
        e.target.checked = false;
        return;
      }
      apagarSemCopiaConfirmado = semCopia;
    });
  }

  // ── início ───────────────────────────────────

  function iniciar() {
    if (!('showDirectoryPicker' in window)) {
      $('audBtnEscolherPasta').disabled = true;
      $('audPastaStatus').textContent = 'Este navegador não permite escolher pastas. Use o Google Chrome ou o Microsoft Edge atualizado.';
    }
    $('audBtnEscolherPasta').addEventListener('click', escolherPasta);
    $('audBtnPermitir').addEventListener('click', permitirAcesso);
    $('audPromptAtivo').addEventListener('change', aoTrocarPrompt);
    $('audPromptCustom').addEventListener('input', atualizarContador);
    $('audBtnRestaurar').addEventListener('click', restaurarPrompt);
    $('audBtnValidar').addEventListener('click', validarPromptClick);
    $('audBtnSalvar').addEventListener('click', salvar);
    ligarOpcoesDeRisco();
    window.addEventListener('hashchange', abrirAbaPeloHash);
    abrirAbaPeloHash();
    return carregar();
  }

  iniciar().catch((e) => console.error('[Audio] Erro ao iniciar a aba de áudio:', e));
})();
