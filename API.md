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

### 4. POST /resumidor/audio
**Inicia o resumo de ligações gravadas** (processamento em segundo plano)

`multipart/form-data`:

| Campo | Descrição |
|---|---|
| `arquivos` | 1 ou mais áudios (mp3, wav, aac, ogg, flac, aiff), em ordem cronológica. Várias ligações geram **um** resumo unificado |
| `ligacoes` | JSON `[{"hora": "08:13", "direcao": "incoming\|outgoing"}]`, na ordem dos arquivos. O telefone do cliente **não** é enviado |
| `ultimoTecnico` | Nome do técnico (primeira pessoa no resumo) |
| `geminiModel` | `gemini-3.5-flash` (padrão), `gemini-2.5-flash` ou `gemini-3.5-flash-lite`. Se o escolhido falhar (cota diária, 503, timeout), os demais entram como fallback do melhor para o pior |
| `promptCustom` | Opcional. Prompt personalizado **do áudio** (50 a 10.000 caracteres; substitui `templates/audio.txt`). Não afeta os prompts de chat |

**Response `202`:** `{ "jobId": "...", "arquivos": 1 }`

**Erros:** `400` formato/arquivo/prompt inválido, `413` acima de `AUDIO_MAX_MB`.

### 5. GET /resumidor/audio/{jobId}
Andamento do resumo de áudio.

```json
{
  "status": "processing | done | error",
  "resumo": "string | null",
  "iaUsada": "gemini",
  "modeloUsado": "gemini-3.5-flash-lite",
  "modeloSolicitado": "gemini-2.5-flash",
  "semFala": false,
  "erro": { "status_code": 429, "quota_type": "daily | per_minute", "retry_after": 42, "detail": "..." }
}
```

`semFala: true` indica que o áudio não tinha fala compreensível. O job fica disponível por 1 hora; `404` se expirou ou o servidor reiniciou.
Áudios até `AUDIO_INLINE_MAX_MB` vão direto ao Gemini; maiores usam a Files API do Google (o arquivo é apagado ao fim).

### 6. GET /resumidor/prompt-audio
Retorna o prompt padrão do resumo de ligações (usado para restaurar/editar na aba Áudio das configurações).

### 7. GET /resumidor/ultimo-resumo
Recupera último resumo gerado

### 8. GET /resumidor/prompt-default
Retorna prompt padrão

### 9. GET /resumidor/prompt-completo
Retorna prompt modo completo

### 10. POST /resumidor/validar-prompt
Valida prompt personalizado

## Rate Limiting
- A cota diária é por modelo (Gemini 3.5 Flash, 2.5 Flash e 3.5 Flash-Lite têm contadores separados). O **3.5 Flash** só é usado no resumo de áudio; os chats seguem 2.5 Flash → 3.5 Flash-Lite → Groq → OpenAI
- Fallback automático por cota diária, erro 503 e timeout: modelo escolhido → outro Gemini → Groq → OpenAI
- Groq: 1 resumo por intervalo (`GROQ_MIN_INTERVAL_SECONDS`, padrão 60)

## Autenticação
Nenhuma (localhost apenas)

## CORS
Permite: chrome-extension://*