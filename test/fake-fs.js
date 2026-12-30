/**
 * Pasta simulada em memória, com a mesma interface da File System Access API
 * (entries, getFileHandle, getDirectoryHandle, removeEntry, createWritable, move).
 * Usada pelos testes do núcleo e da interface da página de áudios.
 */

function naoEncontrado() {
  return Object.assign(new Error('não encontrado'), { name: 'NotFoundError' });
}

class Arquivo {
  constructor(dir, nome) {
    this.kind = 'file';
    this.dir = dir;
    this.name = nome;
  }
  async getFile() {
    const e = this.dir.files.get(this.name);
    if (!e) throw naoEncontrado();
    return new File([e.data], this.name, { lastModified: e.lm });
  }
  async createWritable() {
    const self = this;
    const partes = [];
    return {
      async write(d) {
        partes.push(d);
      },
      async close() {
        const bufs = [];
        for (const p of partes) {
          if (typeof p === 'string') bufs.push(Buffer.from(p, 'utf8'));
          else if (p instanceof Blob) bufs.push(Buffer.from(await p.arrayBuffer()));
          else bufs.push(Buffer.from(p));
        }
        self.dir.files.set(self.name, { data: Buffer.concat(bufs), lm: Date.now() });
      },
    };
  }
}

class ArquivoComMove extends Arquivo {
  async move(novo) {
    const e = this.dir.files.get(this.name);
    this.dir.files.delete(this.name);
    this.dir.files.set(novo, e);
    this.name = novo;
  }
}

class Pasta {
  constructor(comMove = false) {
    this.kind = 'directory';
    this.name = 'Recordings';
    this.files = new Map();
    this.dirs = new Map();
    this.comMove = comMove;
    this.falhaEscritaEm = null; // nome cujo tamanho gravado ficará errado
    this.permissao = 'granted';
  }
  adicionar(nome, bytes, lm = Date.now()) {
    this.files.set(nome, { data: Buffer.alloc(bytes, 7), lm });
    return this;
  }
  async queryPermission() {
    return this.permissao;
  }
  async requestPermission() {
    this.permissao = 'granted';
    return 'granted';
  }
  async *entries() {
    for (const n of this.files.keys()) yield [n, this.comMove ? new ArquivoComMove(this, n) : new Arquivo(this, n)];
    for (const [n, d] of this.dirs) yield [n, d];
  }
  async getFileHandle(nome, { create } = {}) {
    if (!this.files.has(nome)) {
      if (!create) throw naoEncontrado();
      this.files.set(nome, { data: Buffer.alloc(0), lm: Date.now() });
    }
    const h = this.comMove ? new ArquivoComMove(this, nome) : new Arquivo(this, nome);
    if (this.falhaEscritaEm === nome) {
      const orig = h.createWritable.bind(h);
      h.createWritable = async () => {
        const w = await orig();
        const close = w.close.bind(w);
        w.close = async () => {
          await close();
          this.files.get(nome).data = this.files.get(nome).data.subarray(0, 1);
        };
        return w;
      };
    }
    return h;
  }
  async getDirectoryHandle(nome, { create } = {}) {
    if (!this.dirs.has(nome)) {
      if (!create) throw naoEncontrado();
      this.dirs.set(nome, new Pasta(this.comMove));
    }
    return this.dirs.get(nome);
  }
  async removeEntry(nome) {
    if (!this.files.delete(nome) && !this.dirs.delete(nome)) throw naoEncontrado();
  }
  nomes() {
    return [...this.files.keys()].sort();
  }
}

// IndexedDB simulado (só o que pasta.js usa). `inicial` = pasta já guardada;
// `historico` = arquivo call_log.db já guardado (histórico do MicroSIP).
function bancoFalso(inicial, historico) {
  const store = new Map();
  if (inicial) store.set('gravacoes', inicial);
  if (historico) store.set('historico-microsip', historico);
  const db = {
    createObjectStore() {},
    transaction() {
      const tx = {};
      tx.objectStore = () => ({
        put(v, k) {
          store.set(k, v);
          setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
        },
        delete(k) {
          store.delete(k);
          setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
        },
        get(k) {
          const req = {};
          setTimeout(() => {
            req.result = store.get(k);
            req.onsuccess && req.onsuccess();
          }, 0);
          return req;
        },
      });
      return tx;
    },
  };
  return {
    store,
    open() {
      const req = { result: db };
      setTimeout(() => {
        req.onupgradeneeded && req.onupgradeneeded();
        req.onsuccess && req.onsuccess();
      }, 0);
      return req;
    },
  };
}

/** Arquivo único simulado (como o FileSystemFileHandle que o seletor de arquivo devolve). */
class ArquivoSolto {
  constructor(nome, bytes) {
    this.kind = 'file';
    this.name = nome;
    this.bytes = bytes;
    this.permissao = 'granted';
    this.leituras = 0;
  }
  async getFile() {
    this.leituras++;
    return new File([this.bytes], this.name, { lastModified: Date.now() });
  }
  async queryPermission() {
    return this.permissao;
  }
  async requestPermission() {
    this.permissao = 'granted';
    return 'granted';
  }
}

module.exports = { Pasta, Arquivo, ArquivoComMove, ArquivoSolto, naoEncontrado, bancoFalso };
