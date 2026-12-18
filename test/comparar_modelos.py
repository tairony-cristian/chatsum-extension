"""
Compara o resumo gerado por dois modelos Gemini sobre o mesmo chat.

Uso (na raiz do projeto):
    python test/comparar_modelos.py chat.txt
    python test/comparar_modelos.py chat.txt --modo completo --tecnico "Maria"
    python test/comparar_modelos.py chat.txt -a gemini-2.5-flash -b gemini-3.5-flash-lite

Usa o mesmo prompt (PromptManager) e a mesma generationConfig do servidor.
Salva o resultado em test/resultados/comparacao_<timestamp>.md
"""

import argparse
import re
import sys
import time
from datetime import datetime
from pathlib import Path

import httpx

RAIZ = Path(__file__).resolve().parent.parent
SERVER = RAIZ / "server"
sys.path.insert(0, str(SERVER))

from prompts.prompt_manager import PromptManager  # noqa: E402
from services.sanitizer import DataSanitizer  # noqa: E402

BASE_URL = "https://generativelanguage.googleapis.com/v1beta"


def filtrar_por_tecnico(texto, ultimo_tecnico, todos_tecnicos):
    """Cópia da função de server/main.py (importar main teria efeitos colaterais)."""
    outros = {t.strip().lower() for t in todos_tecnicos
              if t.strip().lower() != ultimo_tecnico.strip().lower()}
    if not ultimo_tecnico or not outros:
        return texto
    mantidos = []
    for b in re.split(r'(?=\[\d{1,2}:\d{2}\] )', texto):
        if not b.strip():
            continue
        try:
            autor = b.split('] ', 1)[1].split(':\n', 1)[0].strip().lower()
        except IndexError:
            mantidos.append(b)
            continue
        if autor not in outros:
            mantidos.append(b)
    return "\n\n".join(mantidos).strip()


def converter_formato_extensao(texto: str) -> str:
    """Converte o chat copiado do Movidesk ('HH:MM' / autor / texto) para '[HH:MM] Autor:\\ntexto'."""
    linhas = texto.splitlines()
    saida, i = [], 0
    while i < len(linhas):
        if re.fullmatch(r"\d{2}:\d{2}", linhas[i].strip()) and i + 1 < len(linhas):
            hora, autor = linhas[i].strip(), linhas[i + 1].strip()
            i += 2
            corpo = []
            while i < len(linhas) and not re.fullmatch(r"\d{2}:\d{2}", linhas[i].strip()):
                corpo.append(linhas[i])
                i += 1
            saida.append(f"[{hora}] {autor}:\n" + "\n".join(corpo).strip())
        else:
            saida.append(linhas[i])
            i += 1
    return "\n\n".join(saida)


def ler_chave(nome: str = "GEMINI_API_KEY") -> str:
    for linha in (SERVER / ".env").read_text(encoding="utf-8").splitlines():
        if linha.startswith(f"{nome}="):
            return linha.split("=", 1)[1].strip().strip('"').strip("'")
    sys.exit(f"{nome} não encontrada em server/.env")


def chamar_groq(modelo: str, prompt: str) -> dict:
    """Mesmo payload do servidor (temperature 0.7, max_tokens 4096)."""
    chave = ler_chave("GROQ_API_KEY")
    inicio = time.perf_counter()
    r = httpx.post(
        "https://api.groq.com/openai/v1/chat/completions",
        json={"model": modelo, "messages": [{"role": "user", "content": prompt}],
              "temperature": 0.7, "max_tokens": 4096},
        headers={"Authorization": f"Bearer {chave}"},
        timeout=120,
    )
    duracao = time.perf_counter() - inicio
    nome = f"groq:{modelo}"
    if r.status_code >= 400:
        return {"modelo": nome, "erro": f"HTTP {r.status_code}: {r.text[:400]}", "tempo": duracao}
    data = r.json()
    texto = (data["choices"][0]["message"].get("content") or "").strip()
    uso = data.get("usage", {})
    return {
        "modelo": nome, "texto": texto, "tempo": duracao,
        "tokens_entrada": uso.get("prompt_tokens"), "tokens_saida": uso.get("completion_tokens"),
        "tokens_thinking": 0, "thinking_cfg": "n/a",
    }


def chamar(modelo: str, prompt: str, chave: str, temperature: float = 0.7) -> dict:
    headers = {"Content-Type": "application/json"}
    params = {}
    if chave.startswith("AQ."):
        headers["x-goog-api-key"] = chave
    else:
        params["key"] = chave

    gen_cfg = {
        "temperature": temperature,
        "topK": 40,
        "topP": 0.95,
        "maxOutputTokens": 8192,
        "thinkingConfig": {"thinkingBudget": 0},
    }
    url = f"{BASE_URL}/models/{modelo}:generateContent"

    # Modelos 3.x rejeitam thinkingBudget (HTTP 400); usam thinkingLevel.
    variantes_thinking = [{"thinkingBudget": 0}, {"thinkingLevel": "minimal"}]
    for thinking in variantes_thinking:
        gen_cfg["thinkingConfig"] = thinking
        payload = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": gen_cfg}
        inicio = time.perf_counter()
        r = httpx.post(url, json=payload, headers=headers, params=params, timeout=120)
        duracao = time.perf_counter() - inicio
        if r.status_code != 400:
            break

    if r.status_code >= 400:
        return {"modelo": modelo, "erro": f"HTTP {r.status_code}: {r.text[:400]}", "tempo": duracao}

    data = r.json()
    partes = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
    texto = " ".join(p["text"] for p in partes if "text" in p and not p.get("thought")).strip()
    uso = data.get("usageMetadata", {})
    return {
        "modelo": modelo,
        "texto": texto,
        "tempo": duracao,
        "tokens_entrada": uso.get("promptTokenCount"),
        "tokens_saida": uso.get("candidatesTokenCount"),
        "tokens_thinking": uso.get("thoughtsTokenCount", 0),
        "thinking_cfg": gen_cfg["thinkingConfig"],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("chat", help="Arquivo .txt com o chat")
    ap.add_argument("-a", default="gemini-2.5-flash", help="Modelo A (atual)")
    ap.add_argument("-b", default="gemini-3.5-flash-lite", help="Modelo B")
    ap.add_argument("--modo", default="ultimo_tecnico", choices=["ultimo_tecnico", "completo"])
    ap.add_argument("--tecnico", default="", help="Nome do último técnico")
    ap.add_argument("--tecnicos", default="",
                    help="Todos os técnicos do chat, separados por vírgula (ativa conversão+filtro)")
    a = ap.parse_args()

    chat = Path(a.chat).read_text(encoding="utf-8")

    # Reproduz o pipeline do servidor: converte formato colado -> formato da
    # extensão, sanitiza e (modo ultimo_tecnico) filtra os outros técnicos.
    if a.tecnicos:
        chat = converter_formato_extensao(chat)
    chat = DataSanitizer.sanitize(chat)
    if a.modo == "ultimo_tecnico" and a.tecnicos:
        lista = [t.strip() for t in a.tecnicos.split(",") if t.strip()]
        chat = filtrar_por_tecnico(chat, a.tecnico, lista)
    (RAIZ / "test" / "resultados").mkdir(exist_ok=True)
    (RAIZ / "test" / "resultados" / "ultimo_texto_enviado.txt").write_text(chat, encoding="utf-8")

    template = PromptManager.get_prompt_for_mode(a.modo)
    prompt = template.replace("{ultimo_tecnico}", a.tecnico or "o último técnico")
    prompt += f"\n\n=== HISTÓRICO DO CHAT ===\n{chat}"

    chave = ler_chave()
    resultados = []
    for m in (a.a, a.b):
        print(f"Chamando {m}...")
        if m.startswith("groq:"):
            resultados.append(chamar_groq(m.split(":", 1)[1], prompt))
        else:
            resultados.append(chamar(m, prompt, chave))

    linhas = [f"# Comparação de modelos ({datetime.now():%d/%m/%Y %H:%M})",
              f"Chat: {len(chat)} caracteres | Modo: {a.modo}\n"]
    for r in resultados:
        linhas.append(f"## {r['modelo']}")
        if "erro" in r:
            linhas.append(f"**Erro:** {r['erro']}\n")
            continue
        linhas.append(
            f"Tempo: {r['tempo']:.1f}s | Tokens entrada: {r['tokens_entrada']} | "
            f"saída: {r['tokens_saida']} | thinking: {r['tokens_thinking']} {r['thinking_cfg']} | "
            f"Resumo: {len(r['texto'])} caracteres\n"
        )
        linhas.append(r["texto"] + "\n")

    saida = "\n".join(linhas)

    pasta = RAIZ / "test" / "resultados"
    pasta.mkdir(exist_ok=True)
    arq = pasta / f"comparacao_{datetime.now():%Y%m%d_%H%M%S}.md"
    arq.write_text(saida, encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    print("\n" + saida)
    print(f"Salvo em {arq}")


if __name__ == "__main__":
    main()
