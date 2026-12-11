"""
Validação compartilhada de código IATA (BuscaRequest, ExplorarRequest).
"""
from typing import Annotated

from pydantic import BeforeValidator


def normalizar_iata(v: object) -> str:
    """
    Aceita só texto de 3 letras A–Z (após strip e maiúsculas). Levanta
    ValueError, que o Pydantic converte em 422.
    """
    if not isinstance(v, str):
        raise ValueError("código IATA deve ser texto de 3 letras")
    v = v.strip().upper()
    if len(v) != 3 or not v.isascii() or not v.isalpha():
        raise ValueError("código IATA deve ter 3 letras de A a Z")
    return v


# Tipo para itens de lista (ex.: list[CodigoIATA]).
CodigoIATA = Annotated[str, BeforeValidator(normalizar_iata)]
