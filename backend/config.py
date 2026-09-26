import os
from pathlib import Path

from dotenv import dotenv_values

ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


def get_travelpayouts_token() -> str:
    return _get_token("TRAVELPAYOUTS_TOKEN")


def get_duffel_token() -> str:
    return _get_token("DUFFEL_ACCESS_TOKEN")


def get_openai_key() -> str:
    return _get_token("OPENAI_API_KEY")


def _get_token(name: str) -> str:
    # Check presence, not truthiness: even an empty shell value takes precedence.
    if name in os.environ:
        return os.environ[name].strip()

    # Read on demand so a file created after import is also picked up. UTF-8-SIG
    # accepts ordinary UTF-8 and strips an optional editor-added byte-order mark.
    # Do not copy file values into os.environ and mistake them for shell values.
    values = dotenv_values(ENV_FILE, encoding="utf-8-sig")
    return (values.get(name) or "").strip()
