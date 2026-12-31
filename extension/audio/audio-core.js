/**
 * Núcleo da página de resumo de ligações (sem DOM, testável fora do navegador).
 *
 * - Interpreta o nome do arquivo gravado: AAAAMMDD-HHMMSS-TELEFONE-incoming|outgoing-Tecnico.mp3
 * - Agrupa ligações pendentes do mesmo cliente (telefone) no mesmo dia
 * - Operações na pasta de gravações (File System Access API): pasta do dia, cópia do áudio,
 *   resumo .txt, marcação [RESUMIDO] e exclusão
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AudioCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PREFIXO_RESUMIDO = '[RESUMIDO] ';
  const EXTENSOES_AUDIO = ['mp3', 'wav', 'aac', 'ogg', 'flac', 'aiff', 'aif'];
  const LIMITE_CONFIRMACAO = 15;

  const REGEX_NOME = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d+)-(incoming|outgoing)-(.+?)\.[A-Za-z0-9]+$/;

  // ─────────────────────────────────────────────
  // Nomes
  // ─────────────────────────────────────────────

  function extensaoDe(nome) {
    const i = nome.lastIndexOf('.');
    return i < 0 ? '' : nome.slice(i + 1).toLowerCase();
  }

  function ehAudio(nome) {
    return EXTENSOES_AUDIO.includes(extensaoDe(nome));
  }

  function semExtensao(nome) {
    const i = nome.lastIndexOf('.');
    return i <= 0 ? nome : nome.slice(0, i);
  }

  function estaMarcado(nome) {
    return nome.startsWith(PREFIXO_RESUMIDO);
  }

  function removerPrefixo(nome) {
    return estaMarcado(nome) ? nome.slice(PREFIXO_RESUMIDO.length) : nome;
  }

  function dois(n) {
    return String(n).padStart(2, '0');
  }

  /**
   * Interpreta o nome do áudio. Se não seguir o padrão, usa a data de modificação do arquivo.
   * @returns {{nome, base, marcado, data, hora, horaCompleta, ordem, telefone, direcao, tecnico}}
   */
  function parseNomeAudio(nome, lastModifiedMs) {
    const base = removerPrefixo(nome);
    const m = REGEX_NOME.exec(base);
    if (m) {
      const [, ano, mes, dia, hh, mm, ss, telefone, direcao, tecnico] = m;
      return {
        nome,
        base,
        marcado: estaMarcado(nome),
        data: `${ano}-${mes}-${dia}`,
        hora: `${hh}:${mm}`,
        horaCompleta: `${hh}:${mm}:${ss}`,
        ordem: `${ano}${mes}${dia}${hh}${mm}${ss}`,
        telefone,
        direcao,
        tecnico: tecnico.replace(/_/g, ' ').trim(),
      };
    }
    const d = new Date(lastModifiedMs || Date.now());
    const data = `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
    const hora = `${dois(d.getHours())}:${dois(d.getMinutes())}`;
    return {
      nome,
      base,
      marcado: estaMarcado(nome),
      data,
      hora,
      horaCompleta: `${hora}:${dois(d.getSeconds())}`,
      ordem: data.replace(/-/g, '') + hora.replace(':', '') + dois(d.getSeconds()),
      telefone: '',
      direcao: '',
      tecnico: '',
    };
  }

  /** Troca caracteres que o Windows não aceita em nomes de arquivo e limita o tamanho. */
  function nomeSeguroArquivo(texto, max = 60) {
    return String(texto || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.]+|[\s.]+$/g, '')
      .slice(0, max)
      .replace(/[\s.]+$/g, '');
  }

  /** "<nome original> - <EMPRESA>.<ext>"; sem empresa, devolve o nome original. */
  function comEmpresaNoNome(nome, empresa) {
    const seguro = nomeSeguroArquivo(empresa);
    if (!seguro) return nome;
    const i = nome.lastIndexOf('.');
    return i <= 0 ? `${nome} - ${seguro}` : `${nome.slice(0, i)} - ${seguro}${nome.slice(i)}`;
  }

  /** Nome da cópia do áudio na pasta do dia (com a empresa, quando conhecida). O original não é renomeado. */
  function nomeCopia(item) {
    return comEmpresaNoNome(item.base, item.empresa);
  }

  function formatarTelefone(tel) {
    if (!tel) return '';
    if (tel.length === 11) return `(${tel.slice(0, 2)}) ${tel.slice(2, 7)}-${tel.slice(7)}`;
    if (tel.length === 10) return `(${tel.slice(0, 2)}) ${tel.slice(2, 6)}-${tel.slice(6)}`;
    return tel;
  }

  function formatarDataBR(dataIso) {
    const [a, m, d] = dataIso.split('-');
    return `${d}/${m}/${a}`;
  }

  function rotuloDirecao(direcao) {
    return direcao === 'incoming' ? 'recebida' : direcao === 'outgoing' ? 'feita' : 'sentido desconhecido';
  }

  // ─────────────────────────────────────────────
  // Agrupamento (mesmo cliente, mesmo dia, pendentes)
  // ─────────────────────────────────────────────

  /**
   * @param {Array} itens  itens pendentes (resultado de parseNomeAudio + file/handle)
   * @param {boolean} unificar  junta ligações com mesmo telefone e mesma data
   * @returns {Array<{id, data, telefone, itens, tamanho}>} mais recentes primeiro
   */
  function agruparItens(itens, unificar) {
    const ordenados = [...itens].sort((a, b) => a.ordem.localeCompare(b.ordem));
    const grupos = new Map();
    for (const item of ordenados) {
      const chave = unificar && item.telefone ? `${item.data}|${item.telefone}` : `unico|${item.nome}|${item.ordem}`;
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push(item);
    }
    return [...grupos.values()]
      .map((lista) => ({
        id: lista.map((i) => i.nome).join('||'),
        data: lista[0].data,
        telefone: lista[0].telefone,
        empresa: (lista.find((i) => i.empresa) || {}).empresa || '',
        itens: lista,
        tamanho: lista.reduce((s, i) => s + (i.tamanho || 0), 0),
      }))
      .sort((a, b) => b.itens[0].ordem.localeCompare(a.itens[0].ordem));
  }

  function filtrarPorPeriodo(itens, dias, agora = new Date()) {
    if (!dias) return itens;
    const corte = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - (dias - 1));
    const corteIso = `${corte.getFullYear()}${dois(corte.getMonth() + 1)}${dois(corte.getDate())}`;
    return itens.filter((i) => i.data.replace(/-/g, '') >= corteIso);
  }

  // ─────────────────────────────────────────────
  // Texto do resumo
  // ─────────────────────────────────────────────

  /**
   * Nome do .txt: mesmo nome do áudio; para resumo unificado, nome do 1º áudio + "_unificado".
   * Com a empresa conhecida: "<nome> - <EMPRESA>.txt".
   */
  function nomeTxt(grupo) {
    const primeiro = grupo.itens[0];
    const sufixo = grupo.itens.length > 1 ? '_unificado' : '';
    const empresa = nomeSeguroArquivo(grupo.empresa);
    return `${semExtensao(primeiro.base)}${sufixo}${empresa ? ` - ${empresa}` : ''}.txt`;
  }

  /**
   * Põe "* Empresa: **NOME**." logo abaixo do título 🔴 PROBLEMA RELATADO.
   * A empresa vem do histórico do MicroSIP e é inserida aqui, na extensão, depois que a IA respondeu:
   * a IA nunca recebe o nome (ela entende o nome errado). Sem empresa, o resumo fica como veio.
   */
  function inserirEmpresaNoResumo(resumo, empresa) {
    const nome = String(empresa || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
    if (!nome || !resumo) return resumo;
    if (/^\s*\*\s*Empresa:/im.test(resumo)) return resumo;
    const linha = `* Empresa: **${nome}**.`;
    const m = /^.*PROBLEMA RELATADO.*$/m.exec(resumo);
    if (!m) return `${linha}\n${resumo}`;
    const fim = m.index + m[0].length;
    return `${resumo.slice(0, fim)}\n${linha}${resumo.slice(fim)}`;
  }

  function montarTxt(grupo, resumo, modelo) {
    const cab = [];
    for (const i of grupo.itens) {
      cab.push(
        `Ligação ${rotuloDirecao(i.direcao)} em ${formatarDataBR(i.data)} às ${i.hora}` +
          (i.empresa ? ` | Empresa: ${i.empresa}` : '') +
          (i.telefone ? ` | Telefone: ${formatarTelefone(i.telefone)}` : '') +
          ` | Áudio: ${i.base}`
      );
    }
    if (modelo) cab.push(`Modelo: ${modelo}`);
    return `${cab.join('\n')}\n${'-'.repeat(60)}\n${resumo.trim()}\n`;
  }

  // ─────────────────────────────────────────────
  // Histórico do popup (mesmo formato dos resumos de chat)
  // ─────────────────────────────────────────────

  const LIMITE_HISTORICO = 20;

  /** Item do histórico: razão social mostra a ligação (telefone); o ticket pode ser editado no popup. */
  function montarItemHistorico(grupo, resumo, modelo, agora = new Date()) {
    const primeiro = grupo.itens[0];
    const tel = grupo.telefone ? formatarTelefone(grupo.telefone) : 'sem telefone';
    const qtd = grupo.itens.length > 1 ? ` (${grupo.itens.length} ligações)` : '';
    // Com a empresa conhecida (histórico do MicroSIP): "📞 EMPRESA · (telefone)"; sem ela, como sempre foi
    const titulo = grupo.empresa ? `📞 ${grupo.empresa} · ${tel}${qtd}` : `📞 Ligação ${tel}${qtd}`;
    return {
      tipo: 'ligacao',
      resumoHtml: markdownParaHtml(resumo),
      resumoOriginal: resumo,
      razaoSocial: titulo,
      numero: '',
      iaUsada: modelo || 'gemini',
      hora: primeiro.hora,
      data: formatarDataBR(primeiro.data),
      timestamp: agora.toISOString(),
    };
  }

  /** Mais recente primeiro; ignora duplicata (mesmos 200 primeiros caracteres); mantém no máximo `limite`. */
  function adicionarAoHistorico(historico, item, limite = LIMITE_HISTORICO) {
    const assinatura = (item.resumoOriginal || '').substring(0, 200);
    if (historico.some((h) => (h.resumoOriginal || '').substring(0, 200) === assinatura)) {
      return { historico, duplicado: true };
    }
    return { historico: [item, ...historico].slice(0, limite), duplicado: false };
  }

  function escaparHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /** **negrito** em markdown vira <b>, quebras de linha viram <br> (mesmo formato do resumo de chat). */
  function markdownParaHtml(texto) {
    return escaparHtml(texto).replace(/\*\*(.+?)\*\*/gs, '<b>$1</b>').replace(/\n/g, '<br>');
  }

  function markdownParaTexto(texto) {
    return texto.replace(/\*\*(.+?)\*\*/gs, '$1').trim();
  }

  // ─────────────────────────────────────────────
  // Pasta de gravações
  // ─────────────────────────────────────────────

  async function existeArquivo(dir, nome) {
    try {
      return await dir.getFileHandle(nome);
    } catch (e) {
      if (e && e.name === 'NotFoundError') return null;
      throw e;
    }
  }

  async function obterPasta(dir, nome, criar) {
    try {
      return await dir.getDirectoryHandle(nome, { create: !!criar });
    } catch (e) {
      if (!criar && e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return null;
      throw e;
    }
  }

  async function gravar(dir, nome, conteudo) {
    const h = await dir.getFileHandle(nome, { create: true });
    const w = await h.createWritable();
    await w.write(conteudo);
    await w.close();
    return h;
  }

  /** Lê a pasta raiz: separa áudios pendentes dos já marcados como [RESUMIDO]. */
  async function listarRaiz(raiz) {
    const pendentes = [];
    const marcados = [];
    for await (const [nome, h] of raiz.entries()) {
      if (h.kind !== 'file' || !ehAudio(nome)) continue;
      const file = await h.getFile();
      const item = { ...parseNomeAudio(nome, file.lastModified), handle: h, file, tamanho: file.size, externo: false };
      (item.marcado ? marcados : pendentes).push(item);
    }
    return { pendentes, marcados };
  }

  /**
   * Copia o áudio para a pasta do dia. Confere o tamanho antes de dar a cópia como boa.
   * Se já existir um arquivo com o mesmo nome e tamanho, reaproveita. Com tamanho diferente,
   * grava com " (2)", " (3)"... sem sobrescrever nada.
   */
  async function copiarParaPasta(file, destino, nome) {
    let nomeFinal = nome;
    for (let n = 2; ; n++) {
      const existente = await existeArquivo(destino, nomeFinal);
      if (!existente) break;
      if ((await existente.getFile()).size === file.size) return { nome: nomeFinal, reaproveitado: true };
      const ponto = nome.lastIndexOf('.');
      nomeFinal = `${ponto < 0 ? nome : nome.slice(0, ponto)} (${n})${ponto < 0 ? '' : nome.slice(ponto)}`;
    }
    const h = await gravar(destino, nomeFinal, file);
    if ((await h.getFile()).size !== file.size) {
      await destino.removeEntry(nomeFinal);
      throw new Error(`A cópia de "${nome}" ficou com tamanho diferente do original.`);
    }
    return { nome: nomeFinal, reaproveitado: false };
  }

  /** Renomeia o original com o prefixo [RESUMIDO]. Usa move() se o navegador suportar. */
  async function marcarComoResumido(raiz, item) {
    const novo = PREFIXO_RESUMIDO + item.nome;
    if (typeof item.handle.move === 'function') {
      try {
        await item.handle.move(novo);
        return 'move';
      } catch (_) {
        /* sem suporte para arquivos locais: segue para copiar + conferir + apagar */
      }
    }
    const file = await item.handle.getFile();
    const existente = await existeArquivo(raiz, novo);
    if (existente && (await existente.getFile()).size !== file.size) {
      throw new Error(`Já existe um arquivo diferente chamado "${novo}".`);
    }
    if (!existente) {
      const h = await gravar(raiz, novo, file);
      if ((await h.getFile()).size !== file.size) {
        await raiz.removeEntry(novo);
        throw new Error(`Não foi possível marcar "${item.nome}" (cópia com tamanho diferente).`);
      }
    }
    await raiz.removeEntry(item.nome);
    return 'copia';
  }

  /**
   * Grava o resultado de um resumo: .txt, cópia do áudio na pasta do dia e tratamento do original.
   *
   * opcoes: { copiar: bool, apagarOriginal: bool, confirmouApagarSemCopia: bool }
   * O resumo nunca se perde por falha aqui: erros viram avisos no relatório.
   * Um original só é apagado se a cópia foi conferida (ou se o usuário confirmou apagar sem cópia).
   */
  async function salvarResultado(raiz, grupo, resumo, modelo, opcoes) {
    const rel = { txt: null, pasta: null, copias: [], marcados: [], apagados: [], avisos: [] };
    if (!raiz) {
      rel.avisos.push('Pasta de gravações não conectada: o resumo não foi salvo em disco.');
      return rel;
    }
    const dir = await obterPasta(raiz, grupo.data, true);
    rel.pasta = grupo.data;

    try {
      await gravar(dir, nomeTxt(grupo), montarTxt(grupo, resumo, modelo));
      rel.txt = nomeTxt(grupo);
    } catch (e) {
      rel.avisos.push(`Não foi possível salvar o resumo (.txt): ${e.message}`);
    }

    const copiaOk = new Map();
    for (const item of grupo.itens) {
      if (!opcoes.copiar) continue;
      try {
        const r = await copiarParaPasta(item.file, dir, nomeCopia(item));
        rel.copias.push(r.nome);
        copiaOk.set(item, true);
      } catch (e) {
        rel.avisos.push(`Cópia de "${item.base}" falhou: ${e.message}`);
      }
    }

    for (const item of grupo.itens) {
      if (!item.handle) continue; // arrastado de fora da pasta: original não é tocado
      try {
        if (opcoes.apagarOriginal) {
          const seguro = copiaOk.get(item) || (!opcoes.copiar && opcoes.confirmouApagarSemCopia);
          if (!seguro) {
            rel.avisos.push(`Original "${item.nome}" mantido: a cópia não foi confirmada.`);
            continue;
          }
          await raiz.removeEntry(item.nome);
          rel.apagados.push(item.nome);
        } else {
          await marcarComoResumido(raiz, item);
          rel.marcados.push(item.nome);
        }
      } catch (e) {
        rel.avisos.push(`Não foi possível ${opcoes.apagarOriginal ? 'apagar' : 'marcar'} "${item.nome}": ${e.message}`);
      }
    }
    return rel;
  }

  /** Marcados [RESUMIDO] na raiz, indicando se existe cópia conferida (mesmo nome e tamanho) na pasta do dia. */
  async function listarResumidosApagaveis(raiz, marcados) {
    const lista = [];
    for (const item of marcados) {
      let temCopia = false;
      const dir = await obterPasta(raiz, item.data, false);
      if (dir) {
        // A cópia tem o nome original ou "<nome> - <EMPRESA>.<ext>" (empresa conhecida na hora de resumir)
        const semExt = semExtensao(item.base);
        const ext = item.base.slice(semExt.length);
        for await (const [nome, h] of dir.entries()) {
          if (h.kind !== 'file') continue;
          const confere =
            nome === item.base ||
            (nome.startsWith(`${semExt} - `) && nome.slice(semExt.length + 3).toLowerCase().endsWith(ext.toLowerCase()));
          if (confere && (await h.getFile()).size === item.tamanho) {
            temCopia = true;
            break;
          }
        }
      }
      lista.push({ item, temCopia });
    }
    return lista;
  }

  async function apagarResumidos(raiz, lista) {
    const apagados = [];
    const erros = [];
    for (const { item } of lista) {
      try {
        await raiz.removeEntry(item.nome);
        apagados.push(item.nome);
      } catch (e) {
        erros.push(`${item.nome}: ${e.message}`);
      }
    }
    return { apagados, erros };
  }

  return {
    PREFIXO_RESUMIDO,
    EXTENSOES_AUDIO,
    LIMITE_CONFIRMACAO,
    LIMITE_HISTORICO,
    montarItemHistorico,
    adicionarAoHistorico,
    ehAudio,
    estaMarcado,
    removerPrefixo,
    semExtensao,
    parseNomeAudio,
    formatarTelefone,
    formatarDataBR,
    rotuloDirecao,
    nomeSeguroArquivo,
    comEmpresaNoNome,
    nomeCopia,
    inserirEmpresaNoResumo,
    agruparItens,
    filtrarPorPeriodo,
    nomeTxt,
    montarTxt,
    markdownParaHtml,
    markdownParaTexto,
    listarRaiz,
    copiarParaPasta,
    marcarComoResumido,
    salvarResultado,
    listarResumidosApagaveis,
    apagarResumidos,
  };
});
