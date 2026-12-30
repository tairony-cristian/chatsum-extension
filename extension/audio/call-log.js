/**
 * Nome da empresa de cada ligação, a partir do histórico de chamadas do MicroSIP (call_log.db).
 *
 * - Leitor mínimo de SQLite (só leitura): o histórico do MicroSIP é uma tabela simples,
 *   então não é preciso embutir uma biblioteca de SQLite na extensão.
 * - Cruza a gravação (telefone + horário do nome do arquivo) com o histórico.
 * - "Guarda de nomes": o MicroSIP mantém só as últimas ~1.000 chamadas; o nome achado é guardado
 *   na extensão (chrome.storage.local, chave audioEmpresas) por 90 dias, para sobreviver a isso.
 *
 * Sem DOM e sem chrome.*: testável fora do navegador. Os dados nunca saem do computador.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CallLog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIAS_GUARDA = 90;
  const JANELA_SEGUNDOS = 600; // o histórico registra o início da chamada; a gravação, o início do áudio
  const MAX_LINHAS = 500000;
  const MAX_NOME = 80;

  // ─────────────────────────────────────────────
  // Leitor mínimo de SQLite
  // ─────────────────────────────────────────────

  function varint(b, p) {
    let v = 0;
    for (let i = 0; i < 8; i++) {
      const c = b[p + i];
      v = v * 128 + (c & 0x7f);
      if (!(c & 0x80)) return [v, i + 1];
    }
    return [v * 256 + b[p + 8], 9];
  }

  function inteiroComSinal(b, p, n) {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + b[p + i];
    const limite = Math.pow(2, 8 * n - 1);
    return v >= limite ? v - Math.pow(2, 8 * n) : v;
  }

  function decodificarRegistro(payload, decoder) {
    const [tamCab, l0] = varint(payload, 0);
    const tipos = [];
    let p = l0;
    while (p < tamCab) {
      const [t, l] = varint(payload, p);
      tipos.push(t);
      p += l;
    }
    const valores = [];
    let pos = tamCab;
    for (const t of tipos) {
      if (t === 0) valores.push(null);
      else if (t >= 1 && t <= 6) {
        const n = [0, 1, 2, 3, 4, 6, 8][t];
        valores.push(inteiroComSinal(payload, pos, n));
        pos += n;
      } else if (t === 7) {
        valores.push(new DataView(payload.buffer, payload.byteOffset + pos, 8).getFloat64(0));
        pos += 8;
      } else if (t === 8) valores.push(0);
      else if (t === 9) valores.push(1);
      else if (t >= 12) {
        const n = t % 2 === 0 ? (t - 12) / 2 : (t - 13) / 2;
        const bruto = payload.subarray(pos, pos + n);
        valores.push(t % 2 === 0 ? bruto : decoder.decode(bruto));
        pos += n;
      } else throw new Error('Formato de registro desconhecido no arquivo.');
    }
    return valores;
  }

  /** Percorre todas as linhas de uma tabela (b-tree) e devolve [{rowid, valores}]. */
  function lerTabela(buf, raiz) {
    const b = buf;
    if (b.length < 100 || String.fromCharCode(...b.subarray(0, 15)) !== 'SQLite format 3') {
      throw new Error('O arquivo não é um banco SQLite (esperado: call_log.db do MicroSIP).');
    }
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let tamPagina = dv.getUint16(16);
    if (tamPagina === 1) tamPagina = 65536;
    const U = tamPagina - b[20];
    const codificacao = dv.getUint32(56);
    const decoder = new TextDecoder(codificacao === 2 ? 'utf-16le' : codificacao === 3 ? 'utf-16be' : 'utf-8');
    const totalPaginas = Math.floor(b.length / tamPagina);
    const linhas = [];

    const ok = (n) => Number.isInteger(n) && n >= 1 && n <= totalPaginas;

    function lerPayload(posCelula) {
      const [P, l1] = varint(b, posCelula);
      const [rowid, l2] = varint(b, posCelula + l1);
      const ini = posCelula + l1 + l2;
      const X = U - 35;
      let local = P;
      if (P > X) {
        const M = Math.floor(((U - 12) * 32) / 255) - 23;
        const K = M + ((P - M) % (U - 4));
        local = K <= X ? K : M;
      }
      if (local === P) return { rowid, payload: b.subarray(ini, ini + P) };
      const payload = new Uint8Array(P);
      payload.set(b.subarray(ini, ini + local), 0);
      let copiado = local;
      let pg = dv.getUint32(ini + local);
      let voltas = 0;
      while (copiado < P) {
        if (!ok(pg) || ++voltas > totalPaginas) throw new Error('Arquivo corrompido (páginas de continuação).');
        const off = (pg - 1) * tamPagina;
        const n = Math.min(U - 4, P - copiado);
        payload.set(b.subarray(off + 4, off + 4 + n), copiado);
        copiado += n;
        pg = dv.getUint32(off);
      }
      return { rowid, payload };
    }

    function visitar(n, prof) {
      if (!ok(n) || prof > 32) throw new Error('Arquivo corrompido (estrutura de páginas).');
      const base = (n - 1) * tamPagina;
      const h = n === 1 ? base + 100 : base;
      const tipo = b[h];
      const nCelulas = dv.getUint16(h + 3);
      if (tipo === 0x0d) {
        for (let i = 0; i < nCelulas; i++) {
          if (linhas.length > MAX_LINHAS) throw new Error('Arquivo grande demais.');
          const { rowid, payload } = lerPayload(base + dv.getUint16(h + 8 + 2 * i));
          linhas.push({ rowid, valores: decodificarRegistro(payload, decoder) });
        }
      } else if (tipo === 0x05) {
        for (let i = 0; i < nCelulas; i++) visitar(dv.getUint32(base + dv.getUint16(h + 12 + 2 * i)), prof + 1);
        visitar(dv.getUint32(h + 8), prof + 1);
      } else {
        throw new Error('Arquivo corrompido (tipo de página inesperado).');
      }
    }

    visitar(raiz, 0);
    return linhas;
  }

  /** Nomes das colunas a partir do CREATE TABLE. */
  function colunasDoSql(sql) {
    const ini = sql.indexOf('(');
    const fim = sql.lastIndexOf(')');
    if (ini < 0 || fim < ini) return [];
    return sql
      .slice(ini + 1, fim)
      .split(',')
      .map((c) => c.trim().split(/\s+/)[0].replace(/^["'`[]|["'`\]]$/g, '').toLowerCase())
      .filter(Boolean);
  }

  /**
   * Lê o histórico de chamadas do MicroSIP.
   * @param {ArrayBuffer|Uint8Array} dados  conteúdo do call_log.db
   * @returns {Array<{number, name, type, time, duration}>}  time em segundos (epoch)
   */
  function lerCallLog(dados) {
    const b = dados instanceof Uint8Array ? dados : new Uint8Array(dados);
    const mestre = lerTabela(b, 1);
    // sqlite_master: type, name, tbl_name, rootpage, sql
    const t = mestre.find((l) => l.valores[0] === 'table' && l.valores[1] === 'call_log');
    if (!t) throw new Error('Este arquivo não tem a tabela call_log do MicroSIP.');
    const colunas = colunasDoSql(String(t.valores[4] || ''));
    const idx = (nome) => colunas.indexOf(nome);
    const iNumber = idx('number');
    const iName = idx('name');
    const iTime = idx('time');
    if (iNumber < 0 || iName < 0 || iTime < 0) throw new Error('Formato do histórico do MicroSIP não reconhecido.');
    const iType = idx('type');
    const iDur = idx('duration');
    return lerTabela(b, t.valores[3]).map((l) => ({
      number: String(l.valores[iNumber] ?? ''),
      name: String(l.valores[iName] ?? ''),
      type: iType >= 0 ? l.valores[iType] : null,
      time: Number(l.valores[iTime]) || 0,
      duration: iDur >= 0 ? Number(l.valores[iDur]) || 0 : 0,
    }));
  }

  // ─────────────────────────────────────────────
  // Cruzamento gravação x histórico
  // ─────────────────────────────────────────────

  function soDigitos(s) {
    return String(s || '').split('@')[0].replace(/\D/g, '');
  }

  /** Nome de empresa de verdade: não vazio, não "Unknown" e não só um número de telefone. */
  function ehNomeDeEmpresa(nome) {
    const n = String(nome || '').trim();
    if (!n) return false;
    if (/^(unknown|desconhecido|anonymous|anonimo|anônimo)$/i.test(n)) return false;
    // Só dígitos e pontuação (inclui o próprio número repetido, como o MicroSIP faz nas ligações feitas)
    if (/^[\d\s()+\-.@:]+$/.test(n)) return false;
    return true;
  }

  /** Limpa o nome vindo do histórico (espaços, tamanho). */
  function limparEmpresa(nome) {
    return String(nome || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_NOME)
      .trim();
  }

  function epochDoItem(item) {
    const o = item.ordem; // AAAAMMDDHHMMSS
    if (!o || o.length < 14) return null;
    return new Date(+o.slice(0, 4), +o.slice(4, 6) - 1, +o.slice(6, 8), +o.slice(8, 10), +o.slice(10, 12), +o.slice(12, 14)).getTime() / 1000;
  }

  /** Empresa de uma gravação: chamada do mesmo telefone mais próxima do horário, com nome válido. */
  function acharEmpresa(item, entradas, janela = JANELA_SEGUNDOS) {
    const tel = soDigitos(item.telefone);
    const alvo = epochDoItem(item);
    if (tel.length < 8 || alvo === null) return '';
    const fim = tel.slice(-8);
    let melhor = null;
    for (const e of entradas) {
      const dif = Math.abs(e.time - alvo);
      if (dif > janela) continue;
      const num = soDigitos(e.number);
      if (num.length < 8 || num.slice(-8) !== fim) continue;
      if (!ehNomeDeEmpresa(e.name)) continue;
      if (!melhor || dif < melhor.dif) melhor = { dif, nome: e.name };
    }
    return melhor ? limparEmpresa(melhor.nome) : '';
  }

  // ─────────────────────────────────────────────
  // Guarda de nomes (90 dias)
  // ─────────────────────────────────────────────

  /** Chave da gravação: data/hora + telefone do nome do arquivo. */
  function chaveGuarda(item) {
    return item.telefone && item.ordem ? `${item.ordem}|${item.telefone}` : '';
  }

  /** Remove da guarda o que tem mais de `dias` dias (pela data da gravação). */
  function podarGuarda(guarda, hoje = new Date(), dias = DIAS_GUARDA) {
    const corte = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - dias);
    const corteStr = `${corte.getFullYear()}${String(corte.getMonth() + 1).padStart(2, '0')}${String(corte.getDate()).padStart(2, '0')}`;
    const nova = {};
    for (const [k, v] of Object.entries(guarda || {})) {
      if (typeof v !== 'string' || !v) continue;
      if (k.slice(0, 8) >= corteStr) nova[k] = v;
    }
    return nova;
  }

  /**
   * Preenche item.empresa dos itens (sem sobrescrever). Primeiro a guarda, depois o histórico.
   * @returns {{guarda, alterada: boolean, achadas: number}}  guarda atualizada (já podada)
   */
  function aplicarEmpresas(itens, { entradas = [], guarda = {}, hoje = new Date() } = {}) {
    const podada = podarGuarda(guarda, hoje);
    let alterada = Object.keys(podada).length !== Object.keys(guarda || {}).length;
    let achadas = 0;
    for (const item of itens) {
      if (item.empresa) {
        achadas++;
        continue;
      }
      const chave = chaveGuarda(item);
      if (!chave) continue;
      let empresa = podada[chave] || '';
      if (!empresa && entradas.length) {
        empresa = acharEmpresa(item, entradas);
        if (empresa) {
          podada[chave] = empresa;
          alterada = true;
        }
      }
      if (empresa) {
        item.empresa = empresa;
        achadas++;
      }
    }
    return { guarda: podada, alterada, achadas };
  }

  // ─────────────────────────────────────────────
  // Atalho (hard link) fora do AppData
  // O Chrome não deixa uma extensão abrir arquivos dentro de AppData (pasta de sistema para ele).
  // Um hard link é o mesmo arquivo com um segundo nome em outra pasta: sempre mostra o conteúdo
  // atual do call_log.db e não precisa de administrador. A pasta fica fora do OneDrive de propósito:
  // o histórico tem nomes e telefones de clientes.
  // ─────────────────────────────────────────────

  const PASTA_ATALHO = 'C:\\ChatSum';
  const CAMINHO_ATALHO = 'C:\\ChatSum\\call_log.db';
  const NOME_SCRIPT = 'chatsum-criar-atalho-historico.bat';

  /**
   * Script .bat que cria a pasta e o atalho. Pode ser executado de novo a qualquer momento:
   * apaga só o atalho antigo (o call_log.db do MicroSIP nunca é apagado) e cria outro.
   * Só ASCII (o cmd.exe do Windows não lê UTF-8 de forma confiável). ORIGEM e PASTA podem vir
   * definidas no ambiente (usado nos testes); sem isso valem os padrões.
   */
  function scriptAtalho() {
    const linhas = [
      '@echo off',
      'setlocal',
      'title ChatSum - atalho do historico do MicroSIP',
      'if not defined ORIGEM set "ORIGEM=%APPDATA%\\MicroSIP\\call_log.db"',
      `if not defined PASTA set "PASTA=${PASTA_ATALHO}"`,
      'set "ATALHO=%PASTA%\\call_log.db"',
      'echo.',
      'echo ChatSum - criando o atalho do historico de chamadas do MicroSIP',
      'echo.',
      'if not exist "%ORIGEM%" goto :sem_origem',
      'if not exist "%PASTA%" mkdir "%PASTA%"',
      'if not exist "%PASTA%" goto :sem_pasta',
      'if exist "%ATALHO%" echo Removendo o atalho antigo...',
      'if exist "%ATALHO%" del /f /q "%ATALHO%"',
      'if exist "%ATALHO%" goto :nao_apagou',
      'mklink /H "%ATALHO%" "%ORIGEM%"',
      'if errorlevel 1 goto :falhou',
      'echo.',
      'echo [OK] Atalho criado: %ATALHO%',
      'echo.',
      'echo Agora, na extensao ChatSum: Configuracoes - Audio - Escolher call_log.db',
      'echo e selecione o arquivo %ATALHO%',
      'goto :fim',
      ':sem_origem',
      'echo [ERRO] Nao encontrei o historico do MicroSIP em:',
      'echo        %ORIGEM%',
      'echo Se o seu MicroSIP e portatil, o arquivo fica na pasta do MicroSIP.exe.',
      'echo Nesse caso, abra este arquivo no Bloco de Notas e ajuste a linha "set ORIGEM".',
      'goto :fim',
      ':sem_pasta',
      'echo [ERRO] Nao foi possivel criar a pasta %PASTA%.',
      'goto :fim',
      ':nao_apagou',
      'echo [ERRO] Nao foi possivel apagar o atalho antigo em %ATALHO%.',
      'echo Feche programas que estejam usando o arquivo e tente de novo.',
      'goto :fim',
      ':falhou',
      'echo [ERRO] Nao foi possivel criar o atalho.',
      'echo O atalho so funciona no mesmo disco do MicroSIP, e %PASTA% precisa estar nele.',
      ':fim',
      'echo.',
      'if not defined SEM_PAUSA pause',
      'endlocal',
      '',
    ];
    return linhas.join('\r\n');
  }

  return {
    PASTA_ATALHO,
    CAMINHO_ATALHO,
    NOME_SCRIPT,
    scriptAtalho,
    DIAS_GUARDA,
    JANELA_SEGUNDOS,
    lerCallLog,
    ehNomeDeEmpresa,
    acharEmpresa,
    chaveGuarda,
    podarGuarda,
    aplicarEmpresas,
  };
});
