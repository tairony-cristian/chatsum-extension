# 🔌 API Reference

## Endpoints

### 1. GET /
Informações da API

**Response:**
```json
{
  "nome": "ChatSum API",
  "versao": "2.0.0",
  "status": "online",
  "docs": "/docs"
}
```

### 2. GET /health
Health check do servidor

**Response:**
```json
{
  "status": "ok",
  "modelo": "gemini-2.5-flash",
  "versao": "2.0.0"
}
```

### 3. POST /resumidor/resumir
**Gera resumo do atendimento**

**Request:**
```json
{
  "texto": "string (100-10000 chars)",
  "ultimoTecnico": "string (opcional)",
  "modo": "ultimo_tecnico | completo",
  "promptCustom": "string (opcional)",
  "todosTecnicos": ["string"],
  "iaProvider": "gemini | groq | openai (padrão: gemini)",
  "geminiModel": "gemini-2.5-flash | gemini-3.5-flash-lite (padrão: gemini-2.5-flash)"
}
```

**Response:**
```json
{
  "resumo": "string",
  "timestamp": "ISO 8601",
  "ultimoTecnico": "string",
  "modo": "string",
  "iaUsada": "gemini | groq | openai",
  "iaSolicitada": "string",
  "modeloUsado": "modelo exato que gerou o resumo (ex: gemini-3.5-flash-lite)",
  "modeloSolicitado": "string | null"
}
```

**Erros:**
- `400` - Dados inválidos
- `429` - Quota excedida. O corpo traz `quota_type`: `daily` (todos os modelos esgotaram a cota diária) ou `per_minute` (com `retry_after` em segundos; também usado pelo intervalo mínimo do Groq)
- `503` - Servidor da IA indisponível em todos os modelos
- `500` - Erro interno

### 4. GET /resumidor/ultimo-resumo
Recupera último resumo gerado

### 5. GET /resumidor/prompt-default
Retorna prompt padrão

### 6. GET /resumidor/prompt-completo
Retorna prompt modo completo

### 7. POST /resumidor/validar-prompt
Valida prompt personalizado

## Rate Limiting
- A cota diária é por modelo (Gemini 2.5 Flash e 3.5 Flash-Lite têm contadores separados)
- Fallback automático por cota diária, erro 503 e timeout: modelo escolhido → outro Gemini → Groq → OpenAI
- Groq: 1 resumo por intervalo (`GROQ_MIN_INTERVAL_SECONDS`, padrão 60)

## Autenticação
Nenhuma (localhost apenas)

## CORS
Permite: chrome-extension://*