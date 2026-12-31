/**
 * Testes do núcleo da página de áudios, com uma pasta simulada em memória.
 * Uso: node test/audio-core.test.js
 */
const assert = require('node:assert/strict');
const AC = require('../extension/audio/audio-core.js');

let aprovados = 0;
const falhas = [];
async function teste(nome, fn) {
  try {
    await fn();
    aprovados++;
  } catch (e) {
    falhas.push(`${nome}\n    ${e.stack.split('\n').slice(0, 3).join('\n    ')}`);
  }
}

const { Pasta } = require('./fake-fs.js');

const A1 = '20261220-081322-31900000001-incoming-Tairony_Cristian.mp3';
const A2 = '20261220-104000-31900000001-outgoing-Tairony_Cristian.mp3';
const A3 = '20261220-150500-31900000001-incoming-Tairony_Cristian.mp3';
const OUTRO_TEL = '20261220-091000-31900000002-incoming-Tairony_Cristian.mp3';
const OUTRO_DIA = '20261219-081322-31900000001-incoming-Tairony_Cristian.mp3';

async function raizCom(nomes, comMove = false) {
  const raiz = new Pasta(comMove);
  nomes.forEach((n, i) => raiz.adicionar(n, 1000 + i));
  return raiz;
}
const OPC = { copiar: true, apagarOriginal: false, confirmouApagarSemCopia: false };

(async () => {
  // ── nomes ──
  await teste('interpreta o nome do arquivo', () => {
    const p = AC.parseNomeAudio(A1, 0);
    assert.equal(p.data, '2026-12-20');
    assert.equal(p.hora, '08:13');
    assert.equal(p.horaCompleta, '08:13:22');
    assert.equal(p.telefone, '31900000001');
    assert.equal(p.direcao, 'incoming');
    assert.equal(p.tecnico, 'Tairony Cristian');
    assert.equal(p.marcado, false);
    assert.equal(p.base, A1);
  });
  await teste('reconhece o prefixo [RESUMIDO]', () => {
    const p = AC.parseNomeAudio(AC.PREFIXO_RESUMIDO + A2, 0);
    assert.equal(p.marcado, true);
    assert.equal(p.base, A2);
    assert.equal(p.telefone, '31900000001');
    assert.equal(p.direcao, 'outgoing');
  });
  await teste('nome fora do padrão usa a data de modificação', () => {
    const lm = new Date(2026, 11, 5, 14, 30, 9).getTime();
    const p = AC.parseNomeAudio('gravacao qualquer.mp3', lm);
    assert.equal(p.data, '2026-12-05');
    assert.equal(p.hora, '14:30');
    assert.equal(p.telefone, '');
    assert.equal(p.direcao, '');
  });
  await teste('só extensões de áudio suportadas', () => {
    for (const n of ['a.mp3', 'a.WAV', 'a.ogg', 'a.flac', 'a.aac', 'a.aiff']) assert.ok(AC.ehAudio(n), n);
    for (const n of ['a.txt', 'a.m4a', 'a.exe', 'a']) assert.ok(!AC.ehAudio(n), n);
  });
  await teste('formata telefone', () => {
    assert.equal(AC.formatarTelefone('31900000001'), '(31) 90000-0001');
    assert.equal(AC.formatarTelefone('3134025280'), '(31) 3402-5280');
    assert.equal(AC.formatarTelefone('123'), '123');
    assert.equal(AC.formatarTelefone(''), '');
  });

  // ── agrupamento ──
  const pend = (nomes) => nomes.map((n, i) => ({ ...AC.parseNomeAudio(n, 0), tamanho: 100 + i }));
  await teste('agrupa mesmo telefone no mesmo dia', () => {
    const g = AC.agruparItens(pend([A1, A2, A3, OUTRO_TEL, OUTRO_DIA]), true);
    assert.equal(g.length, 3);
    const grupo = g.find((x) => x.itens.length === 3);
    assert.deepEqual(grupo.itens.map((i) => i.nome), [A1, A2, A3]); // ordem cronológica
    assert.equal(grupo.telefone, '31900000001');
  });
  await teste('telefone diferente ou dia diferente não agrupa', () => {
    const g = AC.agruparItens(pend([A1, OUTRO_TEL, OUTRO_DIA]), true);
    assert.equal(g.length, 3);
    assert.ok(g.every((x) => x.itens.length === 1));
  });
  await teste('com unificar desligado cada áudio é um resumo', () => {
    assert.equal(AC.agruparItens(pend([A1, A2, A3]), false).length, 3);
  });
  await teste('áudio sem telefone nunca é unificado', () => {
    const itens = pend(['a.mp3', 'b.mp3']).map((i) => ({ ...i, data: '2026-12-20', ordem: i.ordem }));
    assert.equal(AC.agruparItens(itens, true).length, 2);
  });
  await teste('grupos ordenados do mais recente para o mais antigo', () => {
    const g = AC.agruparItens(pend([OUTRO_DIA, A1, OUTRO_TEL]), true);
    assert.deepEqual(g.map((x) => x.itens[0].data), ['2026-12-20', '2026-12-20', '2026-12-19']);
  });
  await teste('filtra por período', () => {
    const itens = pend([A1, OUTRO_DIA, '20261001-081322-31900000001-incoming-T.mp3']);
    const agora = new Date(2026, 11, 20, 12);
    assert.equal(AC.filtrarPorPeriodo(itens, 1, agora).length, 1);
    assert.equal(AC.filtrarPorPeriodo(itens, 7, agora).length, 2);
    assert.equal(AC.filtrarPorPeriodo(itens, 0, agora).length, 3);
  });

  // ── texto ──
  await teste('nome do txt: igual ao áudio; unificado usa o 1º + _unificado', () => {
    const g1 = AC.agruparItens(pend([A1]), true)[0];
    assert.equal(AC.nomeTxt(g1), A1.replace('.mp3', '.txt'));
    const g3 = AC.agruparItens(pend([A1, A2, A3]), true)[0];
    assert.equal(AC.nomeTxt(g3), A1.replace('.mp3', '_unificado.txt'));
  });
  await teste('txt traz cabeçalho e resumo', () => {
    const g = AC.agruparItens(pend([A1, A2]), true)[0];
    const t = AC.montarTxt(g, '**Resumo** aqui', 'gemini-2.5-flash');
    assert.match(t, /Ligação recebida em 20\/12\/2026 às 08:13 \| Telefone: \(31\) 90000-0001/);
    assert.match(t, /Ligação feita em 20\/12\/2026 às 10:40/);
    assert.match(t, /Modelo: gemini-2\.5-flash/);
    assert.match(t, /\*\*Resumo\*\* aqui\n$/);
  });
  await teste('markdown vira HTML com negrito e escapa tags', () => {
    assert.equal(AC.markdownParaHtml('🔴 **PDV** com <erro>\n* item'), '🔴 <b>PDV</b> com &lt;erro&gt;<br>* item');
    assert.equal(AC.markdownParaTexto('**PDV** ok'), 'PDV ok');
  });

  // ── pasta ──
  await teste('lista pendentes e marcados da raiz, ignora o que não é áudio', async () => {
    const raiz = await raizCom([A1, AC.PREFIXO_RESUMIDO + A2, 'notas.txt']);
    raiz.dirs.set('2026-12-20', new Pasta());
    const { pendentes, marcados } = await AC.listarRaiz(raiz);
    assert.deepEqual(pendentes.map((i) => i.nome), [A1]);
    assert.deepEqual(marcados.map((i) => i.nome), [AC.PREFIXO_RESUMIDO + A2]);
  });

  await teste('salvar: txt + cópia na pasta do dia, original marcado (sem move)', async () => {
    const raiz = await raizCom([A1]);
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    const rel = await AC.salvarResultado(raiz, g, 'RESUMO', 'gemini-2.5-flash', OPC);
    const dia = raiz.dirs.get('2026-12-20');
    assert.deepEqual(dia.nomes(), [A1, A1.replace('.mp3', '.txt')].sort());
    assert.equal(dia.files.get(A1).data.length, raiz.files.get(AC.PREFIXO_RESUMIDO + A1).data.length);
    assert.deepEqual(raiz.nomes(), [AC.PREFIXO_RESUMIDO + A1]);
    assert.equal(rel.avisos.length, 0);
    assert.deepEqual(rel.marcados, [A1]);
  });
  await teste('salvar: usa move() quando o navegador suporta', async () => {
    const raiz = await raizCom([A1], true);
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    await AC.salvarResultado(raiz, g, 'RESUMO', null, OPC);
    assert.deepEqual(raiz.nomes(), [AC.PREFIXO_RESUMIDO + A1]);
  });
  await teste('salvar sem copiar: só o txt e a marcação', async () => {
    const raiz = await raizCom([A1]);
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    await AC.salvarResultado(raiz, g, 'RESUMO', null, { ...OPC, copiar: false });
    assert.deepEqual(raiz.dirs.get('2026-12-20').nomes(), [A1.replace('.mp3', '.txt')]);
    assert.deepEqual(raiz.nomes(), [AC.PREFIXO_RESUMIDO + A1]);
  });
  await teste('apagar original: só depois da cópia conferida', async () => {
    const raiz = await raizCom([A1]);
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    const rel = await AC.salvarResultado(raiz, g, 'RESUMO', null, { ...OPC, apagarOriginal: true });
    assert.deepEqual(raiz.nomes(), []);
    assert.ok(raiz.dirs.get('2026-12-20').files.has(A1));
    assert.deepEqual(rel.apagados, [A1]);
  });
  await teste('apagar original com cópia desligada exige confirmação', async () => {
    const raiz = await raizCom([A1]);
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    const opc = { copiar: false, apagarOriginal: true, confirmouApagarSemCopia: false };
    const rel = await AC.salvarResultado(raiz, g, 'RESUMO', null, opc);
    assert.deepEqual(raiz.nomes(), [A1]); // mantido
    assert.match(rel.avisos.join(' '), /mantido/);
    const g2 = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true)[0];
    await AC.salvarResultado(raiz, g2, 'RESUMO', null, { ...opc, confirmouApagarSemCopia: true });
    assert.deepEqual(raiz.nomes(), []);
  });
  await teste('cópia com tamanho errado: não apaga o original e avisa', async () => {
    const raiz = await raizCom([A1]);
    const dia = await raiz.getDirectoryHandle('2026-12-20', { create: true });
    dia.falhaEscritaEm = A1;
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    const rel = await AC.salvarResultado(raiz, g, 'RESUMO', null, { ...OPC, apagarOriginal: true });
    assert.ok(raiz.files.has(A1), 'original deve continuar');
    assert.ok(!dia.files.has(A1), 'cópia ruim deve ser removida');
    assert.match(rel.avisos.join(' '), /tamanho diferente/);
  });
  await teste('unificado: um txt, todas as cópias e todos os originais marcados', async () => {
    const raiz = await raizCom([A1, A2, A3, OUTRO_TEL]);
    const grupos = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    const g = grupos.find((x) => x.itens.length === 3);
    await AC.salvarResultado(raiz, g, 'RESUMO UNIFICADO', null, OPC);
    const dia = raiz.dirs.get('2026-12-20');
    assert.deepEqual(dia.nomes(), [A1, A2, A3, A1.replace('.mp3', '_unificado.txt')].sort());
    assert.deepEqual(raiz.nomes(), [OUTRO_TEL, ...[A1, A2, A3].map((n) => AC.PREFIXO_RESUMIDO + n)].sort());
  });
  await teste('arrastado de fora da pasta: grava cópia e txt, não mexe em original', async () => {
    const raiz = new Pasta();
    const file = new File([Buffer.alloc(500, 1)], A1);
    const item = { ...AC.parseNomeAudio(A1, 0), handle: null, file, tamanho: 500, externo: true };
    const g = AC.agruparItens([item], true)[0];
    const rel = await AC.salvarResultado(raiz, g, 'RESUMO', null, { ...OPC, apagarOriginal: true });
    assert.deepEqual(raiz.dirs.get('2026-12-20').nomes(), [A1, A1.replace('.mp3', '.txt')].sort());
    assert.deepEqual(rel.apagados, []);
  });
  await teste('cópia com nome já existente e tamanho diferente não sobrescreve', async () => {
    const raiz = await raizCom([A1]);
    const dia = await raiz.getDirectoryHandle('2026-12-20', { create: true });
    dia.adicionar(A1, 5); // outro conteúdo com o mesmo nome
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    await AC.salvarResultado(raiz, g, 'RESUMO', null, OPC);
    assert.equal(dia.files.get(A1).data.length, 5, 'o arquivo existente não pode ser alterado');
    assert.ok(dia.files.has(A1.replace('.mp3', ' (2).mp3')));
  });
  await teste('cópia já existente com mesmo tamanho é reaproveitada', async () => {
    const raiz = await raizCom([A1]);
    const dia = await raiz.getDirectoryHandle('2026-12-20', { create: true });
    dia.adicionar(A1, 1000);
    const [g] = AC.agruparItens((await AC.listarRaiz(raiz)).pendentes, true);
    await AC.salvarResultado(raiz, g, 'RESUMO', null, OPC);
    assert.ok(!dia.files.has(A1.replace('.mp3', ' (2).mp3')));
  });
  await teste('sem pasta conectada: avisa e não falha', async () => {
    const g = AC.agruparItens([{ ...AC.parseNomeAudio(A1, 0), tamanho: 1 }], true)[0];
    const rel = await AC.salvarResultado(null, g, 'RESUMO', null, OPC);
    assert.match(rel.avisos[0], /não foi salvo/);
  });

  // ── apagar resumidos ──
  await teste('apagar resumidos: indica quais têm cópia conferida', async () => {
    const raiz = await raizCom([AC.PREFIXO_RESUMIDO + A1, AC.PREFIXO_RESUMIDO + A2, AC.PREFIXO_RESUMIDO + A3]);
    raiz.files.set(AC.PREFIXO_RESUMIDO + A1, { data: Buffer.alloc(300, 1), lm: 0 });
    raiz.files.set(AC.PREFIXO_RESUMIDO + A2, { data: Buffer.alloc(400, 1), lm: 0 });
    const dia = await raiz.getDirectoryHandle('2026-12-20', { create: true });
    dia.adicionar(A1, 300); // cópia igual
    dia.adicionar(A2, 10); // cópia de tamanho diferente
    const { marcados } = await AC.listarRaiz(raiz);
    const lista = await AC.listarResumidosApagaveis(raiz, marcados);
    const por = Object.fromEntries(lista.map((l) => [l.item.base, l.temCopia]));
    assert.deepEqual(por, { [A1]: true, [A2]: false, [A3]: false });
    const r = await AC.apagarResumidos(raiz, lista);
    assert.equal(r.apagados.length, 3);
    assert.deepEqual(raiz.nomes(), []);
    assert.ok(dia.files.has(A1), 'as cópias na pasta do dia não podem ser apagadas');
  });

  // ── empresa do cliente (histórico do MicroSIP) ──
  const comEmpresa = (nomes, empresa) => pend(nomes).map((i) => ({ ...i, empresa }));

  await teste('nome seguro para arquivo: tira caracteres proibidos, espaços e limita o tamanho', () => {
    assert.equal(AC.nomeSeguroArquivo('Padaria: Filial 1/2 <Centro>?'), 'Padaria Filial 1 2 Centro');
    assert.equal(AC.nomeSeguroArquivo('  Mercearia   São José.  '), 'Mercearia São José');
    assert.equal(AC.nomeSeguroArquivo('A'.repeat(100)).length, 60);
    assert.equal(AC.nomeSeguroArquivo('???'), '');
    assert.equal(AC.nomeSeguroArquivo(undefined), '');
  });

  await teste('cópia do áudio leva a empresa no nome; sem empresa, o nome é o de sempre', () => {
    const [com] = comEmpresa([A1], 'MERCADO EXEMPLO LTDA');
    assert.equal(AC.nomeCopia(com), A1.replace('.mp3', ' - MERCADO EXEMPLO LTDA.mp3'));
    const [sem] = pend([A1]);
    assert.equal(AC.nomeCopia(sem), A1);
    assert.equal(AC.nomeCopia({ ...sem, empresa: '' }), A1);
  });

  await teste('agrupamento propaga a empresa para o grupo', () => {
    const g = AC.agruparItens([...comEmpresa([A1, A3], 'LOJA X'), ...pend([OUTRO_TEL])], true);
    const doCliente = g.find((x) => x.telefone === '31900000001');
    assert.equal(doCliente.empresa, 'LOJA X');
    assert.equal(g.find((x) => x.telefone === '31900000002').empresa, '');
  });

  await teste('nome do txt e cabeçalho com empresa; sem empresa nada muda', () => {
    const g1 = AC.agruparItens(comEmpresa([A1], 'LOJA X'), true)[0];
    assert.equal(AC.nomeTxt(g1), A1.replace('.mp3', ' - LOJA X.txt'));
    const g3 = AC.agruparItens(comEmpresa([A1, A2, A3], 'LOJA X'), true)[0];
    assert.equal(AC.nomeTxt(g3), A1.replace('.mp3', '_unificado - LOJA X.txt'));
    assert.match(AC.montarTxt(g1, 'R', null), /\| Empresa: LOJA X \| Telefone: \(31\) 90000-0001/);
    const sem = AC.agruparItens(pend([A1]), true)[0];
    assert.equal(AC.nomeTxt(sem), A1.replace('.mp3', '.txt'));
    assert.doesNotMatch(AC.montarTxt(sem, 'R', null), /Empresa:/);
  });

  await teste('salvar com empresa: cópia e txt levam a empresa; o original só ganha [RESUMIDO]', async () => {
    const raiz = await raizCom([A1]);
    const { pendentes } = await AC.listarRaiz(raiz);
    pendentes.forEach((i) => (i.empresa = 'Padaria: Filial 1/2'));
    const [g] = AC.agruparItens(pendentes, true);
    const rel = await AC.salvarResultado(raiz, g, 'RESUMO', 'gemini-2.5-flash', OPC);
    const dia = raiz.dirs.get('2026-12-20');
    assert.deepEqual(dia.nomes(), [A1.replace('.mp3', ' - Padaria Filial 1 2.mp3'), A1.replace('.mp3', ' - Padaria Filial 1 2.txt')].sort());
    assert.deepEqual(raiz.nomes(), [AC.PREFIXO_RESUMIDO + A1]);
    assert.deepEqual(rel.avisos, []);
  });

  await teste('apagar resumidos reconhece a cópia que tem a empresa no nome', async () => {
    const raiz = await raizCom([AC.PREFIXO_RESUMIDO + A1, AC.PREFIXO_RESUMIDO + A2]);
    raiz.files.set(AC.PREFIXO_RESUMIDO + A1, { data: Buffer.alloc(300, 1), lm: 0 });
    raiz.files.set(AC.PREFIXO_RESUMIDO + A2, { data: Buffer.alloc(300, 1), lm: 0 });
    const dia = await raiz.getDirectoryHandle('2026-12-20', { create: true });
    dia.files.set(A1.replace('.mp3', ' - LOJA X.mp3'), { data: Buffer.alloc(300, 1), lm: 0 }); // mesma cópia, com empresa
    dia.files.set(A2.replace('.mp3', ' - LOJA X.mp3'), { data: Buffer.alloc(10, 1), lm: 0 }); // tamanho diferente
    const { marcados } = await AC.listarRaiz(raiz);
    const lista = await AC.listarResumidosApagaveis(raiz, marcados);
    const por = Object.fromEntries(lista.map((l) => [l.item.base, l.temCopia]));
    assert.deepEqual(por, { [A1]: true, [A2]: false });
  });

  await teste('inserirEmpresaNoResumo: põe a empresa logo abaixo do título do problema', () => {
    const r = '🔴 PROBLEMA RELATADO:\n* PDV com erro.\n🟡 ANÁLISE TÉCNICA:\n* ok';
    assert.equal(AC.inserirEmpresaNoResumo(r, 'MERCADO EXEMPLO LTDA'), '🔴 PROBLEMA RELATADO:\n* Empresa: **MERCADO EXEMPLO LTDA**.\n* PDV com erro.\n🟡 ANÁLISE TÉCNICA:\n* ok');
    const negrito = '🔴 **PROBLEMA RELATADO:**\n* PDV com erro.';
    assert.equal(AC.inserirEmpresaNoResumo(negrito, 'LOJA X'), '🔴 **PROBLEMA RELATADO:**\n* Empresa: **LOJA X**.\n* PDV com erro.');
  });

  await teste('inserirEmpresaNoResumo: sem empresa o resumo não muda', () => {
    const r = '🔴 PROBLEMA RELATADO:\n* PDV com erro.';
    for (const vazio of ['', '   ', null, undefined]) assert.equal(AC.inserirEmpresaNoResumo(r, vazio), r);
    assert.equal(AC.inserirEmpresaNoResumo('', 'LOJA X'), '');
  });

  await teste('inserirEmpresaNoResumo: não duplica, limpa asteriscos e funciona sem o título', () => {
    const ja = '🔴 PROBLEMA RELATADO:\n* Empresa: **LOJA X**.\n* PDV com erro.';
    assert.equal(AC.inserirEmpresaNoResumo(ja, 'LOJA X'), ja);
    assert.equal(AC.inserirEmpresaNoResumo('🔴 PROBLEMA RELATADO:\n* a', '**LOJA** *Y*'), '🔴 PROBLEMA RELATADO:\n* Empresa: **LOJA Y**.\n* a');
    assert.equal(AC.inserirEmpresaNoResumo('texto sem titulo', 'LOJA X'), '* Empresa: **LOJA X**.\ntexto sem titulo');
  });

  await teste('histórico: com empresa o título é "📞 EMPRESA · (telefone)"; sem empresa, como sempre', () => {
    const g = AC.agruparItens(comEmpresa([A1], 'MERCADO EXEMPLO LTDA'), true)[0];
    assert.equal(AC.montarItemHistorico(g, 'x', null).razaoSocial, '📞 MERCADO EXEMPLO LTDA · (31) 90000-0001');
    const g3 = AC.agruparItens(comEmpresa([A1, A2, A3], 'LOJA X'), true)[0];
    assert.equal(AC.montarItemHistorico(g3, 'x', null).razaoSocial, '📞 LOJA X · (31) 90000-0001 (3 ligações)');
    const sem = AC.agruparItens(pend([A1]), true)[0];
    assert.equal(AC.montarItemHistorico(sem, 'x', null).razaoSocial, '📞 Ligação (31) 90000-0001');
  });

  // ── histórico ──
  await teste('item do histórico: ligação única e unificada', () => {
    const g1 = AC.agruparItens(pend([A1]), true)[0];
    const i1 = AC.montarItemHistorico(g1, '**PDV** ok', 'gemini-3.5-flash-lite', new Date(2026, 11, 20, 9, 0));
    assert.equal(i1.razaoSocial, '📞 Ligação (31) 90000-0001');
    assert.equal(i1.hora, '08:13');
    assert.equal(i1.data, '20/12/2026');
    assert.equal(i1.iaUsada, 'gemini-3.5-flash-lite');
    assert.equal(i1.resumoHtml, '<b>PDV</b> ok');
    assert.equal(i1.numero, '');
    const g3 = AC.agruparItens(pend([A1, A2, A3]), true)[0];
    assert.match(AC.montarItemHistorico(g3, 'x', null).razaoSocial, /\(3 ligações\)$/);
    assert.equal(AC.montarItemHistorico(g3, 'x', null).iaUsada, 'gemini');
    const semTel = AC.agruparItens([{ ...AC.parseNomeAudio('gravacao.mp3', 0), tamanho: 1 }], true)[0];
    assert.match(AC.montarItemHistorico(semTel, 'x', null).razaoSocial, /sem telefone/);
  });
  await teste('histórico: mais recente primeiro, sem duplicata, limite de 20', () => {
    assert.equal(AC.LIMITE_HISTORICO, 20);
    let hist = [];
    for (let i = 0; i < 25; i++) hist = AC.adicionarAoHistorico(hist, { resumoOriginal: `resumo ${i}` }).historico;
    assert.equal(hist.length, 20);
    assert.equal(hist[0].resumoOriginal, 'resumo 24');
    assert.equal(hist.at(-1).resumoOriginal, 'resumo 5');
    const r = AC.adicionarAoHistorico(hist, { resumoOriginal: 'resumo 24' });
    assert.equal(r.duplicado, true);
    assert.equal(r.historico.length, 20);
  });

  console.log(`${aprovados} testes aprovados, ${falhas.length} com falha`);
  falhas.forEach((f) => console.log('FALHOU: ' + f));
  process.exit(falhas.length ? 1 : 0);
})();
