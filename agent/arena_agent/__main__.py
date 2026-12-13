from __future__ import annotations

import argparse
import asyncio
import logging
import os
import signal
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

from .client import AgentClient
from .config import ConfigStore


def build_logger(directory: Path):
    directory.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("arena-agent")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        handler = RotatingFileHandler(directory / "agent.log", maxBytes=2 * 1024 * 1024, backupCount=3, encoding="utf-8")
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logger.addHandler(handler)
        if sys.stdout is not None:
            stream = logging.StreamHandler(sys.stdout)
            stream.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
            logger.addHandler(stream)

    def log(level: str, message: str, meta=None):
        name = {"warn": "warning"}.get(level, level)
        getattr(logger, name if name in ("debug", "info", "warning", "error") else "info")(message)

    return logger, log


def parse_args():
    parser = argparse.ArgumentParser(description="Arena Info game-PC agent")
    parser.add_argument("--server", default="", help="Admin server URL, e.g. http://192.168.1.10:17001")
    parser.add_argument("--key", default="", help="Agent enrollment key from admin settings")
    parser.add_argument("--name", default="", help="Computer name shown in the admin app")
    parser.add_argument("--config-dir", default="", help="Override config directory")
    parser.add_argument("--setup", action="store_true", help="Show the first-run setup window")
    parser.add_argument("--headless", action="store_true", help="Never show UI; accept config and run")
    parser.add_argument("--once", action="store_true", help="Collect one metrics sample and print it")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    store = ConfigStore(Path(args.config_dir) if args.config_dir else None)
    logger, log = build_logger(store.directory)
    config = store.ensure(args.server, args.key, args.name)

    if args.once:
        from .metrics import MetricsCollector

        collector = MetricsCollector()
        if sys.stdout is not None:
            print(collector.collect())
        collector.close()
        return 0

    if args.setup or not config.first_run_done:
        if args.headless:
            config.first_run_done = True
            store.save(config)
        else:
            try:
                from .setup_ui import run_setup

                updated = run_setup(config)
            except Exception as exc:
                log("error", f"Не удалось открыть окно настройки: {exc}")
                if not config.key:
                    if sys.stderr:
                        print("Запустите агент с параметрами --server и --key или в интерактивном режиме.", file=sys.stderr)
                    return 2
                updated = config
                updated.first_run_done = True
                store.save(updated)
            if updated is None:
                log("info", "Настройка отменена")
                return 0
            config = store.save(updated)

    if not config.key:
        log("error", "Не задан ключ агента")
        if sys.stderr:
            print("Не задан ключ агента. Укажите --key или заполните окно настройки.", file=sys.stderr)
        return 2

    store.save(config)
    client = AgentClient(config, log)
    log("info", f"Агент {config.name} запущен, сервер {config.server_url}")

    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    main_task = loop.create_task(client.run_forever())

    def stop(*_):
        client.stop()
        main_task.cancel()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop)
        except (NotImplementedError, RuntimeError):
            signal.signal(sig, stop)

    try:
        loop.run_until_complete(main_task)
    except (asyncio.CancelledError, KeyboardInterrupt):
        pass
    finally:
        client.stop()
        try:
            loop.close()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
