"""
Resumo de ligações gravadas.

- Envia o(s) áudio(s) ao Gemini: inline (base64) quando pequenos ou pela Files API quando grandes.
- Processa em segundo plano (transcrever + resumir leva bem mais que um resumo de chat):
  o cliente recebe um jobId e consulta o andamento.
- Nada é gravado em disco além de arquivos temporários, apagados ao fim de cada job.
"""

import base64
import logging
import re
import shutil
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

import httpx

from config.settings import settings
from prompts.prompt_manager import PromptManager
from services.sanitizer import DataSanitizer
from services.ai_service import (
    AIService,
    DailyQuotaExceededError,
    ProviderNotConfiguredError,
    QuotaExceededError,
    RateLimitError,
    ServiceUnavailableError,
)

logger = logging.getLogger(__name__)

GEMINI_BASE = "https://generativelanguage.googleapis.com"
JOB_TTL_SEGUNDOS = 3600

# Formatos aceitos pelo Gemini
MIME_POR_EXTENSAO = {
    ".mp3": "audio/mp3",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
    ".aiff": "audio/aiff",
    ".aif": "audio/aiff",
}

DIRECOES = {
    "incoming": "ligação RECEBIDA (o cliente ligou para o técnico)",
    "outgoing": "ligação FEITA (o técnico ligou para o cliente)",
}

SEM_FALA_PREFIXO = "⚠️ Áudio sem fala"


def mime_da_extensao(nome: str) -> Optional[str]:
    return MIME_POR_EXTENSAO.get(Path(nome).suffix.lower())


@dataclass
class EntradaAudio:
    caminho: Path
    mime: str
    tamanho: int
    hora: str = ""          # "08:13" (opcional)
    direcao: str = ""       # "incoming" | "outgoing" | ""


@dataclass
class JobAudio:
    id: str
    status: str = "processing"            # processing | done | error
    resumo: Optional[str] = None
    modelo_usado: Optional[str] = None
    modelo_solicitado: Optional[str] = None
    sem_fala: bool = False
    erro: Optional[dict] = None
    criado_em: float = field(default_factory=time.time)

    def para_dict(self) -> dict:
        return {
            "status": self.status,
            "resumo": self.resumo,
            "iaUsada": "gemini",
            "modeloUsado": self.modelo_usado,
            "modeloSolicitado": self.modelo_solicitado,
            "semFala": self.sem_fala,
            "erro": self.erro,
        }


_EMAIL_ENTRE_PARENTESES = re.compile(r"\s*\([^()]*@[^()]*\)")
_EMAIL_OU_DOMINIO = re.compile(r"\*{0,2}[\w.+-]*@[\w-]+(?:\.[\w-]+)+\*{0,2}")


def limpar_resumo(texto: str) -> str:
    """
    Última barreira de privacidade na saída do modelo (o prompt sozinho não garante):
    remove e-mails e domínios de e-mail e oculta telefone, CPF/CNPJ e IDs de acesso remoto.
    """
    texto = _EMAIL_ENTRE_PARENTESES.sub("", texto)
    texto = _EMAIL_OU_DOMINIO.sub("", texto)
    texto = DataSanitizer.sanitize(texto)
    return re.sub(r"(?<=\S)[ \t]{2,}", " ", texto)


def montar_contexto_ligacoes(entradas: List[EntradaAudio]) -> str:
    """Texto que acompanha os áudios (horário e sentido de cada ligação). Nunca inclui telefone."""
    linhas = []
    for i, e in enumerate(entradas, 1):
        sentido = DIRECOES.get(e.direcao, "sentido da ligação desconhecido")
        hora = f", às {e.hora}" if e.hora else ""
        linhas.append(f"Áudio {i}: {sentido}{hora}.")
    return "\n".join(linhas)


def montar_prompt(entradas: List[EntradaAudio], ultimo_tecnico: str, prompt_custom: Optional[str] = None) -> str:
    """Prompt do áudio: o personalizado (se houver) no lugar de templates/audio.txt. O contexto das ligações é sempre anexado."""
    base = prompt_custom if prompt_custom and prompt_custom.strip() else PromptManager.get_prompt_audio()
    template = base.replace("{ultimo_tecnico}", ultimo_tecnico or "o técnico")
    cabecalho = "Os áudios a seguir estão anexados NESTA ORDEM (cronológica)."
    return f"{template}\n\n=== LIGAÇÕES ANEXADAS ===\n{cabecalho}\n{montar_contexto_ligacoes(entradas)}"


# ─────────────────────────────────────────────
# Envio do áudio ao Gemini
# ─────────────────────────────────────────────

def _upload_files_api(ai: AIService, e: EntradaAudio, nome_exibicao: str) -> tuple:
    """Envia o arquivo pela Files API (upload resumível). Retorna (uri, nome_remoto)."""
    headers, params = ai.gemini_auth()
    inicio = httpx.post(
        f"{GEMINI_BASE}/upload/v1beta/files",
        params=params,
        headers={
            **headers,
            "X-Goog-Upload-Protocol": "resumable",
            "X-Goog-Upload-Command": "start",
            "X-Goog-Upload-Header-Content-Length": str(e.tamanho),
            "X-Goog-Upload-Header-Content-Type": e.mime,
            "Content-Type": "application/json",
        },
        json={"file": {"display_name": nome_exibicao}},
        timeout=60,
    )
    inicio.raise_for_status()
    url_upload = inicio.headers.get("x-goog-upload-url")
    if not url_upload:
        raise RuntimeError("Files API não devolveu a URL de upload.")

    def _blocos():
        with open(e.caminho, "rb") as f:
            while True:
                bloco = f.read(1024 * 1024)
                if not bloco:
                    break
                yield bloco

    envio = httpx.post(
        url_upload,
        headers={
            "Content-Length": str(e.tamanho),
            "X-Goog-Upload-Offset": "0",
            "X-Goog-Upload-Command": "upload, finalize",
        },
        content=_blocos(),
        timeout=httpx.Timeout(settings.AUDIO_REQUEST_TIMEOUT, connect=30),
    )
    envio.raise_for_status()
    arquivo = envio.json().get("file", {})
    nome_remoto = arquivo.get("name")
    uri = arquivo.get("uri")
    if not nome_remoto or not uri:
        raise RuntimeError("Resposta inesperada da Files API.")

    # O arquivo precisa estar ACTIVE antes de ser usado
    estado = arquivo.get("state", "PROCESSING")
    limite = time.time() + 180
    while estado != "ACTIVE":
        if estado == "FAILED" or time.time() > limite:
            raise RuntimeError(f"Arquivo de áudio não ficou pronto (estado: {estado}).")
        time.sleep(2)
        r = httpx.get(f"{GEMINI_BASE}/v1beta/{nome_remoto}", headers=headers, params=params, timeout=30)
        r.raise_for_status()
        estado = r.json().get("state", "PROCESSING")
    return uri, nome_remoto


def _apagar_remotos(ai: AIService, nomes: List[str]) -> None:
    headers, params = ai.gemini_auth()
    for nome in nomes:
        try:
            httpx.delete(f"{GEMINI_BASE}/v1beta/{nome}", headers=headers, params=params, timeout=30)
        except Exception as exc:  # limpeza best-effort; o Google também expira os arquivos em 48h
            logger.warning(f"[Audio] Não foi possível apagar {nome} da Files API: {exc}")


def preparar_partes(ai: AIService, entradas: List[EntradaAudio]) -> tuple:
    """Retorna (partes_para_gemini, nomes_remotos_para_limpar)."""
    total = sum(e.tamanho for e in entradas)
    limite_inline = settings.AUDIO_INLINE_MAX_MB * 1024 * 1024

    if total <= limite_inline:
        partes = [
            {"inline_data": {"mime_type": e.mime, "data": base64.b64encode(e.caminho.read_bytes()).decode("ascii")}}
            for e in entradas
        ]
        return partes, []

    partes, remotos = [], []
    try:
        for i, e in enumerate(entradas, 1):
            uri, nome_remoto = _upload_files_api(ai, e, f"audio-{i}")
            remotos.append(nome_remoto)
            partes.append({"file_data": {"mime_type": e.mime, "file_uri": uri}})
    except Exception:
        _apagar_remotos(ai, remotos)
        raise
    return partes, remotos


# ─────────────────────────────────────────────
# Fila de jobs
# ─────────────────────────────────────────────

def _erro_para_dict(exc: Exception) -> dict:
    """Mesmos códigos e campos usados pelo endpoint de chat (quota_type, retry_after)."""
    if isinstance(exc, DailyQuotaExceededError):
        return {"status_code": 429, "quota_type": "daily", "retry_after": None,
                "detail": "Limite diário de requisições atingido em todos os modelos Gemini."}
    if isinstance(exc, RateLimitError):
        return {"status_code": 429, "quota_type": "per_minute", "retry_after": exc.retry_after or 60,
                "detail": "Muitas requisições por minuto. Aguarde para tentar novamente."}
    if isinstance(exc, ProviderNotConfiguredError):
        return {"status_code": 400, "detail": str(exc)}
    if isinstance(exc, ServiceUnavailableError):
        return {"status_code": 503, "detail": str(exc)}
    if isinstance(exc, TimeoutError):
        return {"status_code": 504, "detail": "Timeout ao gerar o resumo do áudio."}
    if isinstance(exc, QuotaExceededError):
        return {"status_code": 429, "detail": str(exc)}
    return {"status_code": 500, "detail": "Erro ao processar o áudio."}


class GerenciadorAudio:
    def __init__(self, ai: AIService, max_workers: int = 2):
        self._ai = ai
        self._jobs: Dict[str, JobAudio] = {}
        self._lock = threading.Lock()
        self._pool = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="audio")

    def criar(
        self,
        entradas: List[EntradaAudio],
        pasta_temp: Path,
        ultimo_tecnico: str,
        modelo_preferido: Optional[str],
        prompt_custom: Optional[str] = None,
    ) -> str:
        self._limpar_antigos()
        job = JobAudio(id=uuid.uuid4().hex, modelo_solicitado=modelo_preferido)
        with self._lock:
            self._jobs[job.id] = job
        self._pool.submit(self._executar, job, entradas, pasta_temp, ultimo_tecnico, modelo_preferido, prompt_custom)
        return job.id

    def obter(self, job_id: str) -> Optional[JobAudio]:
        with self._lock:
            return self._jobs.get(job_id)

    def _limpar_antigos(self) -> None:
        agora = time.time()
        with self._lock:
            for jid in [j for j, v in self._jobs.items() if agora - v.criado_em > JOB_TTL_SEGUNDOS]:
                del self._jobs[jid]

    def _executar(self, job, entradas, pasta_temp, ultimo_tecnico, modelo_preferido, prompt_custom=None) -> None:
        remotos: List[str] = []
        try:
            prompt = montar_prompt(entradas, ultimo_tecnico, prompt_custom)
            partes, remotos = preparar_partes(self._ai, entradas)
            texto, modelo = self._ai.generate_audio_summary(prompt, partes, modelo_preferido)
            texto = limpar_resumo(texto)
            job.resumo = texto
            job.modelo_usado = modelo
            job.sem_fala = texto.lstrip().startswith(SEM_FALA_PREFIXO)
            job.status = "done"
            logger.info(f"[Audio] Job {job.id[:8]} concluído via {modelo} ({len(entradas)} áudio(s))")
        except Exception as exc:
            job.erro = _erro_para_dict(exc)
            job.status = "error"
            nivel = logger.warning if job.erro["status_code"] != 500 else logger.error
            nivel(f"[Audio] Job {job.id[:8]} falhou: {type(exc).__name__}: {exc}", exc_info=job.erro["status_code"] == 500)
        finally:
            if remotos:
                _apagar_remotos(self._ai, remotos)
            shutil.rmtree(pasta_temp, ignore_errors=True)
