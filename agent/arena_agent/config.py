from __future__ import annotations

import json
import os
import sys
import tempfile
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from urllib.parse import quote, urlparse, urlunparse


def default_config_dir() -> Path:
    override = os.environ.get("ARENA_AGENT_DIR")
    if override:
        return Path(override)
    if sys.platform.startswith("win"):
        program_data = Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "ArenaInfo" / "Agent"
        try:
            program_data.mkdir(parents=True, exist_ok=True)
            test = program_data / ".write-test"
            test.write_text("ok", encoding="utf-8")
            test.unlink(missing_ok=True)
            return program_data
        except OSError:
            base = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "ArenaInfo" / "Agent"
            return base
    return Path.home() / ".arena-info-agent"


def normalize_server_url(value: str) -> str:
    raw = (value or "").strip().rstrip("/")
    if not raw:
        return ""
    if "://" not in raw:
        raw = f"http://{raw}"
    parsed = urlparse(raw)
    scheme = "https" if parsed.scheme == "https" else "http"
    netloc = parsed.netloc or parsed.path
    return urlunparse((scheme, netloc, "", "", "", "")).rstrip("/")


def websocket_url(server_url: str, key: str) -> str:
    parsed = urlparse(normalize_server_url(server_url))
    scheme = "wss" if parsed.scheme == "https" else "ws"
    return f"{scheme}://{parsed.netloc}/agent?key={quote(key, safe='')}"


def normalize_session_port(value, default: int = 17011) -> int:
    try:
        return min(65535, max(10001, int(value or default)))
    except (TypeError, ValueError):
        return default


@dataclass
class AgentConfig:
    agent_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    name: str = ""
    server_url: str = "http://127.0.0.1:17001"
    key: str = ""
    first_run_done: bool = False
    telemetry_interval_sec: float = 2.0
    session_port: int = 17011
    version: str = "1.0.0"

    @property
    def ws_url(self) -> str:
        return websocket_url(self.server_url, self.key)

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> "AgentConfig":
        known = {f: data[f] for f in cls.__dataclass_fields__ if f in data}
        cfg = cls(**known)
        cfg.server_url = normalize_server_url(cfg.server_url)
        cfg.telemetry_interval_sec = max(1.0, float(cfg.telemetry_interval_sec or 2.0))
        cfg.session_port = normalize_session_port(cfg.session_port)
        return cfg


class ConfigStore:
    def __init__(self, directory: Path | None = None):
        self.directory = Path(directory) if directory else default_config_dir()
        self.directory.mkdir(parents=True, exist_ok=True)
        self.path = self.directory / "config.json"
        self.bootstrap_path = self.directory / "bootstrap.json"

    def load(self) -> AgentConfig | None:
        if not self.path.exists():
            return None
        try:
            return AgentConfig.from_dict(json.loads(self.path.read_text(encoding="utf-8-sig")))
        except (OSError, ValueError, TypeError):
            return None

    def load_bootstrap(self) -> dict:
        if not self.bootstrap_path.exists():
            return {}
        try:
            return json.loads(self.bootstrap_path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            return {}

    def save(self, config: AgentConfig) -> AgentConfig:
        self.directory.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix="config-", suffix=".json", dir=str(self.directory))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(config.to_dict(), handle, ensure_ascii=False, indent=2)
            os.replace(tmp, self.path)
            try:
                os.chmod(self.path, 0o600)
            except OSError:
                pass
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        return config

    def ensure(self, server: str = "", key: str = "", name: str = "") -> AgentConfig:
        cfg = self.load()
        bootstrap = self.load_bootstrap()
        if cfg is None:
            cfg = AgentConfig(
                server_url=normalize_server_url(server or bootstrap.get("server") or "http://127.0.0.1:17001"),
                key=key or bootstrap.get("key", ""),
                name=name or bootstrap.get("name", ""),
                first_run_done=bool(bootstrap.get("first_run_done", False)),
                session_port=normalize_session_port(bootstrap.get("session_port")),
            )
        else:
            if not server:
                server = bootstrap.get("server", "")
            if not key:
                key = bootstrap.get("key", "")
            if server:
                cfg.server_url = normalize_server_url(server)
            if key:
                cfg.key = key
            if name:
                cfg.name = name
            if bootstrap.get("session_port"):
                cfg.session_port = normalize_session_port(bootstrap["session_port"])
        if not cfg.name:
            cfg.name = os.environ.get("COMPUTERNAME") or (os.uname().nodename if hasattr(os, "uname") else "PC")
        return cfg
