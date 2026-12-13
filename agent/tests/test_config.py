from arena_agent.config import AgentConfig, ConfigStore, normalize_server_url, websocket_url


def test_normalize_server_url():
    assert normalize_server_url("192.168.1.10:17001/") == "http://192.168.1.10:17001"
    assert normalize_server_url("https://arena.local:17001/") == "https://arena.local:17001"


def test_websocket_url_quotes_key():
    url = websocket_url("http://192.168.1.10:17001", "a b&c")
    assert url == "ws://192.168.1.10:17001/agent?key=a%20b%26c"


def test_config_store_roundtrip(tmp_path):
    store = ConfigStore(tmp_path)
    cfg = AgentConfig(name="PC-01", server_url="http://10.0.0.2:17001", key="secret", first_run_done=True)
    store.save(cfg)
    loaded = store.load()
    assert loaded is not None
    assert loaded.name == "PC-01"
    assert loaded.server_url == "http://10.0.0.2:17001"
    assert loaded.key == "secret"
    assert loaded.first_run_done is True


def test_bootstrap_is_used(tmp_path):
    store = ConfigStore(tmp_path)
    store.bootstrap_path.write_text('{"server":"10.0.0.5:17001","key":"k","name":"GAME-1"}', encoding="utf-8")
    cfg = store.ensure()
    assert cfg.server_url == "http://10.0.0.5:17001"
    assert cfg.key == "k"
    assert cfg.name == "GAME-1"


def test_bootstrap_with_powershell_bom(tmp_path):
    store = ConfigStore(tmp_path)
    store.bootstrap_path.write_text(
        '{"server":"10.0.0.6:17001","key":"bom-key","name":"GAME-2","first_run_done":false}',
        encoding="utf-8-sig",
    )
    cfg = store.ensure()
    assert cfg.server_url == "http://10.0.0.6:17001"
    assert cfg.key == "bom-key"
    assert cfg.name == "GAME-2"
    assert cfg.first_run_done is False
