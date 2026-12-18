"""
Serviço de sanitização de dados sensíveis
Remove informações confidenciais antes de processar
"""

import re
from typing import Dict, Pattern, Optional


class DataSanitizer:
    """Limpa dados sensíveis do texto"""
    
    @staticmethod
    def _eh_cpf_valido(cpf: str) -> bool:
        """
        Valida se um CPF é realmente válido usando algoritmo oficial
        
        Args:
            cpf: CPF a validar (com ou sem formatação)
            
        Returns:
            True se CPF é válido, False caso contrário
        """
        # Remove formatação
        cpf_limpo = cpf.replace('.', '').replace('-', '').replace(' ', '')
        
        # Validações básicas
        if len(cpf_limpo) != 11:
            return False
        
        if not cpf_limpo.isdigit():
            return False
        
        # Evita CPFs óbvios (11111111111, 22222222222, etc)
        if cpf_limpo == cpf_limpo[0] * 11:
            return False
        
        # Valida primeiro dígito verificador
        soma = sum(int(cpf_limpo[i]) * (10 - i) for i in range(9))
        resto = soma % 11
        digito1 = 0 if resto < 2 else 11 - resto
        
        if int(cpf_limpo[9]) != digito1:
            return False
        
        # Valida segundo dígito verificador
        soma = sum(int(cpf_limpo[i]) * (11 - i) for i in range(10))
        resto = soma % 11
        digito2 = 0 if resto < 2 else 11 - resto
        
        return int(cpf_limpo[10]) == digito2
    

    @staticmethod
    def _eh_cnpj_valido(cnpj: str) -> bool:
        """Valida CNPJ pelos dígitos verificadores (com ou sem formatação)."""
        n = re.sub(r'\D', '', cnpj)
        if len(n) != 14 or n == n[0] * 14:
            return False

        def digito(base: str, pesos: list) -> int:
            resto = sum(int(d) * p for d, p in zip(base, pesos)) % 11
            return 0 if resto < 2 else 11 - resto

        d1 = digito(n[:12], [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
        d2 = digito(n[:12] + str(d1), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
        return n[12:] == f"{d1}{d2}"

    # ─────────────────────────────────────────────
    # Acesso remoto (Linear Desk, TeamViewer, AnyDesk...)
    # ─────────────────────────────────────────────
    # IMPORTANTE: IDs de acesso têm EXATAMENTE 9 dígitos (opcionalmente em grupos de 3).
    # Os lookarounds impedem casar dentro de números maiores, então códigos de barras
    # (EAN-13 / GTIN-14), protocolos (15 dígitos) e chaves de NF-e (44) nunca são afetados.
    _ID_9 = r'(?<![\d.,/-])\d{3}[ .-]?\d{3}[ .-]?\d{3}(?!\d|[.,-]\d)'
    _PALAVRAS_ACESSO = r'(?:acesso|\bid\b|desk|remot[oa]|sess[aã]o|anydesk|teamviewer|rustdesk|supremo)'

    LINK_ACESSO_REMOTO: Pattern = re.compile(
        r'https?://(?:[\w-]+\.)*desk\.linearsistemas\.com\S*', re.IGNORECASE
    )
    PARAM_SESSAO: Pattern = re.compile(r'\bsession[_-]?id\s*[=:]\s*[\w-]+', re.IGNORECASE)
    # "id de acesso continua 482915376?" / "acesso: 517 308 264"
    ID_NA_FRASE: Pattern = re.compile(
        rf'(?P<ctx>{_PALAVRAS_ACESSO}[^\n\d]{{0,40}}?)(?P<id>{_ID_9})', re.IGNORECASE
    )
    ID_SOZINHO: Pattern = re.compile(rf'^\s*{_ID_9}\s*[?!.]?\s*$')
    JANELA_CONTEXTO_LINHAS = 10

    @classmethod
    def _sanitizar_acesso_remoto(cls, texto: str) -> str:
        """Remove links de sessão e IDs de acesso remoto de 9 dígitos."""
        texto = cls.LINK_ACESSO_REMOTO.sub('[LINK_ACESSO_REMOTO_OCULTO]', texto)
        texto = cls.PARAM_SESSAO.sub('[ID_SESSAO_OCULTO]', texto)
        texto = cls.ID_NA_FRASE.sub(lambda m: m.group('ctx') + '[ID_ACESSO_OCULTO]', texto)

        # ID enviado sozinho numa mensagem, logo depois de alguém pedir/citar o acesso
        palavras = re.compile(cls._PALAVRAS_ACESSO, re.IGNORECASE)
        linhas = texto.split('\n')
        for i, linha in enumerate(linhas):
            if cls.ID_SOZINHO.match(linha):
                contexto = '\n'.join(linhas[max(0, i - cls.JANELA_CONTEXTO_LINHAS):i])
                if palavras.search(contexto):
                    linhas[i] = '[ID_ACESSO_OCULTO]'
        return '\n'.join(linhas)

    # ─────────────────────────────────────────────
    # Telefone SEM separadores (ex: 11987654321)
    # ─────────────────────────────────────────────
    # Só é ocultado quando há contexto de telefone nos 600 caracteres anteriores
    # (ex: "DDD + Telefone:" na mensagem de boas-vindas). Aceita 10 ou 11 dígitos
    # (DDD + número) isolados: códigos de barras (13/14) e protocolos nunca casam.
    TEL_SEM_SEPARADOR: Pattern = re.compile(r'(?<![\d.,/-])[1-9][1-9]9?\d{8}(?!\d|[.,-]\d)')
    CONTEXTO_TELEFONE: Pattern = re.compile(
        r'telefone|\bfone\b|celular|whatsapp|\bzap\b|\bwpp\b|\bddd\b|contato', re.IGNORECASE
    )
    JANELA_CONTEXTO_TELEFONE = 600

    @classmethod
    def _sanitizar_telefone_com_contexto(cls, texto: str) -> str:
        def _sub(m):
            inicio = max(0, m.start() - cls.JANELA_CONTEXTO_TELEFONE)
            if cls.CONTEXTO_TELEFONE.search(m.string[inicio:m.start()]):
                return '[TELEFONE_OCULTO]'
            return m.group()
        return cls.TEL_SEM_SEPARADOR.sub(_sub, texto)

    @classmethod
    def _contem_acesso_remoto(cls, texto: str) -> bool:
        return cls._sanitizar_acesso_remoto(texto) != texto

    PATTERNS: Dict[str, Pattern] = {
        # Padrão de telefone específico para Brasil.
        # Lookarounds: não casa dentro de números maiores (ex: código de barras)
        'telefone': re.compile(r'(?<!\d)\(?\d{2}\)?[\s.-]9?\d{4}[\s.-]?\d{4}(?!\d)'),
        # CPF: validado pelos dígitos verificadores; não casa dentro de números maiores
        'cpf': re.compile(r'(?<!\d)(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?!\d)'),
        # CNPJ: validado pelos dígitos verificadores; sem formatação só com a palavra "cnpj" antes
        'cnpj': re.compile(r'(?<!\d)(?:\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}|\d{14})(?!\d)'),
        'email': re.compile(r'\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b'),
        'ip': re.compile(r'\b(?:\d{1,3}\.){3}\d{1,3}\b'),
        'senha': re.compile(r'senha\s*[:=]?\s*\S+', re.IGNORECASE),
        'teamviewer': re.compile(r'teamviewer.*?\d{4,}', re.IGNORECASE),
        'anydesk': re.compile(r'anydesk.*?\d{6,}', re.IGNORECASE),
        'token': re.compile(r'token\s*[:=]?\s*[A-Za-z0-9_\-\.]+', re.IGNORECASE),
        'api_key': re.compile(r'api[_-]?key\s*[:=]?\s*[A-Za-z0-9_\-\.]+', re.IGNORECASE),
    }
    
    # Substituições correspondentes
    REPLACEMENTS: Dict[str, str] = {
        'telefone': '[TELEFONE_OCULTO]',
        'cpf': '[CPF_OCULTO]',
        'cnpj': '[CNPJ_OCULTO]',
        'email': '[EMAIL_OCULTO]',
        'ip': '[IP_OCULTO]',
        'senha': '[SENHA_OCULTA]',
        'teamviewer': '[ACESSO_REMOTO_OCULTO]',
        'anydesk': '[ACESSO_REMOTO_OCULTO]',
        'token': '[TOKEN_OCULTO]',
        'api_key': '[API_KEY_OCULTA]',
    }
    
    @classmethod
    def sanitize(cls, texto: str) -> str:
        """
        Remove dados sensíveis do texto
        
        IMPORTANTE: Para CPF, apenas sanitiza se passar na validação oficial
        Isso evita falsos positivos (códigos de produto com 11 dígitos)
        
        Args:
            texto: Texto original a ser sanitizado
            
        Returns:
            Texto com dados sensíveis substituídos
        """
        # Acesso remoto primeiro: links de sessão e IDs de 9 dígitos
        texto_limpo = cls._sanitizar_acesso_remoto(texto)
        texto_limpo = cls._sanitizar_telefone_com_contexto(texto_limpo)
        
        for tipo, pattern in cls.PATTERNS.items():
            substituicao = cls.REPLACEMENTS[tipo]
            
            if tipo == 'cpf':
                # Só substitui se passar na validação oficial do CPF
                texto_limpo = pattern.sub(
                    lambda m: substituicao if cls._eh_cpf_valido(m.group()) else m.group(),
                    texto_limpo
                )
            elif tipo == 'cnpj':
                def _cnpj(m, subst=substituicao):
                    formatado = '/' in m.group()
                    contexto = m.string[max(0, m.start() - 25):m.start()].lower()
                    if cls._eh_cnpj_valido(m.group()) and (formatado or 'cnpj' in contexto):
                        return subst
                    return m.group()
                texto_limpo = pattern.sub(_cnpj, texto_limpo)
            else:
                # Para outros padrões: substitui normalmente
                texto_limpo = pattern.sub(substituicao, texto_limpo)
        
        return texto_limpo
    
    @classmethod
    def contains_sensitive_data(cls, texto: str) -> bool:
        """
        Verifica se texto contém dados sensíveis
        
        Args:
            texto: Texto a verificar
            
        Returns:
            True se contém dados sensíveis
        """
        if cls._contem_acesso_remoto(texto):
            return True
        # Compara com o resultado da sanitização (cpf/cnpj dependem de validação)
        return cls.sanitize(texto) != texto