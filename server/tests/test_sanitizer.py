"""
Testes para serviço de sanitização
"""

import pytest
from services.sanitizer import DataSanitizer


def test_sanitizar_telefone():
    """Testa remoção de telefone"""
    texto = "Meu telefone é (11) 98765-4321"
    resultado = DataSanitizer.sanitize(texto)
    assert "[TELEFONE_OCULTO]" in resultado
    assert "98765" not in resultado


def test_sanitizar_cpf():
    """Testa remoção de CPF"""
    texto = "CPF: 529.982.247-25"
    resultado = DataSanitizer.sanitize(texto)
    assert "[CPF_OCULTO]" in resultado


def test_sanitizar_email():
    """Testa remoção de email"""
    texto = "Envie para teste@example.com"
    resultado = DataSanitizer.sanitize(texto)
    assert "[EMAIL_OCULTO]" in resultado


def test_contains_sensitive_data():
    """Testa detecção de dados sensíveis"""
    assert DataSanitizer.contains_sensitive_data("CPF: 529.982.247-25")
    assert not DataSanitizer.contains_sensitive_data("Texto normal sem dados")


def test_sanitizar_multiplos():
    """Testa sanitização de múltiplos dados"""
    texto = "Ligue (11) 98765-4321 ou envie para teste@example.com. CPF: 529.982.247-25"
    resultado = DataSanitizer.sanitize(texto)
    assert "[TELEFONE_OCULTO]" in resultado
    assert "[EMAIL_OCULTO]" in resultado
    assert "[CPF_OCULTO]" in resultado

# ─────────────────────────────────────────────
# Acesso remoto
# ─────────────────────────────────────────────

def test_remove_link_linear_desk():
    texto = "[09:31] Cliente:\nhttps://desk.linearsistemas.com/Viewer?sessionId=482915376"
    resultado = DataSanitizer.sanitize(texto)
    assert "482915376" not in resultado
    assert "desk.linearsistemas.com" not in resultado


def test_remove_id_na_mesma_frase():
    resultado = DataSanitizer.sanitize("id de acesso continua 482915376?")
    assert "482915376" not in resultado
    assert "[ID_ACESSO_OCULTO]" in resultado


def test_remove_id_com_espacos():
    resultado = DataSanitizer.sanitize("meu acesso é 517 308 264")
    assert "730" not in resultado and "444" not in resultado


def test_remove_id_enviado_sozinho_apos_pedido_de_acesso():
    texto = (
        "[09:19] Tecnico:\nMe passa o acesso por gentileza.\n\n"
        "[09:19] Cliente:\nClaro\n\n"
        "[09:20] Cliente:\n517308264\n"
    )
    resultado = DataSanitizer.sanitize(texto)
    assert "517308264" not in resultado
    assert "Claro" in resultado


def test_numero_de_9_digitos_sem_contexto_de_acesso_e_preservado():
    # ex: número de nota fiscal
    texto = "[10:00] Cliente:\n123456789\n"
    assert "123456789" in DataSanitizer.sanitize(texto)


# ─────────────────────────────────────────────
# Códigos de barras e números longos NÃO podem ser alterados
# ─────────────────────────────────────────────

@pytest.mark.parametrize("codigo", [
    "7891000100103",    # EAN-13
    "7896004700126",    # EAN-13
    "17891000100100",   # GTIN-14
    "27896004700123",   # GTIN-14
    "78910001001031",   # 14 dígitos qualquer
    "135260000123456",  # protocolo (15 dígitos)
    "35261112345678000195550010000012341000012349",  # chave NF-e (44)
])
@pytest.mark.parametrize("prefixo", [
    "", "EAN13 ", "código de barras ", "acesso ", "id do produto ", "remoto 12 ", "item 20718 ",
])
def test_codigos_longos_nao_sao_alterados(prefixo, codigo):
    texto = f"produto {prefixo}{codigo} cadastrado"
    assert DataSanitizer.sanitize(texto) == texto


def test_cnpj_formatado_valido_e_sanitizado():
    assert "[CNPJ_OCULTO]" in DataSanitizer.sanitize("CNPJ 11.222.333/0001-81")


def test_cnpj_sem_formatacao_so_com_a_palavra_cnpj():
    assert "[CNPJ_OCULTO]" in DataSanitizer.sanitize("cnpj 11222333000181")
    assert "11222333000181" in DataSanitizer.sanitize("barras 11222333000181")


# ─────────────────────────────────────────────
# Telefone sem separadores (só com contexto de telefone)
# ─────────────────────────────────────────────

def test_telefone_sem_separador_apos_pedido_de_telefone():
    texto = "[08:11] Atendente:\nDDD + Telefone:\n\n[08:12] Cliente:\nMaria Souza\n 11987654321"
    resultado = DataSanitizer.sanitize(texto)
    assert "11987654321" not in resultado
    assert "[TELEFONE_OCULTO]" in resultado


def test_telefone_sem_separador_na_mesma_frase():
    assert "11987654321" not in DataSanitizer.sanitize("meu celular 11987654321")


def test_numero_de_11_digitos_sem_contexto_de_telefone_e_preservado():
    texto = "inscricao 11987654321 cadastrada"
    assert DataSanitizer.sanitize(texto) == texto


@pytest.mark.parametrize("codigo", ["7891000100103", "17891000100100", "135260000123456"])
def test_codigo_longo_com_contexto_de_telefone_nao_e_alterado(codigo):
    texto = f"telefone do cliente / contato / DDD ... produto {codigo}"
    assert codigo in DataSanitizer.sanitize(texto)
