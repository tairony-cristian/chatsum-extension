"""
Regressão do RESUMO DE CHAT no servidor: compara o que o ai_service.py da versão de referência
(origin/main, por padrão a que está em produção; sem remoto, HEAD) e o atual enviam às APIs de IA para um chat.
O recurso de áudio reaproveita _chamar_gemini; este teste garante que o caminho do chat não mudou.

CHAT_BASE_REF=<ref> troca a referência (padrão: origin/main). Sem git disponível, o teste é ignorado.
"""

import os
import re
import subprocess
import types
from pathlib import Path

import httpx
import pytest

from config.settings import settings
from prompts.prompt_manager import PromptManager
from services import ai_service as atual

REPO = Path(__file__).resolve().parents[2]
def _ref_padrao() -> str:
    try:
        subprocess.check_output(
            ["git", "rev-parse", "--verify", "--quiet", "origin/main"], cwd=REPO, stderr=subprocess.DEVNULL
        )
        return "origin/main"
    except Exception:
        return "HEAD"


REF = os.environ.get("CHAT_BASE_REF") or _ref_padrao()


def _git_show(arquivo: str) -> str:
    return subprocess.check_output(
        ["git", "show", f"{REF}:{arquivo}"], cwd=REPO, text=True, encoding="utf-8", stderr=subprocess.DEVNULL
    )


try:
    _SRC_BASE = _git_show("server/services/ai_service.py")
except Exception:  # sem git ou referência inexistente
    _SRC_BASE = None

pytestmark = pytest.mark.skipif(_SRC_BASE is None, reason="git indisponível: sem versão de referência")

CHAT = "[10:00] Cliente:\nO PDV da loja 2 está dando rejeição ao emitir NFC-e.\n\n[10:02] Tecnico Teste:\nAjustei a numeração.\n\n[10:10] Cliente:\nFuncionou!"


def _carregar_base():
    modulo = types.ModuleType("ai_service_base")
    modulo.__file__ = "<ai_service_base>"
    exec(compile(_SRC_BASE, "<ai_service_base>", "exec"), modulo.__dict__)
    return modulo


class _ClienteFalso:
    """Registra toda chamada HTTP e responde como o Gemini / Groq / OpenAI."""

    chamadas: list = []

    def __init__(self, **kw):
        self.timeout = kw.get("timeout")

    def __enter__(self):
        return self

    def __exit__(self, *a):
        pass

    def post(self, url, json=None, headers=None, params=None):
        _ClienteFalso.chamadas.append({"url": url, "json": json, "headers": headers, "params": params, "timeout": self.timeout})
        req = httpx.Request("POST", url)
        if "generativelanguage" in url:
            return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "RESUMO"}]}}]}, request=req)
        return httpx.Response(200, json={"choices": [{"message": {"content": "RESUMO"}}]}, request=req)


@pytest.fixture
def cliente_falso(monkeypatch):
    _ClienteFalso.chamadas = []
    monkeypatch.setattr(httpx, "Client", _ClienteFalso)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "AIzaSyChaveDeTeste")
    monkeypatch.setattr(settings, "GROQ_API_KEY", "gsk_teste")
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "sk-teste")
    monkeypatch.setattr(settings, "GROQ_MIN_INTERVAL_SECONDS", 0)
    return _ClienteFalso


def _gerar(modulo, **kw):
    servico = modulo.AIService()
    template = PromptManager.get_prompt_for_mode(kw.pop("modo", "ultimo_tecnico"))
    _ClienteFalso.chamadas = []
    resultado = servico.generate_summary(texto=CHAT, prompt_template=template, ultimo_tecnico="Tecnico Teste", **kw)
    return resultado, [dict(c) for c in _ClienteFalso.chamadas]


@pytest.mark.parametrize("modo", ["ultimo_tecnico", "completo"])
@pytest.mark.parametrize("modelo", [None, "gemini-2.5-flash", "gemini-3.5-flash-lite"])
def test_gemini_chat_envia_o_mesmo_pedido(cliente_falso, modo, modelo):
    base = _carregar_base()
    kw = {"ia_provider": "gemini", "modo": modo}
    if modelo:
        kw["gemini_model"] = modelo
    r_base, c_base = _gerar(base, **kw)
    r_atual, c_atual = _gerar(atual, **kw)
    assert len(c_base) == 1 and len(c_atual) == 1
    assert c_atual == c_base
    assert r_atual == r_base == "RESUMO"
    # sanidade: é mesmo o prompt do chat, sem nada do áudio
    texto = c_atual[0]["json"]["contents"][0]["parts"]
    assert len(texto) == 1 and "text" in texto[0]
    assert "LIGAÇÕES ANEXADAS" not in texto[0]["text"]


@pytest.mark.parametrize("provedor", ["groq", "openai"])
def test_groq_e_openai_chat_enviam_o_mesmo_pedido(cliente_falso, provedor):
    base = _carregar_base()
    r_base, c_base = _gerar(base, ia_provider=provedor)
    r_atual, c_atual = _gerar(atual, ia_provider=provedor)
    assert c_atual == c_base
    assert r_atual == r_base == "RESUMO"


def _sem_secao_de_links(texto: str) -> str:
    """Tira a seção 'LINKS DE ARTIGOS' (a única que pode mudar de propósito) para comparar o resto."""
    return re.sub(r"\*\*LINKS DE ARTIGOS.*?(?=\n\*\*[A-ZÀ-Ú])", "", texto, flags=re.DOTALL)


def test_prompts_do_chat_nao_mudaram():
    """default.txt e completo.txt são a única fonte dos prompts de chat: fora da seção de links, não mudam."""
    for arquivo in ("server/prompts/default.txt", "server/prompts/templates/completo.txt"):
        base = _git_show(arquivo).replace("\r\n", "\n")
        atual_txt = (REPO / arquivo).read_text(encoding="utf-8").replace("\r\n", "\n")
        assert "LINKS DE ARTIGOS" in atual_txt, f"{arquivo} perdeu a seção de links"
        assert _sem_secao_de_links(atual_txt) == _sem_secao_de_links(base), f"{arquivo} mudou em relação a {REF}"


def test_sanitizador_do_chat_nao_foi_enfraquecido():
    """O texto de um chat sanitizado hoje deve conter tudo que a versão de referência já ocultava."""
    base_src = _git_show("server/services/sanitizer.py")
    modulo = types.ModuleType("sanitizer_base")
    exec(compile(base_src, "<sanitizer_base>", "exec"), modulo.__dict__)
    from services.sanitizer import DataSanitizer

    amostra = (
        "Meu e-mail é fulano@exemplo.com e o telefone (31) 99999-0000. CPF 529.982.247-25. "
        "Acesso por https://desk.linearsistemas.com/Viewer?sessionId=482915376 e senha: abc123"
    )
    saida_base = modulo.DataSanitizer.sanitize(amostra)
    saida_atual = DataSanitizer.sanitize(amostra)
    for token in ("fulano@exemplo.com", "99999-0000", "529.982.247-25", "abc123"):
        assert token not in saida_base and token not in saida_atual
    assert "482915376" not in saida_atual
