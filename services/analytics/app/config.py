from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "SupplySphere Analytics Service"
    app_version: str = "1.0.0"
    environment: str = "development"
    python_service_token: str = ""
    analytics_database_url: str = ""
    database_url: str = ""
    log_level: str = "INFO"

    @property
    def auth_enabled(self) -> bool:
        return bool(self.python_service_token)

    @property
    def connection_string(self) -> str:
        return self.analytics_database_url or self.database_url


@lru_cache
def get_settings() -> Settings:
    return Settings()
