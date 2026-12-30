"""
Gera test/fixtures/call_log_exemplo.db: um histórico de chamadas FICTÍCIO no mesmo formato do
call_log.db do MicroSIP, usado pelos testes do leitor (test/call-log.test.js e audio-ui.test.js).

Nenhum dado real: telefones 3190000NNNN e nomes inventados.
Cobre: várias páginas (árvore b-tree com nós internos), uma linha grande (páginas de continuação),
acentos, nome igual ao número (ligação feita) e número "Unknown".

Uso: python test/gerar_call_log_fixture.py
"""
import os
import sqlite3

DESTINO = os.path.join(os.path.dirname(__file__), "fixtures", "call_log_exemplo.db")
BASE = 1_800_000_000  # segundos (epoch)
TOTAL = 400


def main():
    os.makedirs(os.path.dirname(DESTINO), exist_ok=True)
    if os.path.exists(DESTINO):
        os.remove(DESTINO)
    c = sqlite3.connect(DESTINO)
    c.execute("PRAGMA page_size=4096")
    c.execute(
        "CREATE TABLE call_log (id INTEGER PRIMARY KEY AUTOINCREMENT,callId TEXT NOT NULL,"
        "number TEXT NOT NULL,name TEXT NOT NULL,type INTEGER,time INTEGER,duration INTEGER,info TEXT NOT NULL)"
    )
    c.execute("CREATE UNIQUE INDEX idx_call_log_callId_unique ON call_log(callId)")
    for i in range(TOTAL):
        numero = f"3190000{i:04d}"
        # pares: recebidas (nome da empresa); ímpares: feitas (o nome é só o número)
        nome = f"Empresa Ficticia {i}" if i % 2 == 0 else numero
        tipo = 2
        info = "x" * 9000 if i == 123 else ""
        c.execute(
            "INSERT INTO call_log (callId, number, name, type, time, duration, info) VALUES (?,?,?,?,?,?,?)",
            (f"call{i}", numero, nome, tipo, BASE + i * 1000, 60 + i, info),
        )
    # casos especiais (linhas 400+ => ids 401+)
    especiais = [
        ("Unknown", "Unknown", 0),
        ("3190009001", "Mercearia São José & Filhos Ltda", 2),
        ("3190009002", "Padaria: Filial 1/2 <Centro>?", 2),
        ("3190009003", "(31) 90000-9003", 2),
    ]
    for j, (num, nome, tipo) in enumerate(especiais):
        c.execute(
            "INSERT INTO call_log (callId, number, name, type, time, duration, info) VALUES (?,?,?,?,?,?,?)",
            (f"esp{j}", num, nome, tipo, BASE + (TOTAL + j) * 1000, 30, ""),
        )
    c.commit()
    c.execute("VACUUM")
    c.close()
    print("gerado:", DESTINO, os.path.getsize(DESTINO), "bytes")


if __name__ == "__main__":
    main()
