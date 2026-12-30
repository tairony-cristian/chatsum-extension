/**
 * Testes do leitor do histórico do MicroSIP e do cruzamento com as gravações
 * (extension/audio/call-log.js). Usa um banco FICTÍCIO (test/fixtures/call_log_exemplo.db,
 * gerado por test/gerar_call_log_fixture.py). Não precisa de jsdom.
 *
 * Uso: node test/call-log.test.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CL = require('../extension/audio/call-log.js');
const AC = require('../extension/audio/audio-core.js');

const BASE = 1_800_000_000;
const FIXTURE = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'call_log_exemplo.db')));

let aprovados = 0;
const falhas = [];
function teste(nome, fn) {
  try {
    fn();
    aprovados++;
  } catch (e) {
    falhas.push(`${nome}\n    ${e.stack.split('\n').slice(0, 4).join('\n    ')}`);
  }
}

const dois = (n) => String(n).padStart(2, '0');
/** Nome de gravação do MicroSIP para um instante (hora local, como o MicroSIP grava). */
function nomeGravacao(epoch, tel, dir = 'incoming') {
  const d = new Date(epoch * 1000);
  return (
    `${d.getFullYear()}${dois(d.getMonth() + 1)}${dois(d.getDate())}-${dois(d.getHours())}${dois(d.getMinutes())}${dois(d.getSeconds())}` +
    `-${tel}-${dir}-Tecnico_Teste.mp3`
  );
}
const item = (epoch, tel, dir) => AC.parseNomeAudio(nomeGravacao(epoch, tel, dir), 0);

const entradas = CL.lerCallLog(FIXTURE);

// ── leitor ──
teste('lê todas as linhas do banco (várias páginas)', () => {
  assert.equal(entradas.length, 404);
});

teste('campos de uma linha: número, nome, tipo, hora e duração', () => {
  const e = entradas[10];
  assert.equal(e.number, '31900000010');
  assert.equal(e.name, 'Empresa Ficticia 10');
  assert.equal(e.type, 2);
  assert.equal(e.time, BASE + 10 * 1000);
  assert.equal(e.duration, 70);
});

teste('linhas depois da linha grande (páginas de continuação) continuam corretas', () => {
  assert.equal(entradas[123].number, '31900000123');
  assert.equal(entradas[124].name, 'Empresa Ficticia 124');
  assert.equal(entradas[125].name, '31900000125');
  assert.equal(entradas[399].number, '31900000399');
});

teste('textos com acento e caracteres especiais', () => {
  assert.equal(entradas[401].name, 'Mercearia São José & Filhos Ltda');
  assert.equal(entradas[402].name, 'Padaria: Filial 1/2 <Centro>?');
});

teste('arquivo que não é SQLite dá erro claro', () => {
  assert.throws(() => CL.lerCallLog(new Uint8Array(500)), /não é um banco SQLite/);
  assert.throws(() => CL.lerCallLog(new TextEncoder().encode('texto qualquer '.repeat(30))), /não é um banco SQLite/);
});

teste('arquivo cortado dá erro e não trava', () => {
  assert.throws(() => CL.lerCallLog(FIXTURE.slice(0, 8192)));
});

teste('banco sem a tabela call_log dá erro claro', () => {
  // troca "call_log" por "call_xyz" no sqlite_master (mesmo tamanho): a tabela deixa de existir
  const copia = FIXTURE.slice();
  const alvo = new TextEncoder().encode('call_log');
  const novo = new TextEncoder().encode('call_xyz');
  for (let i = 0; i < 4096; i++) {
    if (alvo.every((b, k) => copia[i + k] === b)) copia.set(novo, i);
  }
  assert.throws(() => CL.lerCallLog(copia), /tabela call_log/);
});

teste('lê o mesmo resultado a partir de um ArrayBuffer', () => {
  const ab = FIXTURE.buffer.slice(FIXTURE.byteOffset, FIXTURE.byteOffset + FIXTURE.byteLength);
  assert.equal(CL.lerCallLog(ab).length, 404);
});

// ── nome de empresa válido ──
teste('ehNomeDeEmpresa: nome real vale; vazio, Unknown e só número não valem', () => {
  assert.equal(CL.ehNomeDeEmpresa('MERCADO EXEMPLO LTDA', '3100000000'), true);
  assert.equal(CL.ehNomeDeEmpresa('', '3100000000'), false);
  assert.equal(CL.ehNomeDeEmpresa('   ', '3100000000'), false);
  assert.equal(CL.ehNomeDeEmpresa('Unknown', 'Unknown'), false);
  assert.equal(CL.ehNomeDeEmpresa('3100000000', '3100000000'), false);
  assert.equal(CL.ehNomeDeEmpresa('(31) 0000-0000', '3100000000'), false);
  assert.equal(CL.ehNomeDeEmpresa('+55 31 3832-4747', 'x'), false);
});

// ── cruzamento ──
teste('recebida: acha a empresa pelo telefone e pelo horário (a gravação começa depois do registro)', () => {
  const e = entradas[10]; // Empresa Ficticia 10
  assert.equal(CL.acharEmpresa(item(e.time + 40, '31900000010'), entradas), 'Empresa Ficticia 10');
});

teste('o telefone do nome do arquivo pode ter mais dígitos que o do histórico (compara os 8 finais)', () => {
  const e = entradas[20];
  assert.equal(CL.acharEmpresa(item(e.time + 5, '5531900000020'), entradas), 'Empresa Ficticia 20');
});

teste('feita: o histórico só tem o número, então não há empresa', () => {
  const e = entradas[11];
  assert.equal(CL.acharEmpresa(item(e.time + 5, '31900000011', 'outgoing'), entradas), '');
});

teste('fora da janela de tempo não casa', () => {
  const e = entradas[10];
  assert.equal(CL.acharEmpresa(item(e.time + CL.JANELA_SEGUNDOS + 60, '31900000010'), entradas), '');
  assert.equal(CL.acharEmpresa(item(e.time - CL.JANELA_SEGUNDOS - 60, '31900000010'), entradas), '');
});

teste('telefone diferente não casa, mesmo no mesmo horário', () => {
  const e = entradas[10];
  assert.equal(CL.acharEmpresa(item(e.time, '31900000012'), entradas), '');
});

teste('sem telefone no nome do arquivo não há empresa', () => {
  const sem = AC.parseNomeAudio('gravacao-qualquer.mp3', Date.UTC(2027, 0, 15, 12, 0, 0));
  assert.equal(CL.acharEmpresa(sem, entradas), '');
});

teste('o nome vindo do histórico é limpo (espaços e tamanho)', () => {
  const longo = 'A'.repeat(200);
  const lista = [{ number: '31911112222', name: `  Loja   Teste\t${longo}  `, type: 2, time: BASE, duration: 1 }];
  const r = CL.acharEmpresa(item(BASE + 3, '31911112222'), lista);
  assert.ok(r.startsWith('Loja Teste AAAA'));
  assert.ok(r.length <= 80);
});

// ── guarda de nomes (90 dias) ──
teste('podarGuarda remove o que passou de 90 dias e mantém o resto', () => {
  const hoje = new Date(2027, 0, 20, 12, 0, 0);
  const guarda = {
    '20260101100000|31900000001': 'Muito Antiga',
    '20261019100000|31900000002': 'Quase No Limite', // 93 dias antes de 20/01/2027: fora
    '20261022100000|31900000003': 'Dentro', // 90 dias: dentro
    '20270119100000|31900000004': 'Recente',
    '20270119100001|31900000005': '',
    '20270119100002|31900000006': 123,
  };
  const r = CL.podarGuarda(guarda, hoje);
  assert.deepEqual(Object.keys(r).sort(), ['20261022100000|31900000003', '20270119100000|31900000004']);
});

teste('aplicarEmpresas: usa o histórico, grava na guarda e marca como alterada', () => {
  const e = entradas[30];
  const it = item(e.time + 20, '31900000030');
  const r = CL.aplicarEmpresas([it], { entradas, guarda: {}, hoje: new Date(BASE * 1000) });
  assert.equal(it.empresa, 'Empresa Ficticia 30');
  assert.equal(r.alterada, true);
  assert.equal(r.achadas, 1);
  assert.equal(r.guarda[CL.chaveGuarda(it)], 'Empresa Ficticia 30');
});

teste('aplicarEmpresas: sem histórico, usa o nome guardado (o MicroSIP já apagou a linha)', () => {
  const e = entradas[30];
  const it = item(e.time + 20, '31900000030');
  const guarda = { [CL.chaveGuarda(it)]: 'Empresa Ficticia 30' };
  const r = CL.aplicarEmpresas([it], { entradas: [], guarda, hoje: new Date(BASE * 1000) });
  assert.equal(it.empresa, 'Empresa Ficticia 30');
  assert.equal(r.alterada, false);
});

teste('aplicarEmpresas: não sobrescreve a empresa que o item já tem', () => {
  const e = entradas[30];
  const it = item(e.time + 20, '31900000030');
  it.empresa = 'Já Estava';
  CL.aplicarEmpresas([it], { entradas, guarda: {}, hoje: new Date(BASE * 1000) });
  assert.equal(it.empresa, 'Já Estava');
});

teste('aplicarEmpresas: ligação sem correspondência fica sem empresa e não suja a guarda', () => {
  const it = item(BASE + 40, '31900000011', 'outgoing');
  const r = CL.aplicarEmpresas([it], { entradas, guarda: {}, hoje: new Date(BASE * 1000) });
  assert.equal(it.empresa, undefined);
  assert.deepEqual(r.guarda, {});
  assert.equal(r.alterada, false);
});

teste('aplicarEmpresas: entradas antigas da guarda são podadas e a mudança é sinalizada', () => {
  const r = CL.aplicarEmpresas([], { entradas: [], guarda: { '20200101100000|31900000001': 'Velha' }, hoje: new Date(2027, 0, 20) });
  assert.deepEqual(r.guarda, {});
  assert.equal(r.alterada, true);
});

console.log(`${aprovados} testes aprovados, ${falhas.length} com falha`);
if (falhas.length) {
  console.log('\n' + falhas.map((f) => 'FALHOU: ' + f).join('\n'));
  process.exit(1);
}
