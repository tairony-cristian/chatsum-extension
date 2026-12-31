"""
Links do resumo de chat: só entram links que foram escritos no chat.
Causa do bug: o prompt trazia uma URL de exemplo e só aceitava um domínio, então a IA copiava o exemplo
no lugar do link que o técnico enviou. Os links são fictícios.
"""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import main
from prompts.prompt_manager import PromptManager
from services.links import remover_links_que_nao_estao_no_chat as filtrar

LINK_CHAT = "https://linearsistemas.movidesk.com/kb/pt-br/article/111111/artigo-do-chat?ticketId=&q="
LINK_SEM_PARAMS = "https://linearsistemas.movidesk.com/kb/pt-br/article/111111/artigo-do-chat"
LINK_ERRADO = "https://atendimento.linearsistemas.com.br/kb/pt-br/article/222222/artigo-inventado"
CHAT = f"[11:41] Cliente:\nnao consigo\n[11:47] Tecnico:\nveja este artigo\n{LINK_CHAT}\n"


# ── remoção ──

def test_link_do_chat_sem_parametros_e_mantido():
    resumo = f"🟢 SOLUÇÃO APRESENTADA:\n* Orientei o cliente conforme o artigo: {LINK_SEM_PARAMS}"
    assert filtrar(resumo, CHAT) == resumo


def test_link_do_chat_com_ponto_final_e_negrito_e_mantido():
    for escrito in (f"{LINK_SEM_PARAMS}.", f"**{LINK_SEM_PARAMS}**", f"({LINK_SEM_PARAMS})", f"{LINK_SEM_PARAMS}/"):
        resumo = f"* Artigo: {escrito}"
        assert filtrar(resumo, CHAT) == resumo, escrito


def test_link_que_nao_esta_no_chat_e_removido():
    resumo = f"* Orientei o cliente e encaminhei o artigo: {LINK_ERRADO}\n* Outra ação."
    r = filtrar(resumo, CHAT)
    assert "222222" not in r and "inventado" not in r
    assert r == "* Orientei o cliente e encaminhei o artigo\n* Outra ação."


def test_so_o_link_errado_e_removido_o_certo_fica():
    resumo = f"* Artigo A: {LINK_ERRADO}\n* Artigo B: {LINK_SEM_PARAMS}"
    r = filtrar(resumo, CHAT)
    assert LINK_ERRADO not in r
    assert LINK_SEM_PARAMS in r


def test_linha_que_so_tinha_o_link_errado_some():
    r = filtrar(f"* Antes\n* {LINK_ERRADO}\n* Depois", CHAT)
    assert r == "* Antes\n* Depois"


def test_chat_sem_link_remove_qualquer_link_do_resumo():
    assert "http" not in filtrar(f"* Enviei: {LINK_SEM_PARAMS}", "chat sem nenhum link")


def test_caminho_parecido_nao_vale_e_o_dominio_conta():
    parecido = "https://linearsistemas.movidesk.com/kb/pt-br/article/111111/artigo-diferente"
    outro_dominio = "https://atendimento.linearsistemas.com.br/kb/pt-br/article/111111/artigo-do-chat"
    assert "http" not in filtrar(f"* a: {parecido}", CHAT)
    assert "http" not in filtrar(f"* b: {outro_dominio}", CHAT)


def test_maiusculas_do_dominio_nao_atrapalham():
    resumo = "* Artigo: HTTPS://LinearSistemas.Movidesk.com/kb/pt-br/article/111111/artigo-do-chat"
    assert filtrar(resumo, CHAT) == resumo


def test_resumo_sem_link_ou_vazio_nao_muda():
    assert filtrar("🔴 PROBLEMA\n* Sem link.", CHAT) == "🔴 PROBLEMA\n* Sem link."
    assert filtrar("", CHAT) == ""
    assert filtrar(None, CHAT) is None


# ── prompts ──

PROMPTS = [
    Path(__file__).parent.parent / "prompts" / "default.txt",
    Path(__file__).parent.parent / "prompts" / "templates" / "completo.txt",
]


@pytest.mark.parametrize("arquivo", PROMPTS, ids=lambda p: p.name)
def test_prompt_nao_traz_url_de_exemplo_para_a_ia_copiar(arquivo):
    texto = arquivo.read_text(encoding="utf-8")
    secao = texto[texto.index("LINKS DE ARTIGOS"):]
    secao = secao[: secao.index("**O QUE INCLUIR**")]
    assert "article/" not in secao, "URL de exemplo no prompt: a IA acaba copiando"
    assert "entrega-a-domicilio" not in texto


@pytest.mark.parametrize("arquivo", PROMPTS, ids=lambda p: p.name)
def test_prompt_aceita_os_dois_dominios_e_proibe_inventar(arquivo):
    texto = arquivo.read_text(encoding="utf-8")
    assert "atendimento.linearsistemas.com.br" in texto
    assert "linearsistemas.movidesk.com" in texto
    assert "NUNCA invente" in texto
    assert "COPIE o link EXATAMENTE" in texto


def test_prompts_de_chat_carregam_do_prompt_manager():
    for modo in ("ultimo_tecnico", "completo"):
        assert "linearsistemas.movidesk.com" in PromptManager.get_prompt_for_mode(modo)


# ── ponta a ponta (IA simulada) ──

def test_endpoint_remove_o_link_inventado_e_mantem_o_do_chat(monkeypatch):
    resumo_da_ia = (
        "🔴 PROBLEMA RELATADO:\n* Erro na transformação.\n"
        "🟢 SOLUÇÃO APRESENTADA:\n"
        f"* Encaminhei o artigo: {LINK_ERRADO}\n"
        f"* Conforme o artigo: {LINK_SEM_PARAMS}"
    )
    monkeypatch.setattr(main.ai_service, "generate_summary", lambda **kw: resumo_da_ia)
    chat = "[10:00] Cliente:\n" + "preciso de ajuda com a nota fiscal. " * 4 + f"\n[10:05] Tecnico Teste:\nsegue {LINK_CHAT}\n"
    r = TestClient(main.app).post(
        "/resumidor/resumir",
        json={"texto": chat, "modo": "completo", "ultimoTecnico": "Tecnico Teste", "todosTecnicos": ["Tecnico Teste"], "iaProvider": "gemini"},
    )
    assert r.status_code == 200, r.text
    resumo = r.json()["resumo"]
    assert LINK_ERRADO not in resumo and "222222" not in resumo
    assert LINK_SEM_PARAMS in resumo
