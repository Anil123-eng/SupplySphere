from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "SupplySphere Planning Service"
    app_version: str = "1.0.0"
    environment: str = "development"
    python_service_token: str = ""
    log_level: str = "INFO"

    @property
    def auth_enabled(self) -> bool:
        return bool(self.python_service_token)


@lru_cache
def get_settings() -> Settings:
    return Settings()
