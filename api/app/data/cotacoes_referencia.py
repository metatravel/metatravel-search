"""
Cotações de REFERÊNCIA em R$ por 1.000 milhas.

Usadas somente pelo cron para semear programas ativos que ainda não têm
nenhuma cotação. Nunca sobrescrevem valor definido no painel admin.
Valores originais do cron.py (abril/2026), não conferidos com o mercado.
"""
from decimal import Decimal

COTACOES_REFERENCIA: dict[str, Decimal] = {
    "smiles": Decimal("16.00"),
    "azul": Decimal("15.00"),
    "latam_pass": Decimal("25.00"),
    "aadvantage": Decimal("48.00"),
    "aeroplan": Decimal("45.00"),
    "alaska": Decimal("45.00"),
    "avios_british": Decimal("58.00"),
    "avios_iberia": Decimal("56.00"),
    "avios_qatar": Decimal("56.00"),
    "emirates": Decimal("55.00"),
    "etihad": Decimal("52.00"),
    "finnair_plus": Decimal("52.00"),
    "flying_blue": Decimal("50.00"),
    "lufthansa": Decimal("55.00"),
    "qantas": Decimal("50.00"),
    "singapore": Decimal("65.00"),
    "tap": Decimal("40.00"),
    "turkish": Decimal("45.00"),
    "united": Decimal("48.00"),
    "delta": Decimal("45.00"),
    "virgin_atlantic": Decimal("48.00"),
}
