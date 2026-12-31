/**
 * Página "Resumo de Ligações".
 * A lógica de nomes, agrupamento e arquivos fica em audio-core.js (testada fora do navegador).
 */
(function () {
  'use strict';

  const AC = window.AudioCore;
  const $ = (id) => document.getElementById(id);

  const NOMES_MODELOS = {
    'gemini-3.5-flash': 'Gemini 3.5',
    'gemini-2.5-flash': 'Gemini 2.5',
    'gemini-3.5-flash-lite': 'Gemini 3.5 Lite',
    groq: 'Groq',
    openai: 'GPT',
  };
  const PREFS_PADRAO = {
    unificar: true,
    copiar: true,
    apagarOriginal: false,
    apagarSemCopiaConfirmado: false,
    periodo: 7,
    modelo: 'gemini-3.5-flash', // padrão do áudio; 'mesmo' = o modelo da aba Geral (escolha explícita)
  };
  // Ordem = do melhor ao pior (é a ordem do fallback no servidor)
  const MODELOS_GEMINI = ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'];
  const MODELO_AUDIO_PADRAO = 'gemini-3.5-flash';
  const INTERVALO_ENTRE_RESUMOS_MS = 2000;
  const MAX_ESPERA_JOB_MS = 20 * 60 * 1000;

  const estado = {
    handle: null, // pasta escolhida (pode estar sem permissão)
    raiz: null, // pasta com permissão de leitura e escrita
    pendentes: [],
    marcados: [],
    externos: [], // arrastados de fora da pasta
    grupos: [],
    selecionados: new Set(),
    situacao: new Map(), // id do grupo -> { tipo, texto }
    celulas: new Map(), // id do grupo -> <td> da situação
    resultados: [], // resumos gerados, o mais recente primeiro
    indiceResultado: 0, // qual deles está na tela (0 = o último gerado)
    prefs: { ...PREFS_PADRAO },
    geminiModel: 'gemini-3.5-flash', // modelo efetivo do áudio (ver modeloEfetivo)
    modeloOrigem: 'geral',
    promptCustom: '', // prompt personalizado do áudio ('' = usa o padrão do servidor)
    callLog: [], // histórico de chamadas do MicroSIP (só na memória desta página)
    guarda: {}, // nomes de empresa já identificados (chrome.storage.local → audioEmpresas, 90 dias)
    historicoHandle: null,
    historicoStatus: 'nenhum',
    historicoErro: '',
    ocultos: 0,
    ultimaLeitura: 0, // quando a pasta foi lida pela última vez (0 = nunca)
    executando: false,
    parar: false,
  };

  // ─────────────────────────────────────────────
  // Utilitários
  // ─────────────────────────────────────────────

  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  function formatarTamanho(bytes) {
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function mostrar(tipo, texto) {
    const el = $('mensagem');
    el.className = `mensagem ${tipo}`;
    el.textContent = texto;
    el.hidden = false;
  }

  function limparMensagem() {
    $('mensagem').hidden = true;
  }

  async function obterServerUrl() {
    try {
      const c = await chrome.storage.local.get(['modoDesenvolvedor', 'serverUrl']);
      if (c.modoDesenvolvedor === true) return 'http://localhost:8000';
      if (c.serverUrl && c.serverUrl.trim()) return c.serverUrl.trim().replace(/\/+$/, '');
    } catch (_) {
      /* usa o padrão */
    }
    return 'http://localhost:8000';
  }

  // ─────────────────────────────────────────────
  // Pasta de gravações (escolhida em Configurações → Áudio; guardada no IndexedDB)
  // ─────────────────────────────────────────────

  const PASTA = window.PastaGravacoes;
  const CL = window.CallLog;
  const temPermissao = (handle) => PASTA.temPermissao(handle);

  // ─────────────────────────────────────────────
  // Empresa do cliente (histórico de chamadas do MicroSIP, escolhido em Configurações → Áudio)
  // O nome fica só neste computador: não vai para o servidor nem para a IA.
  // ─────────────────────────────────────────────

  function mostrarStatusHistorico(texto, pedirPermissao = false) {
    $('historicoStatus').textContent = texto;
    $('btnPermitirHistorico').hidden = !pedirPermissao;
  }

  /** Lê o call_log.db (se configurado e liberado). Nunca interrompe o resto da página. */
  async function lerHistoricoMicrosip() {
    let handle = null;
    try {
      handle = await PASTA.lerHistorico();
    } catch (_) {
      /* sem arquivo guardado */
    }
    estado.historicoHandle = handle;
    estado.callLog = [];
    estado.historicoStatus = 'nenhum';
    if (!handle) return;
    try {
      if (!(await PASTA.temPermissaoLeitura(handle))) {
        estado.historicoStatus = 'permissao';
        return;
      }
      const file = await handle.getFile();
      estado.callLog = CL.lerCallLog(await file.arrayBuffer());
      estado.historicoStatus = 'ok';
    } catch (e) {
      estado.historicoStatus = 'erro';
      estado.historicoErro = e.message;
    }
  }

  async function carregarGuardaEmpresas() {
    try {
      const d = await chrome.storage.local.get('audioEmpresas');
      estado.guarda = d.audioEmpresas && typeof d.audioEmpresas === 'object' ? d.audioEmpresas : {};
    } catch (_) {
      estado.guarda = {};
    }
  }

  /** Preenche a empresa dos áudios (guarda de 90 dias e histórico do MicroSIP) e atualiza o aviso da tela. */
  async function aplicarEmpresasAosItens() {
    const itens = [...estado.pendentes, ...estado.externos];
    try {
      const r = CL.aplicarEmpresas(itens, { entradas: estado.callLog, guarda: estado.guarda });
      estado.guarda = r.guarda;
      if (r.alterada) await chrome.storage.local.set({ audioEmpresas: r.guarda });
    } catch (e) {
      console.warn('[Audio] Não foi possível identificar as empresas:', e);
    }

    const comTel = itens.filter((i) => i.telefone).length;
    const com = itens.filter((i) => i.empresa).length;
    const h = estado.historicoStatus;
    if (h === 'nenhum') {
      mostrarStatusHistorico('📞 Empresa do cliente: não configurada (opcional). Escolha o histórico do MicroSIP em Configurações → Áudio.');
    } else if (h === 'permissao') {
      mostrarStatusHistorico('📞 Histórico do MicroSIP: o navegador pede permissão de novo para ler o arquivo.', true);
    } else if (h === 'erro') {
      mostrarStatusHistorico(
        `📞 Histórico do MicroSIP: não foi possível ler (${estado.historicoErro}). A lista segue só com o telefone. ` +
          'Se o atalho quebrou, recrie-o em Configurações → Áudio.'
      );
    } else {
      mostrarStatusHistorico(
        `📞 Histórico do MicroSIP lido (${estado.callLog.length} chamadas). Empresa identificada em ${com} de ${comTel} ligação(ões) listada(s); ` +
          'ligações feitas e as mais antigas que o histórico ficam só com o telefone.'
      );
    }
  }

  async function atualizarEmpresas() {
    await lerHistoricoMicrosip();
    await aplicarEmpresasAosItens();
  }

  async function permitirHistorico() {
    try {
      if (await PASTA.pedirPermissaoLeitura(estado.historicoHandle)) {
        await atualizarEmpresas();
        recalcularGrupos();
        render();
      } else {
        mostrar('aviso', 'Sem permissão para ler o histórico do MicroSIP. As ligações seguem só com o telefone.');
      }
    } catch (e) {
      mostrar('erro', `Não foi possível pedir permissão: ${e.message}`);
    }
  }

  async function restaurarPasta() {
    let handle = null;
    try {
      handle = await PASTA.ler();
    } catch (_) {
      /* sem pasta guardada */
    }
    $('btnConfigurarPasta').hidden = !!handle;
    if (!handle) {
      estado.handle = null;
      estado.raiz = null;
      estado.pendentes = [];
      estado.marcados = [];
      $('pastaStatus').textContent = 'nenhuma pasta configurada';
      $('btnReconectar').hidden = true;
      recalcularGrupos();
      render();
      return;
    }
    estado.handle = handle;
    if (await temPermissao(handle)) {
      await conectar(handle);
    } else {
      estado.raiz = null;
      $('pastaStatus').textContent = `${handle.name} (o navegador pede permissão de novo)`;
      $('btnReconectar').hidden = false;
      recalcularGrupos();
      render();
    }
  }

  async function conectar(handle) {
    estado.handle = handle;
    estado.raiz = handle;
    estado.ultimaLeitura = 0; // pasta nova: a primeira leitura não conta "novos"
    estado.pendentes = [];
    estado.marcados = [];
    estado.selecionados.clear();
    $('btnReconectar').hidden = true;
    $('btnConfigurarPasta').hidden = true;
    $('pastaStatus').textContent = handle.name;
    await atualizarLista();
  }

  async function reconectar() {
    try {
      if (await PASTA.pedirPermissao(estado.handle)) await conectar(estado.handle);
      else mostrar('aviso', 'Sem permissão para a pasta. Permita o acesso ou escolha a pasta de novo em Configurações → Áudio.');
    } catch (e) {
      mostrar('erro', `Não foi possível pedir permissão: ${e.message}`);
    }
  }

  /** Abre Configurações já na aba Áudio (reaproveita a aba se ela estiver aberta). */
  async function abrirConfiguracoes() {
    const base = chrome.runtime.getURL('options/options.html');
    const abertas = await chrome.tabs.query({ url: `${base}*` });
    if (abertas.length > 0) await chrome.tabs.update(abertas[0].id, { url: `${base}#audio`, active: true });
    else await chrome.tabs.create({ url: `${base}#audio` });
  }

  // ─────────────────────────────────────────────
  // Configuração de áudio (definida em Configurações → Áudio)
  // ─────────────────────────────────────────────

  /**
   * Modelo do áudio: o escolhido na aba Áudio (padrão: 3.5 Flash).
   * 'mesmo' (modelo da aba Geral) só vale quando escolhido de forma explícita
   * (salvo com modeloVersao 2); o 'mesmo' antigo era só o padrão e migra para o 3.5 Flash.
   */
  function modeloEfetivo(prefs, geminiGeral) {
    if (MODELOS_GEMINI.includes(prefs.modelo)) return { modelo: prefs.modelo, origem: 'audio' };
    if (prefs.modelo === 'mesmo' && prefs.modeloVersao === 2) {
      return { modelo: MODELOS_GEMINI.includes(geminiGeral) ? geminiGeral : MODELO_AUDIO_PADRAO, origem: 'geral' };
    }
    return { modelo: MODELO_AUDIO_PADRAO, origem: 'audio' };
  }

  async function carregarConfig() {
    const s = await chrome.storage.local.get(['audioPrefs', 'geminiModel', 'audioPromptAtivo', 'audioPromptPersonalizado']);
    estado.prefs = { ...PREFS_PADRAO, ...(s.audioPrefs || {}) };
    const m = modeloEfetivo(estado.prefs, s.geminiModel);
    estado.geminiModel = m.modelo;
    estado.modeloOrigem = m.origem;
    estado.promptCustom = s.audioPromptAtivo === 'custom' ? (s.audioPromptPersonalizado || '').trim() : '';
    $('selPeriodo').value = String(estado.prefs.periodo);
    atualizarResumoConfig();
  }

  function atualizarResumoConfig() {
    const p = estado.prefs;
    const sn = (v) => (v ? 'sim' : 'não');
    const original = p.apagarOriginal ? 'apagar depois de resumir' : 'marcar com [RESUMIDO]';
    const origem = estado.modeloOrigem === 'geral' ? ' (igual à aba Geral)' : '';
    $('resumoConfig').textContent =
      `Unificar mesmo cliente: ${sn(p.unificar)} · Copiar áudio para a pasta do dia: ${sn(p.copiar)} · ` +
      `Original: ${original} · Modelo: ${NOMES_MODELOS[estado.geminiModel]}${origem} · ` +
      `Prompt: ${estado.promptCustom ? 'personalizado' : 'padrão'}`;
  }

  // ─────────────────────────────────────────────
  // Lista de pendentes
  // ─────────────────────────────────────────────

  /**
   * Lê a pasta de novo: entram os áudios novos e saem os já marcados como [RESUMIDO].
   * origem: 'manual' (botão: sempre avisa), 'auto' (ao voltar para a aba: só avisa se há novos)
   *         ou 'silencioso' (uso interno).
   */
  async function atualizarLista(origem = 'silencioso') {
    if (estado.executando) return;
    let novos = 0;
    if (estado.raiz) {
      try {
        const antes = new Set(estado.pendentes.map((p) => p.nome));
        const primeiraLeitura = estado.ultimaLeitura === 0;
        const { pendentes, marcados } = await AC.listarRaiz(estado.raiz);
        novos = primeiraLeitura ? 0 : pendentes.filter((p) => !antes.has(p.nome)).length;
        estado.pendentes = pendentes;
        estado.marcados = marcados;
        await atualizarEmpresas();
        estado.ultimaLeitura = Date.now();
        $('ultimaAtualizacao').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`;
      } catch (e) {
        mostrar('erro', `Não foi possível ler a pasta: ${e.message}`);
      }
    }
    recalcularGrupos();
    render();

    if (estado.raiz && origem === 'manual') {
      mostrar('ok', `Lista atualizada: ${estado.grupos.length} resumo(s) pendente(s)${novos ? `, ${novos} áudio(s) novo(s)` : ''}.`);
    } else if (estado.raiz && origem === 'auto' && novos > 0) {
      mostrar('aviso', `${novos} áudio(s) novo(s) na pasta.`);
    }
  }

  /** Ao voltar para esta aba: procura áudios novos (no máximo a cada 5 s, e só com a pasta liberada). */
  async function atualizarAoVoltar() {
    if (estado.executando || !estado.raiz || Date.now() - estado.ultimaLeitura < 5000) return;
    try {
      if (!(await temPermissao(estado.raiz))) return;
    } catch (_) {
      return;
    }
    await atualizarLista('auto');
  }

  function recalcularGrupos() {
    const visiveis = AC.filtrarPorPeriodo(estado.pendentes, estado.prefs.periodo);
    estado.ocultos = estado.pendentes.length - visiveis.length;
    estado.grupos = AC.agruparItens([...visiveis, ...estado.externos], estado.prefs.unificar);
    const ids = new Set(estado.grupos.map((g) => g.id));
    estado.selecionados = new Set([...estado.selecionados].filter((id) => ids.has(id)));
  }

  function adicionarArquivos(arquivos) {
    let ignorados = 0;
    let repetidos = 0;
    for (const f of arquivos) {
      if (!AC.ehAudio(f.name)) {
        ignorados++;
        continue;
      }
      const jaNaLista =
        estado.pendentes.some((p) => p.nome === f.name && p.tamanho === f.size) ||
        estado.externos.some((p) => p.nome === f.name && p.tamanho === f.size);
      if (jaNaLista) {
        repetidos++;
        continue;
      }
      estado.externos.push({ ...AC.parseNomeAudio(f.name, f.lastModified), handle: null, file: f, tamanho: f.size, externo: true });
    }
    const avisos = [];
    if (ignorados) avisos.push(`${ignorados} arquivo(s) ignorado(s): formato não suportado.`);
    if (repetidos) avisos.push(`${repetidos} já estava(m) na lista.`);
    if (avisos.length) mostrar('aviso', avisos.join(' '));
    recalcularGrupos();
    render();
    // Empresa dos áudios arrastados (usa o histórico já lido e a guarda de nomes)
    aplicarEmpresasAosItens().then(() => {
      if (!estado.executando) {
        recalcularGrupos();
        render();
      }
    });
  }

  // ─────────────────────────────────────────────
  // Tela
  // ─────────────────────────────────────────────

  function celula(texto, classe) {
    const td = document.createElement('td');
    td.textContent = texto;
    if (classe) td.className = classe;
    return td;
  }

  function iconeDirecao(d) {
    return d === 'incoming' ? '📥' : d === 'outgoing' ? '📤' : '❔';
  }

  function aplicarSituacao(td, id) {
    const s = estado.situacao.get(id);
    td.textContent = s ? s.texto : 'Pendente';
    td.className = s ? `estado-${s.tipo}` : 'muted';
  }

  function definirSituacao(id, tipo, texto) {
    estado.situacao.set(id, { tipo, texto });
    const td = estado.celulas.get(id);
    if (td) aplicarSituacao(td, id);
  }

  function linhaDoGrupo(g) {
    const tr = document.createElement('tr');
    tr.title = g.itens.map((i) => i.base).join('\n');
    if (estado.selecionados.has(g.id)) tr.className = 'selecionada';

    const tdChk = document.createElement('td');
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = estado.selecionados.has(g.id);
    chk.disabled = estado.executando;
    chk.addEventListener('change', () => {
      if (chk.checked) estado.selecionados.add(g.id);
      else estado.selecionados.delete(g.id);
      tr.className = chk.checked ? 'selecionada' : '';
      atualizarBotoes();
    });
    tdChk.append(chk);

    const tdHora = celula(g.itens.map((i) => i.hora).join(', '));
    if (g.itens.length > 1) {
      const tag = document.createElement('span');
      tag.className = 'tag-grupo';
      tag.textContent = `${g.itens.length} ligações → 1 resumo`;
      tdHora.append(tag);
    }

    const externo = g.itens.some((i) => i.externo);
    const tel = g.telefone ? AC.formatarTelefone(g.telefone) : '—';
    const telTexto = externo ? `${tel} (arrastado)` : tel;
    let tdTel;
    if (g.empresa) {
      // Empresa (do histórico do MicroSIP) em destaque; o telefone continua visível abaixo
      tdTel = document.createElement('td');
      const nome = document.createElement('strong');
      nome.className = 'empresa';
      nome.textContent = g.empresa;
      const fone = document.createElement('div');
      fone.className = 'muted pequeno';
      fone.textContent = telTexto;
      tdTel.append(nome, fone);
    } else {
      tdTel = celula(telTexto);
    }
    const tdDir = celula(g.itens.map((i) => `${iconeDirecao(i.direcao)} ${AC.rotuloDirecao(i.direcao)}`).join(' · '));
    const tdTam = celula(formatarTamanho(g.tamanho), 'dir');

    const tdSit = document.createElement('td');
    estado.celulas.set(g.id, tdSit);
    aplicarSituacao(tdSit, g.id);

    const tdAcao = document.createElement('td');
    const btn = document.createElement('button');
    btn.className = 'mini';
    btn.textContent = 'Resumir';
    btn.disabled = estado.executando;
    btn.addEventListener('click', () => iniciarResumos([g]));
    tdAcao.append(btn);

    tr.append(tdChk, tdHora, tdTel, tdDir, tdTam, tdSit, tdAcao);
    return tr;
  }

  function render() {
    const corpo = $('tabelaCorpo');
    corpo.replaceChildren();
    estado.celulas.clear();

    const porData = new Map();
    estado.grupos.forEach((g) => porData.set(g.data, (porData.get(g.data) || 0) + 1));

    let dataAtual = null;
    for (const g of estado.grupos) {
      if (g.data !== dataAtual) {
        dataAtual = g.data;
        const tr = document.createElement('tr');
        tr.className = 'cabecalho-dia';
        const td = document.createElement('td');
        td.colSpan = 7;
        const n = porData.get(g.data);
        td.textContent = `${AC.formatarDataBR(g.data)} — ${n} ${n === 1 ? 'resumo pendente' : 'resumos pendentes'}`;
        tr.append(td);
        corpo.append(tr);
      }
      corpo.append(linhaDoGrupo(g));
    }

    const vazio = $('vazio');
    if (estado.grupos.length === 0) {
      let texto;
      if (!estado.raiz && estado.externos.length === 0) {
        texto = 'Configure a pasta de gravações em ⚙️ Configurações de áudio ou arraste áudios para começar.';
      } else {
        texto = 'Nenhum áudio pendente.';
        if (estado.ocultos > 0) texto += ` ${estado.ocultos} mais antigo(s) estão ocultos pelo filtro de período.`;
      }
      vazio.textContent = texto;
      vazio.hidden = false;
    } else {
      vazio.hidden = true;
      if (estado.ocultos > 0) {
        vazio.textContent = `${estado.ocultos} áudio(s) mais antigo(s) ocultos pelo filtro de período.`;
        vazio.hidden = false;
      }
    }
    atualizarBotoes();
  }

  function atualizarBotoes() {
    const total = estado.grupos.length;
    const sel = estado.selecionados.size;
    const ocupado = estado.executando;

    $('btnSelecionados').textContent = `▶ Resumir selecionados (${sel})`;
    $('btnSelecionados').disabled = ocupado || sel === 0;
    $('btnTodos').textContent = `▶▶ Resumir todos (${total})`;
    $('btnTodos').disabled = ocupado || total === 0;
    $('btnParar').hidden = !ocupado;
    $('chkTodos').checked = total > 0 && sel === total;
    $('chkTodos').indeterminate = sel > 0 && sel < total;
    $('chkTodos').disabled = ocupado || total === 0;
    $('btnApagarResumidos').textContent = `🗑️ Apagar áudios já resumidos (${estado.marcados.length})`;
    $('btnApagarResumidos').disabled = ocupado || !estado.raiz || estado.marcados.length === 0;
    $('btnAtualizar').disabled = ocupado || !estado.raiz;
  }

  // ─────────────────────────────────────────────
  // Contador diário por modelo (mesmas chaves do popup)
  // ─────────────────────────────────────────────

  function hojeStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  async function lerContadores() {
    const d = await chrome.storage.local.get(['contadorModelos', 'dataContador']);
    if (d.dataContador !== hojeStr()) {
      await chrome.storage.local.set({ contadorModelos: {}, dataContador: hojeStr() });
      return {};
    }
    return d.contadorModelos || {};
  }

  async function atualizarContador() {
    const c = await lerContadores();
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    const chaves = [...MODELOS_GEMINI];
    ['groq', 'openai'].forEach((k) => c[k] && chaves.push(k));
    const partes = chaves.map((k) => `${NOMES_MODELOS[k]}: ${c[k] || 0}`);
    $('contador').textContent = `📊 Hoje — ${partes.join(' · ')} | Total hoje: ${total}`;
  }

  async function incrementarContador(modelo) {
    const c = await lerContadores();
    const chave = modelo || estado.geminiModel;
    c[chave] = (c[chave] || 0) + 1;
    await chrome.storage.local.set({ contadorModelos: c, dataContador: hojeStr() });
    await atualizarContador();
  }

  // ─────────────────────────────────────────────
  // Resumo no servidor
  // ─────────────────────────────────────────────

  function extensaoSegura(nome) {
    const m = /\.([A-Za-z0-9]{2,5})$/.exec(nome);
    return m ? m[1].toLowerCase() : 'mp3';
  }

  function tecnicoDe(g) {
    const i = g.itens.find((x) => x.tecnico);
    return i ? i.tecnico : '';
  }

  /** Envia o(s) áudio(s) e acompanha o trabalho até terminar. Devolve o objeto do job. */
  async function resumirNoServidor(serverUrl, g) {
    const fd = new FormData();
    // O nome enviado não leva o telefone do cliente
    g.itens.forEach((i) => fd.append('arquivos', i.file, `audio.${extensaoSegura(i.nome)}`));
    fd.append('ligacoes', JSON.stringify(g.itens.map((i) => ({ hora: i.hora, direcao: i.direcao }))));
    fd.append('ultimoTecnico', tecnicoDe(g));
    fd.append('geminiModel', estado.geminiModel);
    if (estado.promptCustom) fd.append('promptCustom', estado.promptCustom);

    let resp;
    try {
      resp = await fetch(`${serverUrl}/resumidor/audio`, { method: 'POST', body: fd, signal: AbortSignal.timeout(15 * 60 * 1000) });
    } catch (_) {
      throw new Error(`Não foi possível enviar ao servidor (${serverUrl}). Ele está ligado?`);
    }
    if (!resp.ok) {
      const d = await resp.json().catch(() => ({}));
      throw new Error(d.detail || `O servidor respondeu ${resp.status}.`);
    }
    const { jobId } = await resp.json();

    definirSituacao(g.id, 'ativo', 'Transcrevendo e resumindo…');
    const inicio = Date.now();
    while (Date.now() - inicio < MAX_ESPERA_JOB_MS) {
      await dormir(2500);
      let r;
      try {
        r = await fetch(`${serverUrl}/resumidor/audio/${jobId}`, { signal: AbortSignal.timeout(30000) });
      } catch (_) {
        continue; // falha momentânea de rede: tenta de novo
      }
      if (r.status === 404) throw new Error('O servidor perdeu este trabalho (reiniciou?). Tente de novo.');
      if (!r.ok) continue;
      const job = await r.json();
      if (job.status !== 'processing') return job;
      definirSituacao(g.id, 'ativo', `Transcrevendo e resumindo… ${Math.round((Date.now() - inicio) / 1000)}s`);
    }
    throw new Error('Tempo esgotado esperando o resumo (20 min).');
  }

  async function esperarComContagem(segundos, aoContar) {
    for (let s = segundos; s > 0; s--) {
      aoContar(s);
      await dormir(1000);
    }
  }

  /** @returns {'ok'|'erro'|'cota_diaria'} */
  async function processarGrupo(g) {
    definirSituacao(g.id, 'ativo', 'Enviando…');
    const serverUrl = await obterServerUrl();

    let job = null;
    for (let tentativa = 0; ; tentativa++) {
      try {
        job = await resumirNoServidor(serverUrl, g);
      } catch (e) {
        definirSituacao(g.id, 'erro', e.message);
        return 'erro';
      }
      if (job.status === 'done') break;

      const erro = job.erro || {};
      if (erro.quota_type === 'per_minute' && tentativa < 3) {
        const espera = Math.min(erro.retry_after || 60, 120);
        await esperarComContagem(espera, (s) => definirSituacao(g.id, 'aviso', `Limite por minuto: nova tentativa em ${s}s`));
        continue;
      }
      if (erro.quota_type === 'daily') {
        definirSituacao(g.id, 'erro', 'Cota diária do Gemini esgotada em todos os modelos');
        return 'cota_diaria';
      }
      definirSituacao(g.id, 'erro', erro.detail || 'Erro ao gerar o resumo');
      return 'erro';
    }

    if (job.semFala) {
      definirSituacao(g.id, 'aviso', 'Sem fala compreensível: nada foi alterado');
      return 'erro';
    }

    definirSituacao(g.id, 'ativo', 'Salvando…');
    const resultado = {
      grupo: g,
      // A empresa do MicroSIP entra aqui, depois da IA (a IA nunca recebe nem escreve o nome)
      resumo: AC.inserirEmpresaNoResumo(job.resumo, g.empresa),
      modelo: job.modeloUsado,
      modeloSolicitado: job.modeloSolicitado,
      opcoes: {
        copiar: estado.prefs.copiar,
        apagarOriginal: estado.prefs.apagarOriginal,
        confirmouApagarSemCopia: estado.prefs.apagarSemCopiaConfirmado,
      },
      relatorio: null,
    };
    await incrementarContador(job.modeloUsado);
    await tentarSalvar(resultado);
    await salvarNoHistorico(resultado);

    // Sai da lista de pendentes (o original já foi marcado/apagado, ou o usuário vê o aviso no cartão)
    const nomes = new Set(g.itens.map((i) => i.nome));
    estado.externos = estado.externos.filter((i) => !nomes.has(i.nome));
    estado.pendentes = estado.pendentes.filter((i) => !nomes.has(i.nome));
    estado.selecionados.delete(g.id);
    estado.situacao.delete(g.id);
    estado.resultados.unshift(resultado);
    // Quem está lendo um resumo mais antigo continua nele; no primeiro, aparece o novo
    if (estado.indiceResultado > 0) estado.indiceResultado++;
    recalcularGrupos();
    render();
    renderResultados();
    return 'ok';
  }

  /** Coloca o resumo no Histórico do popup (mesma lista dos chats, até 20 itens). */
  async function salvarNoHistorico(r) {
    try {
      const d = await chrome.storage.local.get('historicoResumos');
      const item = AC.montarItemHistorico(r.grupo, r.resumo, r.modelo);
      const { historico } = AC.adicionarAoHistorico(d.historicoResumos || [], item, AC.LIMITE_HISTORICO);
      await chrome.storage.local.set({ historicoResumos: historico });
    } catch (e) {
      console.warn('[Audio] Não foi possível salvar no histórico:', e);
    }
  }

  async function tentarSalvar(r) {
    try {
      if (estado.raiz && !(await temPermissao(estado.raiz))) {
        throw new Error('Sem permissão na pasta. Clique em "Permitir acesso à pasta" e depois em "Salvar na pasta".');
      }
      r.relatorio = await AC.salvarResultado(estado.raiz, r.grupo, r.resumo, r.modelo, r.opcoes);
    } catch (e) {
      r.relatorio = { txt: null, pasta: null, copias: [], marcados: [], apagados: [], avisos: [e.message] };
    }
  }

  // ─────────────────────────────────────────────
  // Fila (um resumo por vez)
  // ─────────────────────────────────────────────

  async function iniciarResumos(grupos) {
    if (estado.executando || grupos.length === 0) return;
    const audios = grupos.reduce((s, g) => s + g.itens.length, 0);
    if (grupos.length > AC.LIMITE_CONFIRMACAO) {
      const ok = confirm(
        `Você vai gerar ${grupos.length} resumos (${audios} áudios).\n\n` +
          'Cada resumo usa uma requisição da cota diária do Gemini, e a fila pode levar vários minutos ' +
          'com esta página aberta.\n\nContinuar?'
      );
      if (!ok) return;
    }
    await executarFila(grupos);
  }

  async function executarFila(grupos) {
    estado.executando = true;
    estado.parar = false;
    limparMensagem();
    render();

    let ok = 0;
    let falhas = 0;
    let cotaEsgotada = false;
    for (let i = 0; i < grupos.length; i++) {
      if (estado.parar) break;
      $('progresso').hidden = false;
      $('progresso').textContent = `Resumindo ${i + 1} de ${grupos.length}… (um de cada vez; mantenha esta página aberta)`;
      const r = await processarGrupo(grupos[i]);
      if (r === 'ok') ok++;
      else falhas++;
      if (r === 'cota_diaria') {
        cotaEsgotada = true;
        break;
      }
      if (i < grupos.length - 1 && !estado.parar) await dormir(INTERVALO_ENTRE_RESUMOS_MS);
    }

    estado.executando = false;
    $('progresso').hidden = true;
    const restantes = grupos.length - ok - falhas;
    const linhas = [`${ok} resumo(s) gerado(s)${falhas ? `, ${falhas} com problema` : ''}.`];
    if (cotaEsgotada) linhas.push('A fila parou: a cota diária do Gemini acabou em todos os modelos.');
    else if (restantes > 0) linhas.push(`${restantes} ficou(aram) sem processar.`);
    // A lista é relida antes do aviso final: quando ele aparece, a tela já está atualizada
    await atualizarLista('silencioso');
    mostrar(falhas || cotaEsgotada ? 'aviso' : 'ok', linhas.join('\n'));
  }

  // ─────────────────────────────────────────────
  // Resultados e cópia
  // ─────────────────────────────────────────────

  async function copiarResumo(resumo) {
    const html = AC.markdownParaHtml(resumo);
    const texto = AC.markdownParaTexto(resumo);
    const completo =
      '<!DOCTYPE html><html><head><meta charset="UTF-8"></head>' +
      '<body style="font-family: Arial, sans-serif; font-size: 13px; color: #333; line-height: 1.6;">' +
      `${html}</body></html>`;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([completo], { type: 'text/html' }),
          'text/plain': new Blob([texto], { type: 'text/plain' }),
        }),
      ]);
      return true;
    } catch (_) {
      try {
        await navigator.clipboard.writeText(texto);
        return true;
      } catch (e) {
        return false;
      }
    }
  }

  function descricaoSalvo(r) {
    const rel = r.relatorio;
    if (!rel) return { texto: '', problema: false };
    const partes = [];
    if (rel.txt) partes.push(`resumo salvo em ${rel.pasta}\\${rel.txt}`);
    if (rel.copias.length) partes.push(`${rel.copias.length} áudio(s) copiado(s) para a pasta do dia`);
    if (rel.marcados.length) partes.push(`${rel.marcados.length} original(is) marcado(s) como [RESUMIDO]`);
    if (rel.apagados.length) partes.push(`${rel.apagados.length} original(is) apagado(s)`);
    const avisos = rel.avisos.length ? ` ⚠️ ${rel.avisos.join(' ')}` : '';
    return { texto: `${partes.length ? '✔ ' + partes.join(' · ') : ''}${avisos}`.trim(), problema: rel.avisos.length > 0 };
  }

  function cartaoResultado(r) {
    const g = r.grupo;
    const div = document.createElement('div');
    div.className = 'resultado';

    const topo = document.createElement('div');
    topo.className = 'topo';
    const titulo = document.createElement('span');
    titulo.className = 'titulo';
    const tel = g.telefone ? ` · ${AC.formatarTelefone(g.telefone)}` : '';
    const empresa = g.empresa ? ` · ${g.empresa}` : '';
    titulo.textContent = `${AC.formatarDataBR(g.data)} · ${g.itens.map((i) => i.hora).join(', ')}${tel}${empresa}`;
    const modelo = document.createElement('span');
    modelo.className = 'muted pequeno';
    const usado = NOMES_MODELOS[r.modelo] || r.modelo || '';
    const trocou = r.modeloSolicitado && r.modelo && r.modelo !== r.modeloSolicitado;
    modelo.textContent = usado ? `${usado}${trocou ? ' (fallback)' : ''}` : '';
    const espaco = document.createElement('span');
    espaco.className = 'espaco';

    const btnCopiar = document.createElement('button');
    btnCopiar.className = 'primario mini';
    btnCopiar.textContent = '📋 Copiar com formatação';
    btnCopiar.addEventListener('click', async () => {
      const ok = await copiarResumo(r.resumo);
      btnCopiar.textContent = ok ? '✅ Copiado!' : '❌ Não foi possível copiar';
      setTimeout(() => (btnCopiar.textContent = '📋 Copiar com formatação'), 2000);
    });
    topo.append(titulo, modelo, espaco, btnCopiar);

    if (r.relatorio && !r.relatorio.txt && estado.handle) {
      const btnSalvar = document.createElement('button');
      btnSalvar.className = 'aviso mini';
      btnSalvar.textContent = '💾 Salvar na pasta';
      btnSalvar.addEventListener('click', async () => {
        if (estado.handle && !(await temPermissao(estado.handle))) {
          const p = await estado.handle.requestPermission({ mode: 'readwrite' });
          if (p === 'granted') estado.raiz = estado.handle;
        }
        await tentarSalvar(r);
        renderResultados();
        await atualizarLista();
      });
      topo.append(btnSalvar);
    }

    const corpo = document.createElement('div');
    corpo.className = 'corpo';
    corpo.innerHTML = AC.markdownParaHtml(r.resumo); // markdownParaHtml escapa o HTML antes de aplicar negrito

    div.append(topo, corpo);
    const salvo = descricaoSalvo(r);
    if (salvo.texto) {
      const rodape = document.createElement('div');
      rodape.className = `salvo${salvo.problema ? ' problema' : ''}`;
      rodape.textContent = salvo.texto;
      div.append(rodape);
    }
    return div;
  }

  /** Mostra um resumo por vez, como a aba Histórico do popup: 1 / N, sendo 1 o último gerado. */
  function renderResultados() {
    const n = estado.resultados.length;
    $('secResultados').hidden = n === 0;
    if (n === 0) {
      estado.indiceResultado = 0;
      $('resultados').replaceChildren();
      return;
    }
    estado.indiceResultado = Math.min(Math.max(estado.indiceResultado, 0), n - 1);
    $('resultados').replaceChildren(cartaoResultado(estado.resultados[estado.indiceResultado]));
    $('resIndice').textContent = `${estado.indiceResultado + 1} / ${n}`;
    $('btnResAnterior').disabled = estado.indiceResultado <= 0;
    $('btnResProximo').disabled = estado.indiceResultado >= n - 1;
  }

  function navegarResultados(passo) {
    estado.indiceResultado += passo;
    renderResultados();
  }

  // ─────────────────────────────────────────────
  // Apagar áudios já resumidos
  // ─────────────────────────────────────────────

  async function apagarResumidosClick() {
    if (!estado.raiz || estado.marcados.length === 0) return;
    let lista;
    try {
      lista = await AC.listarResumidosApagaveis(estado.raiz, estado.marcados);
    } catch (e) {
      mostrar('erro', `Não foi possível conferir as cópias: ${e.message}`);
      return;
    }
    const comCopia = lista.filter((l) => l.temCopia);
    const semCopia = lista.filter((l) => !l.temCopia);

    const ok = confirm(
      `Apagar os áudios marcados como [RESUMIDO]?\n\n` +
        `• ${comCopia.length} com cópia conferida na pasta do dia\n` +
        `• ${semCopia.length} SEM cópia conferida (só existem aqui)\n\n` +
        'A exclusão não passa pela Lixeira do Windows.'
    );
    if (!ok) return;

    let alvo = comCopia;
    if (semCopia.length > 0) {
      const incluir = confirm(
        `${semCopia.length} áudio(s) não têm cópia conferida e seriam perdidos (os resumos .txt continuam salvos).\n\n` +
          'OK = apagar TODOS, inclusive os sem cópia.\nCancelar = apagar só os que têm cópia conferida.'
      );
      if (incluir) alvo = lista;
    }
    if (alvo.length === 0) {
      mostrar('aviso', 'Nada foi apagado.');
      return;
    }
    const r = await AC.apagarResumidos(estado.raiz, alvo);
    mostrar(r.erros.length ? 'aviso' : 'ok', `${r.apagados.length} áudio(s) apagado(s).` + (r.erros.length ? `\nFalhas:\n${r.erros.join('\n')}` : ''));
    await atualizarLista();
  }

  // ─────────────────────────────────────────────
  // Período: único filtro de uso diário que fica nesta página
  // (unificar, copiar, apagar, modelo e prompt ficam em Configurações → Áudio)
  // ─────────────────────────────────────────────

  async function salvarPeriodo(periodo) {
    const s = await chrome.storage.local.get('audioPrefs');
    await chrome.storage.local.set({ audioPrefs: { ...PREFS_PADRAO, ...(s.audioPrefs || {}), periodo } });
  }

  function ligarOpcoes() {
    $('selPeriodo').addEventListener('change', async (e) => {
      estado.prefs.periodo = Number(e.target.value);
      await salvarPeriodo(estado.prefs.periodo);
      recalcularGrupos();
      render();
    });
  }

  // ─────────────────────────────────────────────
  // Início
  // ─────────────────────────────────────────────

  function ligarEventos() {
    $('btnReconectar').addEventListener('click', reconectar);
    $('btnConfig').addEventListener('click', abrirConfiguracoes);
    $('btnConfigurarPasta').addEventListener('click', abrirConfiguracoes);

    // Alterações feitas na aba Áudio das configurações valem aqui sem recarregar a página
    chrome.storage.onChanged.addListener(async (mudancas, area) => {
      if (area !== 'local') return;
      const chaves = ['audioPrefs', 'geminiModel', 'audioPromptAtivo', 'audioPromptPersonalizado'];
      if (chaves.some((k) => k in mudancas)) {
        await carregarConfig();
        if (!estado.executando) {
          recalcularGrupos();
          render();
        }
      }
      if ('audioPastaAtualizadaEm' in mudancas && !estado.executando) await restaurarPasta();
      // Histórico do MicroSIP escolhido/removido (ou nomes guardados apagados) em Configurações → Áudio
      if ('audioHistoricoAtualizadoEm' in mudancas && !estado.executando) {
        await carregarGuardaEmpresas();
        await atualizarEmpresas();
        recalcularGrupos();
        render();
      }
    });
    $('btnPermitirHistorico').addEventListener('click', permitirHistorico);
    $('btnAtualizar').addEventListener('click', () => atualizarLista('manual'));
    window.addEventListener('focus', atualizarAoVoltar);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) atualizarAoVoltar();
    });
    $('btnLimparResultados').addEventListener('click', () => {
      const naoSalvos = estado.resultados.filter((r) => !r.relatorio || !r.relatorio.txt).length;
      if (
        naoSalvos > 0 &&
        !confirm(`${naoSalvos} resumo(s) não foram salvos em .txt. Eles continuam no Histórico do popup, mas saem desta tela.\n\nLimpar mesmo assim?`)
      ) {
        return;
      }
      estado.resultados = [];
      estado.indiceResultado = 0;
      renderResultados();
    });
    $('btnApagarResumidos').addEventListener('click', apagarResumidosClick);
    $('btnResAnterior').addEventListener('click', () => navegarResultados(-1));
    $('btnResProximo').addEventListener('click', () => navegarResultados(1));
    $('btnParar').addEventListener('click', () => {
      estado.parar = true;
      $('btnParar').disabled = true;
      $('progresso').textContent = 'Parando depois do resumo em andamento…';
    });

    $('chkTodos').addEventListener('change', (e) => {
      estado.selecionados = e.target.checked ? new Set(estado.grupos.map((g) => g.id)) : new Set();
      render();
    });
    $('btnSelecionados').addEventListener('click', () =>
      iniciarResumos(estado.grupos.filter((g) => estado.selecionados.has(g.id)))
    );
    $('btnTodos').addEventListener('click', () => iniciarResumos([...estado.grupos]));

    const zona = $('dropZone');
    zona.addEventListener('click', () => $('inputArquivos').click());
    zona.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') $('inputArquivos').click();
    });
    $('inputArquivos').addEventListener('change', (e) => {
      adicionarArquivos([...e.target.files]);
      e.target.value = '';
    });
    zona.addEventListener('dragover', (e) => {
      e.preventDefault();
      zona.classList.add('sobre');
    });
    zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
    zona.addEventListener('drop', (e) => {
      e.preventDefault();
      zona.classList.remove('sobre');
      adicionarArquivos([...e.dataTransfer.files]);
    });
    // Soltar fora da área não deve abrir o arquivo no navegador
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    window.addEventListener('beforeunload', (e) => {
      if (estado.executando) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function iniciar() {
    ligarEventos();
    ligarOpcoes();
    await carregarConfig();

    render();
    await atualizarContador();
    await carregarGuardaEmpresas();
    await restaurarPasta();
    if (!estado.raiz) await atualizarEmpresas(); // sem pasta liberada: só o aviso do histórico (e áudios arrastados)
  }

  iniciar().catch((e) => mostrar('erro', `Erro ao iniciar a página: ${e.message}`));
})();
