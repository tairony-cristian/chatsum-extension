/**
 * Acesso compartilhado à pasta de gravações e ao histórico de chamadas do MicroSIP
 * (página de áudios e aba Áudio das configurações).
 * Pasta e arquivo escolhidos ficam no IndexedDB da extensão; as duas páginas leem os mesmos.
 */
(function (root) {
  'use strict';

  const BANCO = 'chatsum-audio';
  const STORE = 'handles';
  const CHAVE = 'gravacoes';
  const CHAVE_HISTORICO = 'historico-microsip';

  function abrirBanco() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(BANCO, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function guardarComo(chave, handle) {
    const db = await abrirBanco();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, chave);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function lerDe(chave) {
    const db = await abrirBanco();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(chave);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  const guardar = (handle) => guardarComo(CHAVE, handle);
  const ler = () => lerDe(CHAVE);

  async function temPermissao(handle) {
    return (await handle.queryPermission({ mode: 'readwrite' })) === 'granted';
  }

  async function pedirPermissao(handle) {
    return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
  }

  /** Abre o seletor de pasta do navegador e guarda a escolha. Lança AbortError se o usuário cancelar. */
  async function escolher() {
    const handle = await root.showDirectoryPicker({ id: 'chatsum-gravacoes', mode: 'readwrite', startIn: 'documents' });
    await guardar(handle);
    return handle;
  }

  // ── histórico de chamadas do MicroSIP (call_log.db): só leitura ──

  const lerHistorico = () => lerDe(CHAVE_HISTORICO);

  async function temPermissaoLeitura(handle) {
    return (await handle.queryPermission({ mode: 'read' })) === 'granted';
  }

  async function pedirPermissaoLeitura(handle) {
    return (await handle.requestPermission({ mode: 'read' })) === 'granted';
  }

  /** Abre o seletor de arquivo (não guarda ainda: quem chama confere o arquivo e depois chama guardarHistorico). */
  async function escolherHistorico() {
    const [handle] = await root.showOpenFilePicker({
      id: 'chatsum-microsip',
      multiple: false,
      types: [{ description: 'Histórico do MicroSIP (call_log.db)', accept: { 'application/octet-stream': ['.db'] } }],
    });
    return handle;
  }

  const guardarHistorico = (handle) => guardarComo(CHAVE_HISTORICO, handle);

  /** Esquece o arquivo do histórico (não apaga nada em disco). */
  async function removerHistorico() {
    const db = await abrirBanco();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(CHAVE_HISTORICO);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  root.PastaGravacoes = {
    ler,
    guardar,
    temPermissao,
    pedirPermissao,
    escolher,
    lerHistorico,
    escolherHistorico,
    guardarHistorico,
    removerHistorico,
    temPermissaoLeitura,
    pedirPermissaoLeitura,
  };
})(typeof self !== 'undefined' ? self : this);
