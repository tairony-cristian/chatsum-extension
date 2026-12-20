"""
Configurações do servidor - Carrega variáveis do .env
Nunca exponha dados sensíveis diretamente no código!
"""

import os
from pathlib import Path
from dotenv import load_dotenv
from typing import List

# Carrega .env da raiz do projeto server
BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / '.env')


class Settings:
    """Classe de configuração centralizada"""
    
    # API Keys (NUNCA commitar!)
    GEMINI_API_KEY: str = os.getenv('GEMINI_API_KEY', '')
    GROQ_API_KEY: str = os.getenv('GROQ_API_KEY', '')
    OPENAI_API_KEY: str = os.getenv('OPENAI_API_KEY', '')
    
    # Servidor
    SERVER_HOST: str = os.getenv('SERVER_HOST', '0.0.0.0')
    SERVER_PORT: int = int(os.getenv('PORT', os.getenv('SERVER_PORT', '8000')))
    
    # Modelos Gemini (ordem de prioridade / fallback automático por cota diária)
    GEMINI_MODELS: List[str] = [
        m.strip() for m in os.getenv(
            'GEMINI_MODELS',
            'gemini-2.5-flash,gemini-3.5-flash-lite'
        ).split(',') if m.strip()
    ]
    
    # Groq: intervalo mínimo (segundos) entre resumos. Plano gratuito do gpt-oss-120b
    # tem 8000 tokens/min; um resumo por minuto evita o erro 429. 0 desativa.
    GROQ_MIN_INTERVAL_SECONDS: int = int(os.getenv('GROQ_MIN_INTERVAL_SECONDS', '60'))
    
    # Áudio (resumo de ligações)
    AUDIO_MAX_MB: int = int(os.getenv('AUDIO_MAX_MB', '100'))              # tamanho máximo por arquivo
    AUDIO_MAX_FILES: int = int(os.getenv('AUDIO_MAX_FILES', '10'))         # áudios por resumo unificado
    AUDIO_INLINE_MAX_MB: int = int(os.getenv('AUDIO_INLINE_MAX_MB', '14')) # acima disso usa a Files API
    AUDIO_REQUEST_TIMEOUT: int = int(os.getenv('AUDIO_REQUEST_TIMEOUT', '300'))

    # Rate Limiting
    MAX_REQUESTS_PER_DAY: int = int(os.getenv('MAX_REQUESTS_PER_DAY', '50'))
    
    # Timeouts
    REQUEST_TIMEOUT: int = int(os.getenv('REQUEST_TIMEOUT', '30'))
    
    # Logging
    LOG_LEVEL: str = os.getenv('LOG_LEVEL', 'INFO')
    LOG_FILE: str = os.getenv('LOG_FILE', 'app.log')
    
    # CORS (endpoints permitidos)
    ALLOWED_ORIGINS: List[str] = [
        "chrome-extension://*",  # Extensões Chrome
        "http://localhost:8000"   # Dev local
    ]
    
    # Validações
    MIN_CHAT_LENGTH: int = 250  # Tamanho mínimo do chat
    MAX_CHAT_LENGTH: int = 50000  # Tamanho máximo (50k chars)
    
    @classmethod
    def validate(cls):
        """Valida que ao menos uma API key está configurada"""
        disponiveis = []
        if cls.GEMINI_API_KEY:
            disponiveis.append("Gemini")
        if cls.GROQ_API_KEY:
            disponiveis.append("Groq")
        if cls.OPENAI_API_KEY:
            disponiveis.append("OpenAI")

        if not disponiveis:
            raise ValueError(
                "Nenhuma API key configurada! "
                "Configure ao menos uma no arquivo .env:\n"
                "  GEMINI_API_KEY  -> console.cloud.google.com\n"
                "  GROQ_API_KEY    -> console.groq.com\n"
                "  OPENAI_API_KEY  -> platform.openai.com"
            )

        print("Configurações carregadas com sucesso")
        print(f"   - Provedores disponíveis: {', '.join(disponiveis)}")
        print(f"   - Rate Limit: {cls.MAX_REQUESTS_PER_DAY} req/dia")



# Instância global de configurações
settings = Settings()

# Valida na importação
settings.validate()