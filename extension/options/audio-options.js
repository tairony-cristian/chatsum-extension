/**
 * Aba "Áudio" das configurações.
 *
 * Independente do resto da página de opções: lê e grava SOMENTE chaves do áudio
 * (audioPrefs, audioPromptAtivo, audioPromptPersonalizado, audioPromptPadraoCache, audioPastaAtualizadaEm,
 * audioHistoricoAtualizadoEm, audioEmpresas).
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

  // ── histórico do MicroSIP (empresa do cliente) ──

  const CL = window.CallLog;
  let handleHistorico = null;

  function dataCurta(segundos) {
    return new Date(segundos * 1000).toLocaleDateString('pt-BR');
  }

  function dataHora(segundos) {
    return new Date(segundos * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  /** Lê o arquivo e devolve um resumo (nº de chamadas, período e última chamada). Lança erro se não for o call_log.db. */
  async function conferirHistorico(h) {
    const file = await h.getFile();
    const entradas = CL.lerCallLog(await file.arrayBuffer());
    const tempos = entradas.map((e) => e.time).filter(Boolean);
    return {
      total: entradas.length,
      de: tempos.length ? dataCurta(Math.min(...tempos)) : '',
      ate: tempos.length ? dataCurta(Math.max(...tempos)) : '',
      ultima: tempos.length ? dataHora(Math.max(...tempos)) : '',
    };
  }

  /** Botão do script: "criar" na primeira vez; "recriar" quando o arquivo escolhido deu erro. */
  function ajustarBotaoScript(recriar) {
    $('audBtnBaixarScript').textContent = recriar ? '🔧 Baixar script para recriar o atalho' : '⬇️ Baixar script para criar o atalho';
    const ajuda = $('audHistoricoAjuda');
    ajuda.style.display = recriar ? 'block' : 'none';
    ajuda.textContent = recriar
      ? 'O atalho pode ter quebrado (o MicroSIP pode ter recriado o call_log.db). Baixe o script e execute de novo: ele apaga só o atalho antigo e cria outro. Depois clique em "Escolher call_log.db…" se o arquivo continuar sem ser lido.'
      : '';
  }

  /** Baixa o .bat que cria a pasta C:\ChatSum e o atalho (hard link) para o call_log.db do MicroSIP. */
  function baixarScript() {
    const blob = new Blob([CL.scriptAtalho()], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = CL.NOME_SCRIPT;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast(`⬇️ ${CL.NOME_SCRIPT} baixado: execute-o (duplo clique) e depois escolha o call_log.db`, 'info');
  }

  async function mostrarHistorico() {
    // Calcula tudo primeiro e só então atualiza a tela (duas chamadas seguidas não se atropelam)
    let h = null;
    try {
      h = await PASTA.lerHistorico();
    } catch (_) {
      h = null;
    }
    let texto = 'nenhum arquivo configurado';
    let pedirPermissao = false;
    let recriar = false;
    if (h) {
      try {
        if (!(await PASTA.temPermissaoLeitura(h))) {
          texto = `${h.name} (o navegador pede permissão de novo)`;
          pedirPermissao = true;
        } else {
          const r = await conferirHistorico(h);
          texto = `✅ ${h.name}: ${r.total} chamadas${r.de ? ` (de ${r.de} a ${r.ate})` : ''}${r.ultima ? ` · última chamada: ${r.ultima}` : ''}`;
        }
      } catch (e) {
        texto = `⚠️ ${h.name}: ${e.message}`;
        recriar = true; // arquivo sumiu, ficou ilegível ou o atalho quebrou
      }
    }
    ajustarBotaoScript(recriar);
    handleHistorico = h;
    $('audHistoricoStatus').textContent = texto;
    $('audBtnPermitirHistorico').style.display = pedirPermissao ? '' : 'none';
    $('audBtnRemoverHistorico').style.display = h ? '' : 'none';
  }

  async function avisarPaginaDeAudios() {
    await chrome.storage.local.set({ audioHistoricoAtualizadoEm: Date.now() });
  }

  // O Chrome não deixa extensões abrirem arquivos dentro de AppData (pasta de sistema para ele).
  // O script baixado cria um atalho do call_log.db em C:\ChatSum; o caminho do atalho vai para a área
  // de transferência para colar no campo "Nome do arquivo" da janela do Windows.
  async function escolherHistorico() {
    try {
      await navigator.clipboard.writeText(CL.CAMINHO_ATALHO);
      toast(`📋 Caminho copiado (${CL.CAMINHO_ATALHO}): cole (Ctrl+V) no campo "Nome do arquivo" e tecle Enter`, 'info');
    } catch (_) {
      /* sem permissão para a área de transferência: o caminho continua escrito na tela */
    }
    let h;
    try {
      h = await PASTA.escolherHistorico();
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      toast(`❌ Não foi possível abrir o seletor de arquivo: ${e.message}`, 'error');
      return;
    }
    try {
      const r = await conferirHistorico(h);
      await PASTA.guardarHistorico(h);
      await avisarPaginaDeAudios();
      await mostrarHistorico();
      toast(`✅ Histórico do MicroSIP salvo (${r.total} chamadas)`, 'success');
    } catch (e) {
      toast(`❌ Este arquivo não serve: ${e.message}`, 'error');
    }
  }

  async function permitirHistorico() {
    try {
      if (await PASTA.pedirPermissaoLeitura(handleHistorico)) {
        await avisarPaginaDeAudios();
        await mostrarHistorico();
      } else {
        toast('⚠️ Leitura do histórico não permitida', 'warning');
      }
    } catch (e) {
      toast(`❌ ${e.message}`, 'error');
    }
  }

  async function removerHistorico() {
    if (!confirm('Deixar de usar o histórico do MicroSIP? O arquivo não será apagado, e os nomes já guardados continuam valendo até vencerem (90 dias).')) return;
    try {
      await PASTA.removerHistorico();
      await avisarPaginaDeAudios();
      await mostrarHistorico();
      toast('Histórico do MicroSIP removido', 'success');
    } catch (e) {
      toast(`❌ ${e.message}`, 'error');
    }
  }

  async function limparEmpresasGuardadas() {
    const { audioEmpresas } = await chrome.storage.local.get('audioEmpresas');
    const n = Object.keys(audioEmpresas || {}).length;
    if (n === 0) {
      toast('Não há nomes guardados', 'info');
      return;
    }
    if (!confirm(`Apagar os ${n} nome(s) de empresa guardados neste computador?\n\nAs ligações que o histórico do MicroSIP já não tem mais voltarão a aparecer só com o telefone.`)) return;
    await chrome.storage.local.remove('audioEmpresas');
    await avisarPaginaDeAudios();
    toast('✅ Nomes guardados apagados', 'success');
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
    if ('showOpenFilePicker' in window) await mostrarHistorico();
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
    if (!('showOpenFilePicker' in window)) {
      $('audBtnEscolherHistorico').disabled = true;
      $('audHistoricoStatus').textContent = 'Este navegador não permite escolher arquivos. Use o Google Chrome ou o Microsoft Edge atualizado.';
    }
    $('audBtnBaixarScript').addEventListener('click', baixarScript);
    $('audBtnEscolherHistorico').addEventListener('click', escolherHistorico);
    $('audBtnPermitirHistorico').addEventListener('click', permitirHistorico);
    $('audBtnRemoverHistorico').addEventListener('click', removerHistorico);
    $('audBtnLimparEmpresas').addEventListener('click', limparEmpresasGuardadas);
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
