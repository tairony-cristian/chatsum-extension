/**
 * Acesso compartilhado à pasta de gravações (página de áudios e aba Áudio das configurações).
 * A pasta escolhida fica no IndexedDB da extensão; as duas páginas leem a mesma.
 */
(function (root) {
  'use strict';

  const BANCO = 'chatsum-audio';
  const STORE = 'handles';
  const CHAVE = 'gravacoes';

  function abrirBanco() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(BANCO, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function guardar(handle) {
    const db = await abrirBanco();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, CHAVE);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function ler() {
    const db = await abrirBanco();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(CHAVE);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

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

  root.PastaGravacoes = { ler, guardar, temPermissao, pedirPermissao, escolher };
})(typeof self !== 'undefined' ? self : this);
