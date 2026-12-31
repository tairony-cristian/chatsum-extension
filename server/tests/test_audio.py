"""
Testes do resumo de ligações gravadas (endpoints /resumidor/audio e serviço de áudio).
O Gemini é simulado: nenhum áudio real é enviado.
"""

import tempfile
import time
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import main
from config.settings import settings
from services import audio_service
from services.ai_service import (
    DailyQuotaExceededError,
    RateLimitError,
    ServiceUnavailableError,
)

client = TestClient(main.app)
FAKE_MP3 = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\x00" * 2048


def _enviar(arquivos=None, ligacoes="[]", tecnico="Fulano Tecnico", modelo="gemini-2.5-flash"):
    arquivos = arquivos or [("20261220-081322-31900000001-incoming-Fulano.mp3", FAKE_MP3)]
    files = [("arquivos", (nome, conteudo, "audio/mpeg")) for nome, conteudo in arquivos]
    return client.post(
        "/resumidor/audio",
        files=files,
        data={"ligacoes": ligacoes, "ultimoTecnico": tecnico, "geminiModel": modelo},
    )


def _aguardar(job_id, tentativas=100):
    for _ in range(tentativas):
        r = client.get(f"/resumidor/audio/{job_id}")
        assert r.status_code == 200
        if r.json()["status"] != "processing":
            return r.json()
        time.sleep(0.05)
    pytest.fail("job não terminou")


@pytest.fixture
def gemini_ok(monkeypatch):
    chamadas = []

    def falso(prompt, partes, modelo_preferido=None):
        chamadas.append({"prompt": prompt, "partes": partes, "modelo": modelo_preferido})
        return "🔴 PROBLEMA RELATADO:\n* Teste.", "gemini-2.5-flash"

    monkeypatch.setattr(main.ai_service, "generate_audio_summary", falso)
    return chamadas


# ─────────────────────────────────────────────
# Fluxo feliz
# ─────────────────────────────────────────────

def test_resumo_de_um_audio(gemini_ok):
    r = _enviar(ligacoes='[{"hora": "08:13", "direcao": "incoming"}]')
    assert r.status_code == 202
    resultado = _aguardar(r.json()["jobId"])

    assert resultado["status"] == "done"
    assert resultado["resumo"].startswith("🔴 PROBLEMA RELATADO")
    assert resultado["modeloUsado"] == "gemini-2.5-flash"
    assert resultado["modeloSolicitado"] == "gemini-2.5-flash"
    assert resultado["iaUsada"] == "gemini"
    assert resultado["semFala"] is False

    chamada = gemini_ok[0]
    assert "08:13" in chamada["prompt"]
    assert "RECEBIDA" in chamada["prompt"]
    assert "Fulano Tecnico" in chamada["prompt"]
    assert chamada["partes"][0]["inline_data"]["mime_type"] == "audio/mp3"


def test_telefone_do_nome_do_arquivo_nao_vai_para_o_prompt(gemini_ok):
    r = _enviar()
    _aguardar(r.json()["jobId"])
    assert "31900000001" not in gemini_ok[0]["prompt"]


def test_varios_audios_mantem_a_ordem_e_o_contexto(gemini_ok):
    r = _enviar(
        arquivos=[("a.mp3", FAKE_MP3), ("b.mp3", FAKE_MP3 + b"1")],
        ligacoes='[{"hora":"08:13","direcao":"incoming"},{"hora":"10:40","direcao":"outgoing"}]',
    )
    _aguardar(r.json()["jobId"])
    chamada = gemini_ok[0]
    assert len(chamada["partes"]) == 2
    prompt = chamada["prompt"]
    assert prompt.index("Áudio 1") < prompt.index("Áudio 2")
    assert "08:13" in prompt and "10:40" in prompt
    assert "FEITA" in prompt


def test_modelo_preferido_chega_ao_servico(gemini_ok):
    r = _enviar(modelo="gemini-3.5-flash-lite")
    resultado = _aguardar(r.json()["jobId"])
    assert gemini_ok[0]["modelo"] == "gemini-3.5-flash-lite"
    assert resultado["modeloSolicitado"] == "gemini-3.5-flash-lite"


def test_metadados_invalidos_sao_ignorados(gemini_ok):
    r = _enviar(ligacoes='[{"hora": "<script>", "direcao": "x"}]')
    assert _aguardar(r.json()["jobId"])["status"] == "done"
    assert "<script>" not in gemini_ok[0]["prompt"]


def test_json_de_ligacoes_quebrado_nao_derruba(gemini_ok):
    r = _enviar(ligacoes="isso nao e json")
    assert _aguardar(r.json()["jobId"])["status"] == "done"


def test_audio_sem_fala_e_sinalizado(monkeypatch):
    monkeypatch.setattr(
        main.ai_service, "generate_audio_summary",
        lambda p, partes, m=None: ("⚠️ Áudio sem fala compreensível.", "gemini-2.5-flash"),
    )
    resultado = _aguardar(_enviar().json()["jobId"])
    assert resultado["status"] == "done"
    assert resultado["semFala"] is True


def test_arquivos_temporarios_sao_apagados(gemini_ok):
    antes = set(Path(tempfile.gettempdir()).glob("chatsum-audio-*"))
    _aguardar(_enviar().json()["jobId"])
    time.sleep(0.2)
    depois = set(Path(tempfile.gettempdir()).glob("chatsum-audio-*"))
    assert depois <= antes


# ─────────────────────────────────────────────
# Validações
# ─────────────────────────────────────────────

def test_formato_nao_suportado():
    r = _enviar(arquivos=[("virus.exe", b"MZ")])
    assert r.status_code == 400


def test_nome_com_caminho_nao_escapa_da_pasta_temporaria(gemini_ok):
    r = _enviar(arquivos=[("../../etc/passwd.mp3", FAKE_MP3)])
    assert r.status_code == 202
    assert _aguardar(r.json()["jobId"])["status"] == "done"


def test_modelo_invalido():
    assert _enviar(modelo="gpt-4").status_code == 400


def test_arquivo_vazio():
    assert _enviar(arquivos=[("a.mp3", b"")]).status_code == 400


def test_limite_de_tamanho(monkeypatch):
    monkeypatch.setattr(settings, "AUDIO_MAX_MB", 0)
    assert _enviar().status_code == 413


def test_limite_de_quantidade(monkeypatch):
    monkeypatch.setattr(settings, "AUDIO_MAX_FILES", 1)
    r = _enviar(arquivos=[("a.mp3", FAKE_MP3), ("b.mp3", FAKE_MP3)])
    assert r.status_code == 400


def test_job_inexistente():
    assert client.get("/resumidor/audio/naoexiste").status_code == 404


# ─────────────────────────────────────────────
# Erros do Gemini (mesmos códigos do resumo de chat)
# ─────────────────────────────────────────────

@pytest.mark.parametrize("excecao,status,quota,retry", [
    (DailyQuotaExceededError("x"), 429, "daily", None),
    (RateLimitError("x", retry_after=42), 429, "per_minute", 42),
    (ServiceUnavailableError("x"), 503, None, None),
    (TimeoutError("x"), 504, None, None),
])
def test_erros_sao_mapeados(monkeypatch, excecao, status, quota, retry):
    def falha(prompt, partes, modelo_preferido=None):
        raise excecao

    monkeypatch.setattr(main.ai_service, "generate_audio_summary", falha)
    resultado = _aguardar(_enviar().json()["jobId"])
    assert resultado["status"] == "error"
    assert resultado["erro"]["status_code"] == status
    assert resultado["erro"].get("quota_type") == quota
    assert resultado["erro"].get("retry_after") == retry


# ─────────────────────────────────────────────
# Files API (áudios grandes)
# ─────────────────────────────────────────────

def test_audio_grande_usa_files_api_e_apaga_o_arquivo_remoto(monkeypatch, gemini_ok):
    monkeypatch.setattr(settings, "AUDIO_INLINE_MAX_MB", 0)  # força a Files API
    chamadas = {"post": [], "get": [], "delete": []}

    def post(url, **kw):
        chamadas["post"].append(url)
        if "upload/v1beta/files" in url:
            return httpx.Response(200, headers={"x-goog-upload-url": "https://upload.exemplo/abc"},
                                  request=httpx.Request("POST", url))
        # envio dos bytes (content é um gerador)
        list(kw["content"])
        return httpx.Response(
            200,
            json={"file": {"name": "files/abc", "uri": "https://files/abc", "state": "PROCESSING"}},
            request=httpx.Request("POST", url),
        )

    def get(url, **kw):
        chamadas["get"].append(url)
        return httpx.Response(200, json={"state": "ACTIVE"}, request=httpx.Request("GET", url))

    def delete(url, **kw):
        chamadas["delete"].append(url)
        return httpx.Response(200, request=httpx.Request("DELETE", url))

    monkeypatch.setattr(audio_service.httpx, "post", post)
    monkeypatch.setattr(audio_service.httpx, "get", get)
    monkeypatch.setattr(audio_service.httpx, "delete", delete)
    monkeypatch.setattr(audio_service.time, "sleep", lambda s: None)

    resultado = _aguardar(_enviar().json()["jobId"])
    assert resultado["status"] == "done"
    parte = gemini_ok[0]["partes"][0]
    assert parte["file_data"]["file_uri"] == "https://files/abc"
    assert "inline_data" not in parte
    assert any(u.endswith("files/abc") for u in chamadas["delete"])


# ─────────────────────────────────────────────
# _chamar_gemini com partes extras
# ─────────────────────────────────────────────

def test_chamar_gemini_envia_as_partes_de_audio_e_o_timeout_longo(monkeypatch):
    capturado = {}

    class Cliente:
        def __init__(self, **kw):
            capturado["timeout"] = kw.get("timeout")

        def __enter__(self):
            return self

        def __exit__(self, *a):
            pass

        def post(self, url, json=None, headers=None, params=None):
            capturado["payload"] = json
            capturado["url"] = url
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": "RESUMO"}]}}]},
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr("services.ai_service.httpx.Client", Cliente)
    parte = {"inline_data": {"mime_type": "audio/mp3", "data": "QUJD"}}
    texto, modelo = main.ai_service.generate_audio_summary("prompt", [parte], "gemini-3.5-flash-lite")

    assert texto == "RESUMO"
    assert modelo == "gemini-3.5-flash-lite"
    assert capturado["payload"]["contents"][0]["parts"] == [{"text": "prompt"}, parte]
    assert capturado["timeout"] == settings.AUDIO_REQUEST_TIMEOUT
    assert "gemini-3.5-flash-lite" in capturado["url"]


# ─────────────────────────────────────────────
# Limpeza da saída (privacidade não depende só do prompt)
# ─────────────────────────────────────────────

@pytest.mark.parametrize("entrada,esperado", [
    ("Enviei por e-mail (endereço no domínio **@gmail.com**) o artigo.", "Enviei por e-mail o artigo."),
    ("Enviei para fulano.silva@empresa.com.br o artigo.", "Enviei para o artigo."),
    ("Domínio **@gmail.com** citado.", "Domínio citado."),
    ("Prazo de 30 minutos no **PDV**, nota 123456.", "Prazo de 30 minutos no **PDV**, nota 123456."),
])
def test_limpar_resumo_remove_email_e_preserva_o_resto(entrada, esperado):
    assert audio_service.limpar_resumo(entrada) == esperado


def test_limpar_resumo_oculta_telefone_e_id_de_acesso():
    texto = audio_service.limpar_resumo("Ligar para (31) 90000-0001. Acesso 482 915 376 informado.")
    assert "90000" not in texto
    assert "482" not in texto and "915" not in texto


def test_resumo_do_job_passa_pela_limpeza(monkeypatch):
    monkeypatch.setattr(
        main.ai_service, "generate_audio_summary",
        lambda p, partes, m=None: ("Enviei por e-mail (domínio **@gmail.com**).", "gemini-2.5-flash"),
    )
    resultado = _aguardar(_enviar().json()["jobId"])
    assert "@" not in resultado["resumo"]


# ─────────────────────────────────────────────
# Prompt personalizado do áudio (não pode afetar o resumo de chat)
# ─────────────────────────────────────────────

PROMPT_CUSTOM = "Resuma a ligação de {ultimo_tecnico} em tópicos curtos, só com o que foi dito. " * 2


def _enviar_com_prompt(prompt):
    return client.post(
        "/resumidor/audio",
        files=[("arquivos", ("a.mp3", FAKE_MP3, "audio/mpeg"))],
        data={"ligacoes": "[]", "ultimoTecnico": "Fulano Tecnico", "geminiModel": "gemini-2.5-flash", "promptCustom": prompt},
    )


def test_prompt_personalizado_substitui_o_padrao_do_audio(gemini_ok):
    r = _enviar_com_prompt(PROMPT_CUSTOM)
    assert r.status_code == 202
    _aguardar(r.json()["jobId"])
    prompt = gemini_ok[0]["prompt"]
    assert "Resuma a ligação de Fulano Tecnico em tópicos curtos" in prompt
    assert "AUTO-VERIFICAÇÃO" not in prompt, "o prompt padrão do áudio não deve vir junto"
    assert "=== LIGAÇÕES ANEXADAS ===" in prompt, "o contexto das ligações é sempre anexado"


def test_sem_prompt_personalizado_usa_o_padrao_do_audio(gemini_ok):
    _aguardar(_enviar_com_prompt("").json()["jobId"])
    assert "AUTO-VERIFICAÇÃO" in gemini_ok[0]["prompt"]


def test_prompt_personalizado_curto_demais_e_recusado():
    assert _enviar_com_prompt("curto").status_code == 400


def test_prompt_personalizado_longo_demais_e_recusado():
    assert _enviar_com_prompt("x" * 10001).status_code == 400


def test_endpoint_do_prompt_padrao_do_audio():
    r = client.get("/resumidor/prompt-audio")
    assert r.status_code == 200
    assert "{ultimo_tecnico}" in r.json()["prompt"]
    assert "ÁUDIO SEM CONTEÚDO" in r.json()["prompt"]


def test_prompts_do_chat_nao_foram_afetados_pelo_audio():
    chat = client.get("/resumidor/prompt-default").json()["prompt"]
    completo = client.get("/resumidor/prompt-completo").json()["prompt"]
    assert "ÁUDIO" not in chat and "ligação" not in chat.lower().replace("ligações", "")
    assert "PROBLEMA:" in completo and "gravação" not in completo
    assert client.get("/resumidor/prompt-audio").json()["prompt"] != chat


# ─────────────────────────────────────────────
# Regras do prompt padrão do áudio (validadas com ligação real: ver docs/USAGE)
# ─────────────────────────────────────────────

def test_prompt_padrao_do_audio_pede_completude_e_proibe_ids_falados():
    prompt = client.get("/resumidor/prompt-audio").json()["prompt"]
    # completude: versões, caixas, equipamentos, testes e pendências
    assert "COMPLETO" in prompt
    assert "versões de software" in prompt and "testes feitos" in prompt and "pendências" in prompt
    # privacidade: ID de acesso ditado em voz alta nunca entra, nem como "versão" ou "filial"
    assert "NUNCA escreva números de acesso remoto" in prompt
    assert "em blocos" in prompt
    # o acesso remoto é fornecido pelo cliente (evita "forneci os acessos")
    assert "fornecido pelo CLIENTE" in prompt
    # a fila do próprio suporte não é problema do sistema do cliente
    assert "movimento do próprio suporte" in prompt
    # duvidoso: descrever sem o número, nunca adivinhar
    assert "SEM o número" in prompt
    assert "OMITA" not in prompt, "a regra antiga de omitir o que for duvidoso custava detalhes"


def test_prompt_padrao_do_audio_nao_traz_ids_reais_de_nenhum_teste():
    import re as _re

    prompt = client.get("/resumidor/prompt-audio").json()["prompt"]
    assert not _re.search(r"\b\d{6,}\b", prompt), "o prompt não deve conter sequências longas de dígitos"


def test_prompt_padrao_do_audio_mantem_formato_e_status_do_app():
    prompt = client.get("/resumidor/prompt-audio").json()["prompt"]
    for titulo in ("🔴 PROBLEMA RELATADO:", "🟡 ANÁLISE TÉCNICA:", "🟢 SOLUÇÃO APRESENTADA:"):
        assert titulo in prompt
    assert "Orientação prestada" in prompt and "Ticket Finalizado" in prompt
    assert "⚠️ Áudio sem fala compreensível." in prompt


# ─────────────────────────────────────────────
# Gemini 3.5 Flash: padrão do áudio, fora da cadeia do chat
# ─────────────────────────────────────────────

def test_3_5_flash_e_aceito_no_audio(gemini_ok):
    r = _enviar(modelo="gemini-3.5-flash")
    assert r.status_code == 202
    _aguardar(r.json()["jobId"])
    assert gemini_ok[0]["modelo"] == "gemini-3.5-flash"


def test_modelo_padrao_do_audio_e_3_5_flash(gemini_ok):
    r = client.post(
        "/resumidor/audio",
        files=[("arquivos", ("a.mp3", FAKE_MP3, "audio/mpeg"))],
        data={"ligacoes": "[]", "ultimoTecnico": "Fulano Tecnico"},
    )
    assert r.status_code == 202
    _aguardar(r.json()["jobId"])
    assert gemini_ok[0]["modelo"] == "gemini-3.5-flash"


def test_fallback_do_audio_vai_do_melhor_ao_pior(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_MODELS", ["gemini-2.5-flash", "gemini-3.5-flash-lite"])
    ordem = main.ai_service._montar_ordem_modelos_gemini("gemini-3.5-flash")
    assert ordem == ["gemini-3.5-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite"]


def test_chat_nao_usa_3_5_flash_no_fallback(monkeypatch):
    """O 3.5 Flash só entra na cadeia quando pedido (áudio); o chat segue 2.5 -> 3.5-lite."""
    monkeypatch.setattr(settings, "GEMINI_MODELS", ["gemini-2.5-flash", "gemini-3.5-flash-lite"])
    svc = main.ai_service
    assert svc._montar_ordem_modelos_gemini(None) == ["gemini-2.5-flash", "gemini-3.5-flash-lite"]
    assert svc._montar_ordem_modelos_gemini("gemini-2.5-flash") == ["gemini-2.5-flash", "gemini-3.5-flash-lite"]
    assert svc._montar_ordem_modelos_gemini("gemini-3.5-flash-lite") == ["gemini-3.5-flash-lite", "gemini-2.5-flash"]
    assert svc._montar_ordem_modelos_gemini("modelo-desconhecido") == ["gemini-2.5-flash", "gemini-3.5-flash-lite"]


def test_3_5_flash_usa_thinking_minimal():
    from services.ai_service import _thinking_config
    assert _thinking_config("gemini-3.5-flash") == {"thinkingLevel": "minimal"}
    assert _thinking_config("gemini-2.5-flash") == {"thinkingBudget": 0}


# ─────────────────────────────────────────────
# Empresa do cliente: só o que foi dito na ligação
# ─────────────────────────────────────────────

def test_prompt_do_audio_nao_deixa_a_ia_escrever_a_empresa(gemini_ok):
    """O nome ouvido sai errado: a empresa vem do histórico do MicroSIP e é inserida pela extensão."""
    r = client.get("/resumidor/prompt-audio")
    assert r.status_code == 200
    prompt = r.json()["prompt"]
    assert "NÃO escreva o nome da EMPRESA ou LOJA do cliente" in prompt
    assert "Empresa: **NOME**" not in prompt
    assert "Não cite nomes de pessoas" in prompt
    assert "só se forem essenciais" not in prompt


def test_nome_da_empresa_do_microsip_nao_chega_ao_servidor(gemini_ok):
    """A extensão envia só áudio, horário e direção: o servidor nem tem campo para a empresa."""
    r = _enviar(ligacoes='[{"hora": "08:13", "direcao": "incoming", "empresa": "LOJA SECRETA"}]')
    assert r.status_code == 202
    _aguardar(r.json()["jobId"])
    assert "LOJA SECRETA" not in gemini_ok[0]["prompt"]
