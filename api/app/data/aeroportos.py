"""
Dataset IATA (airportsdata) carregado uma vez por instância e compartilhado
entre a busca de aeroportos e o explorar (fallback de cidade/país).
"""
from functools import lru_cache
from typing import Any

import airportsdata


@lru_cache(maxsize=1)
def dados_iata() -> dict[str, Any]:
    return airportsdata.load("IATA")
