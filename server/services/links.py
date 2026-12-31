"""
Confere os links do resumo contra o chat original.

A IA às vezes escreve um link que ninguém enviou (por exemplo, copiando o exemplo do prompt
ou inventando o caminho de um artigo). Um link errado no ticket é pior que nenhum link, então
todo link do resumo que NÃO aparece no chat é removido.
"""

import logging
import re
from typing import Set

logger = logging.getLogger(__name__)

_URL = re.compile(r'https?://[^\s<>"\'\)\]]+', re.IGNORECASE)
_PONTUACAO_FINAL = '.,;:!?)]}>"\'*'


def _limpar(url: str) -> str:
    """Tira pontuação colada no fim da URL (fim de frase, negrito em markdown)."""
    return url.rstrip(_PONTUACAO_FINAL)


def _canonica(url: str) -> str:
    """Forma usada na comparação: sem pontuação final, sem parâmetros (?...), sem # e sem barra final."""
    u = _limpar(url).split('?')[0].split('#')[0]
    return u.rstrip('/').lower()


def links_do_texto(texto: str) -> Set[str]:
    return {_canonica(m.group(0)) for m in _URL.finditer(texto or '')}


def remover_links_que_nao_estao_no_chat(resumo: str, chat: str) -> str:
    """
    Remove do resumo os links que não foram escritos no chat.
    Links que estão no chat (com ou sem os parâmetros depois do "?") ficam como a IA escreveu.
    """
    if not resumo or 'http' not in resumo.lower():
        return resumo
    permitidos = links_do_texto(chat)
    removidos = []
    linhas = []

    for linha in resumo.split('\n'):
        tirou = []

        def trocar(m):
            if _canonica(m.group(0)) in permitidos:
                return m.group(0)
            tirou.append(_limpar(m.group(0)))
            return ''

        nova = _URL.sub(trocar, linha)
        if tirou:
            removidos.extend(tirou)
            # Arruma o que sobrou: "...conforme o artigo:" no fim da linha, espaços duplos
            nova = re.sub(r'\s*[:\-–]\s*$', '', nova.rstrip())
            nova = re.sub(r'[ \t]{2,}', ' ', nova).rstrip()
            if nova.strip() in ('', '*', '-'):
                continue  # a linha só tinha o link
        linhas.append(nova)

    if not removidos:
        return resumo
    logger.warning(f"🔗 {len(removidos)} link(s) do resumo não estavam no chat e foram removidos")
    return '\n'.join(linhas)
