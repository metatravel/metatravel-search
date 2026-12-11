from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Fontes de disponibilidade em milhas, em ordem de prioridade (ver app.adapters.registry)
    fontes_disponibilidade: str = "seats_aero"

    seats_aero_api_key: str = ""
    seats_aero_base_url: str = "https://seats.aero/partnerapi"
    app_debug: bool = False

    database_url: str = ""
    db_connect_timeout_s: float = 5.0
    db_command_timeout_s: float = 10.0

    supabase_url: str = ""
    supabase_jwt_secret: str = ""
    supabase_service_key: str = ""

    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""

    cron_secret: str = ""

    # UUIDs (Supabase auth.users.id) com acesso ao painel admin, separados por vírgula.
    # Vazio = ninguém é admin (fail closed). Alternativa: app_metadata.role = "admin" no Supabase.
    admin_user_ids: str = ""

    # Papéis (app_metadata.role) autorizados a cotar: /api/busca e /api/trips.
    # O projeto Supabase é compartilhado com o portal; só quem tem um destes
    # papéis usa o buscador. Admin sempre pode.
    roles_cotacao: str = "cotador,admin"

    duffel_api_key: str = ""

    # /api/explorar fica bloqueado (429) quando a última cota diária conhecida da
    # fonte (X-RateLimit-Remaining) estiver abaixo disto, para preservar as cotações.
    explorar_cota_minima: int = 100


settings = Settings()
