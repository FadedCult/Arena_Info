import { useEffect, useMemo, useState } from "react";
import {
  api,
  fetchSettings,
  mapSmartShellHost,
  resolveApiBase,
  updateSettings,
} from "../lib/api";
import { formatDateTime } from "../lib/format";
import type { ArenaState, SettingsResponse, SmartShellHost } from "../lib/types";

type Tab = "general" | "smartshell" | "agent";

function copyText(value: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const area = document.createElement("textarea");
  area.value = value;
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
  return Promise.resolve();
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`status-pill ${ok ? "ok" : "off"}`}>{label}</span>;
}

function GeneralSettings({
  settings,
  onSaved,
  onToast,
}: {
  settings: SettingsResponse;
  onSaved: () => void;
  onToast: (message: string, tone?: "info" | "error") => void;
}) {
  const [port, setPort] = useState(settings.server.port);
  const [interval, setIntervalValue] = useState(settings.server.telemetryIntervalSec);
  const [allowLan, setAllowLan] = useState(settings.server.allowLanAdmin);
  const [rustdeskPath, setRustdeskPath] = useState(settings.rustdesk?.path || "");
  const [rustdeskArgs, setRustdeskArgs] = useState(settings.rustdesk?.args || "--connect {id}");
  const [busy, setBusy] = useState(false);

  useEffect(() => setPort(settings.server.port), [settings.server.port]);
  useEffect(() => setIntervalValue(settings.server.telemetryIntervalSec), [settings.server.telemetryIntervalSec]);
  useEffect(() => setAllowLan(settings.server.allowLanAdmin), [settings.server.allowLanAdmin]);
  useEffect(() => setRustdeskPath(settings.rustdesk?.path || ""), [settings.rustdesk?.path]);
  useEffect(() => setRustdeskArgs(settings.rustdesk?.args || "--connect {id}"), [settings.rustdesk?.args]);

  const save = async () => {
    setBusy(true);
    try {
      await updateSettings({
        server: { port, telemetryIntervalSec: interval, allowLanAdmin: allowLan },
        rustdesk: { path: rustdeskPath, args: rustdeskArgs },
      });
      onToast("Настройки сохранены. Новый порт применится после перезапуска приложения.");
      onSaved();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось сохранить настройки", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-section">
      <div className="section-heading">
        <h2>Общие настройки</h2>
        <p>Сетевые параметры локальной системы мониторинга и управления.</p>
      </div>
      <div className="form-grid">
        <label className="field">
          <span>Порт сервера</span>
          <input type="number" min={10001} max={65535} value={port} onChange={(event) => setPort(Number(event.target.value))} />
          <small>По умолчанию 17001. Порты ниже 10000 и популярные 8000/8080 не используются.</small>
        </label>
        <label className="field">
          <span>Интервал телеметрии, сек</span>
          <input type="number" min={1} max={60} value={interval} onChange={(event) => setIntervalValue(Number(event.target.value))} />
          <small>Как часто агенты отправляют метрики.</small>
        </label>
        <label className="field checkbox-field">
          <input type="checkbox" checked={allowLan} onChange={(event) => setAllowLan(event.target.checked)} />
          <span>Разрешить админский API с других компьютеров локальной сети</span>
          <small>По умолчанию API доступен только с этого компьютера. Агенты подключаются всегда.</small>
        </label>
        <label className="field">
          <span>Путь к rustdesk.exe</span>
          <input value={rustdeskPath} onChange={(event) => setRustdeskPath(event.target.value)} />
          <small>Например: C:\Program Files\RustDesk\rustdesk.exe</small>
        </label>
        <label className="field">
          <span>Аргументы запуска RustDesk</span>
          <input value={rustdeskArgs} onChange={(event) => setRustdeskArgs(event.target.value)} />
          <small>{"Шаблон: --connect {id}. {id} заменяется на RustDesk ID компьютера."}</small>
        </label>
      </div>
      <div className="settings-actions">
        <button className="button ghost" type="button" onClick={() => copyText(`${settings.install.baseUrl}/extension/arena-smartshell.user.js`)}>
          Скопировать ссылку на расширение
        </button>
      </div>
      <div className="settings-actions">
        <button className="button accent" type="button" onClick={save} disabled={busy}>
          {busy ? "Сохранение…" : "Сохранить"}
        </button>
      </div>
    </div>
  );
}

function SmartShellSettings({
  state,
  settings,
  onSaved,
  onToast,
}: {
  state: ArenaState;
  settings: SettingsResponse;
  onSaved: () => void;
  onToast: (message: string, tone?: "info" | "error") => void;
}) {
  const status = state.smartshell;
  const [phone, setPhone] = useState(settings.smartshell.phone || status.phone || "");
  const [password, setPassword] = useState("");
  const [clubId, setClubId] = useState(settings.smartshell.clubId ?? status.clubId ?? "");
  const [enabled, setEnabled] = useState(settings.smartshell.enabled);
  const [endpoint, setEndpoint] = useState(settings.smartshell.endpoint);
  const [syncInterval, setSyncInterval] = useState(settings.smartshell.syncIntervalSec);
  const [busy, setBusy] = useState("");
  const [testResult, setTestResult] = useState<{ club?: unknown; hostsCount?: number } | null>(null);
  const [hosts, setHosts] = useState<SmartShellHost[]>([]);
  const [hostsUpdatedAt, setHostsUpdatedAt] = useState<string | null>(null);

  useEffect(() => setEnabled(settings.smartshell.enabled), [settings.smartshell.enabled]);
  useEffect(() => setEndpoint(settings.smartshell.endpoint), [settings.smartshell.endpoint]);
  useEffect(() => setSyncInterval(settings.smartshell.syncIntervalSec), [settings.smartshell.syncIntervalSec]);

  useEffect(() => {
    if (!enabled) return;
    api<{ hosts: SmartShellHost[]; updatedAt: string | null }>("/api/smartshell/hosts")
      .then((result) => {
        setHosts(result.hosts || []);
        setHostsUpdatedAt(result.updatedAt);
      })
      .catch(() => undefined);
  }, [enabled, status.lastSyncAt, status.hostCount]);

  const save = async (nextEnabled = enabled) => {
    setBusy("save");
    try {
      await api("/api/smartshell/config", {
        method: "POST",
        body: JSON.stringify({
          phone,
          password: password || undefined,
          clubId: clubId === "" ? null : Number(clubId),
          enabled: nextEnabled,
          endpoint,
          syncIntervalSec: syncInterval,
        }),
      });
      setPassword("");
      onToast(nextEnabled ? "SmartShell сохранён" : "SmartShell отключён");
      onSaved();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось сохранить SmartShell", "error");
    } finally {
      setBusy("");
    }
  };

  const test = async () => {
    setBusy("test");
    setTestResult(null);
    try {
      const result = await api<{ ok: boolean; club?: unknown; hostsCount?: number; error?: string }>("/api/smartshell/test", {
        method: "POST",
        body: JSON.stringify({ phone, password: password || undefined, clubId: clubId === "" ? null : Number(clubId) }),
      });
      if (!result.ok) throw new Error(result.error || "Проверка не удалась");
      setTestResult(result);
      onToast(`Подключение успешно. Хостов: ${result.hostsCount ?? 0}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "SmartShell недоступен", "error");
    } finally {
      setBusy("");
    }
  };

  const disable = async () => {
    setBusy("disable");
    try {
      await api("/api/smartshell/disable", { method: "POST", body: "{}" });
      setEnabled(false);
      onToast("Интеграция SmartShell отключена");
      onSaved();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось отключить", "error");
    } finally {
      setBusy("");
    }
  };

  const sync = async () => {
    setBusy("sync");
    try {
      await api("/api/smartshell/sync", { method: "POST", body: "{}" });
      onToast("Синхронизация SmartShell запущена");
      onSaved();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "SmartShell недоступен", "error");
    } finally {
      setBusy("");
    }
  };

  const club = status.club;
  const mappingComputers = useMemo(() => state.computers, [state.computers]);

  return (
    <div className="settings-section">
      <div className="section-heading">
        <h2>SmartShell</h2>
        <p>Необязательная интеграция с API SmartShell. Локальный мониторинг работает независимо от неё.</p>
      </div>

      <div className={`smartshell-status ${status.enabled ? "enabled" : "disabled"}`}>
        <div className="status-row">
          <StatusPill ok={status.enabled} label={status.enabled ? "Включено" : "Отключено"} />
          <StatusPill ok={status.configured} label={status.configured ? "Данные сохранены" : "Нет данных"} />
          <StatusPill ok={status.authorized} label={status.authorized ? "Авторизовано" : "Нет авторизации"} />
          {status.workerRunning ? <StatusPill ok label="Сервис работает" /> : <StatusPill ok={false} label="Сервис остановлен" />}
          {status.stale ? <span className="status-pill warn">Данные устарели</span> : null}
        </div>
        <div className="status-grid">
          <div><span>Клуб</span><strong>{club?.name || "—"}</strong></div>
          <div><span>Club ID</span><strong>{status.clubId || settings.smartshell.clubId || "—"}</strong></div>
          <div><span>Хостов</span><strong>{status.hostCount ?? 0}</strong></div>
          <div><span>Последняя синхронизация</span><strong>{formatDateTime(status.lastSyncAt)}</strong></div>
          <div><span>Адрес API</span><strong className="mono small">{status.endpoint}</strong></div>
          <div><span>Телефон</span><strong>{status.phone || phone || "—"}</strong></div>
        </div>
        {status.lastError ? <div className="form-error">SmartShell: {status.lastError}</div> : null}
        <p className="muted-note">Токены и пароль хранятся в защищённом хранилище ОС и никогда не передаются игровым агентам.</p>
      </div>

      <div className="form-grid">
        <label className="field">
          <span>Номер телефона</span>
          <input value={phone} placeholder="Номер телефона" onChange={(event) => setPhone(event.target.value)} autoComplete="username" />
        </label>
        <label className="field">
          <span>Пароль</span>
          <input
            type="password"
            value={password}
            placeholder={status.configured ? "Сохранён — оставьте пустым, чтобы не менять" : "Пароль аккаунта"}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
          />
        </label>
        <label className="field">
          <span>Club ID</span>
          <input value={clubId} placeholder="ID клуба" onChange={(event) => setClubId(event.target.value)} />
        </label>
        <label className="field">
          <span>Интервал синхронизации, сек</span>
          <input type="number" min={60} max={3600} value={syncInterval} onChange={(event) => setSyncInterval(Number(event.target.value))} />
        </label>
        <label className="field wide">
          <span>GraphQL endpoint</span>
          <input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} spellCheck={false} />
          <small>Официальный адрес: https://billing.smartshell.gg/api/graphql. Меняйте только при необходимости.</small>
        </label>
        <label className="field checkbox-field">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          <span>Включить интеграцию SmartShell</span>
          <small>При отключении локальные компьютеры, агенты и удалённое управление продолжают работать.</small>
        </label>
      </div>

      <div className="settings-actions">
        <button className="button accent" type="button" onClick={() => save(enabled)} disabled={Boolean(busy)}>
          {busy === "save" ? "Сохранение…" : enabled ? "Сохранить и подключить" : "Сохранить"}
        </button>
        <button className="button ghost" type="button" onClick={test} disabled={Boolean(busy)}>
          {busy === "test" ? "Проверка…" : "Проверить подключение"}
        </button>
        <button className="button ghost" type="button" onClick={sync} disabled={Boolean(busy) || !status.enabled}>
          {busy === "sync" ? "Синхронизация…" : "Синхронизировать сейчас"}
        </button>
        <button className="button danger" type="button" onClick={disable} disabled={Boolean(busy) || !status.enabled}>
          Отключить интеграцию
        </button>
      </div>

      {testResult ? (
        <div className="test-result">
          <strong>Проверка успешна</strong>
          <span>Хостов в клубе: {testResult.hostsCount ?? 0}</span>
        </div>
      ) : null}

      <div className="mapping-block">
        <div className="section-heading compact">
          <h3>Сопоставление компьютеров</h3>
          <p>Свяжите локальные агенты с хостами SmartShell. Аппаратные метрики всегда берутся только у агента.</p>
        </div>
        {hosts.length === 0 ? (
          <p className="muted-note">Хосты SmartShell появятся после успешной синхронизации.</p>
        ) : (
          <div className="mapping-table">
            <div className="mapping-head">
              <span>Локальный компьютер</span>
              <span>Хост SmartShell</span>
              <span>Статус</span>
            </div>
            {mappingComputers.map((pc) => {
              const mapped = hosts.find((host) => Number(host.id) === Number(pc.smartShellHostId));
              return (
                <div className="mapping-row" key={pc.id}>
                  <span className="mapping-name">{pc.name}<small>{pc.ip || "—"}</small></span>
                  <select
                    value={pc.smartShellHostId ?? ""}
                    onChange={async (event) => {
                      const value = event.target.value ? Number(event.target.value) : null;
                      try {
                        await mapSmartShellHost(pc.id, value);
                        onToast(value ? "Хост SmartShell сопоставлен" : "Сопоставление снято");
                        onSaved();
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : "Не удалось сопоставить", "error");
                      }
                    }}
                  >
                    <option value="">Не сопоставлен</option>
                    {hosts.map((host) => (
                      <option key={host.id} value={host.id}>
                        #{host.id} {host.alias || ""} {host.online ? "· онлайн" : "· офлайн"}
                      </option>
                    ))}
                  </select>
                  <span className={mapped ? "mapping-status ok" : "mapping-status"}>
                    {mapped ? `${mapped.alias || `#${mapped.id}`} · ${mapped.online ? "онлайн" : "офлайн"}` : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {hostsUpdatedAt ? <p className="muted-note">Данные SmartShell от {formatDateTime(hostsUpdatedAt)}</p> : null}
      </div>
    </div>
  );
}

function AgentSettings({
  settings,
  onToast,
  onSaved,
}: {
  settings: SettingsResponse;
  onToast: (message: string, tone?: "info" | "error") => void;
  onSaved: () => void;
}) {
  const [apiBase, setApiBase] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    resolveApiBase().then(setApiBase).catch(() => setApiBase(""));
  }, []);

  const copy = async (value: string, label: string) => {
    try {
      await copyText(value);
      onToast(`${label} скопирован`);
    } catch {
      onToast("Не удалось скопировать", "error");
    }
  };

  const rotate = async () => {
    if (!window.confirm("Сгенерировать новый ключ? Уже установленные агенты перестанут подключаться, пока не получат новый ключ.")) return;
    setBusy(true);
    try {
      await api("/api/settings/rotate-agent-key", { method: "POST", body: "{}" });
      onToast("Новый ключ агентов сгенерирован");
      onSaved();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось обновить ключ", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-section">
      <div className="section-heading">
        <h2>Установка агента</h2>
        <p>Одна команда для игрового компьютера: скачивание, установка и автозапуск с правами администратора.</p>
      </div>

      <div className="install-card">
        <div className="install-row">
          <span>Адрес сервера</span>
          <code>{settings.install.baseUrl}</code>
        </div>
        <div className="install-row">
          <span>Порт</span>
          <code>{settings.server.port}</code>
        </div>
        <div className="install-row">
          <span>Ключ агентов</span>
          <code className="key-code">{settings.server.agentKey}</code>
          <button className="button ghost small" type="button" onClick={() => copy(settings.server.agentKey, "Ключ")}>Копировать</button>
        </div>
        <div className="install-row">
          <span>Пакет агента</span>
          <a className="button ghost small" href={`${apiBase}/install/agent.zip`}>Скачать agent.zip</a>
          {settings.install.exeAvailable ? (
            <a className="button ghost small" href={`${apiBase}/install/agent.exe`}>ArenaAgent.exe</a>
          ) : (
            <span className="muted-note">ArenaAgent.exe ещё не собран</span>
          )}
        </div>
      </div>

      <div className="command-block">
        <div className="command-head">
          <span>Команда установки для PowerShell (от имени администратора)</span>
          <button className="button accent small" type="button" onClick={() => copy(settings.install.command, "Команда")}>Копировать</button>
        </div>
        <pre>{settings.install.command}</pre>
      </div>

      <div className="settings-actions">
        <button className="button danger" type="button" onClick={rotate} disabled={busy}>
          {busy ? "Генерация…" : "Сгенерировать новый ключ"}
        </button>
      </div>

      <div className="instruction-grid">
        <div>
          <strong>1. Соберите агент</strong>
          <p>На Windows выполните <code>agent\build.ps1</code>. Появится <code>ArenaAgent.exe</code>, который сервер раздаст по сети.</p>
        </div>
        <div>
          <strong>2. Запустите команду</strong>
          <p>Вставьте команду в PowerShell игрового компьютера. Скрипт скачает файлы, создаст задачу автозапуска и запустит агент.</p>
        </div>
        <div>
          <strong>3. Проверьте имя</strong>
          <p>При первом запуске агент покажет окно с определёнными параметрами компьютера. Имя можно изменить.</p>
        </div>
        <div>
          <strong>Локальная сеть</strong>
          <p>Внешние серверы не используются. Связь идёт напрямую по LAN. SmartShell — отдельный необязательный модуль.</p>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage({
  state,
  onToast,
  onSaved,
}: {
  state: ArenaState;
  onToast: (message: string, tone?: "info" | "error") => void;
  onSaved: () => void;
}) {
  const [tab, setTab] = useState<Tab>("general");
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState("");

  const load = () => {
    fetchSettings()
      .then((result) => {
        setSettings(result);
        setError("");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Не удалось загрузить настройки"));
  };

  useEffect(load, []);

  return (
    <section className="dashboard page settings-page">
      <header className="page-header">
        <div>
          <h1>Настройки</h1>
          <p>Локальная сеть, агенты и дополнительная интеграция SmartShell</p>
        </div>
      </header>

      <div className="settings-tabs">
        <button className={tab === "general" ? "active" : ""} type="button" onClick={() => setTab("general")}>Общие</button>
        <button className={tab === "smartshell" ? "active" : ""} type="button" onClick={() => setTab("smartshell")}>SmartShell</button>
        <button className={tab === "agent" ? "active" : ""} type="button" onClick={() => setTab("agent")}>Агенты</button>
      </div>

      {error ? <div className="form-error">{error}</div> : null}
      {!settings ? <div className="settings-loading">Загрузка настроек…</div> : null}
      {settings && tab === "general" ? (
        <GeneralSettings settings={settings} onSaved={() => { load(); onSaved(); }} onToast={onToast} />
      ) : null}
      {settings && tab === "smartshell" ? (
        <SmartShellSettings state={state} settings={settings} onSaved={() => { load(); onSaved(); }} onToast={onToast} />
      ) : null}
      {settings && tab === "agent" ? (
        <AgentSettings settings={settings} onSaved={() => { load(); onSaved(); }} onToast={onToast} />
      ) : null}
    </section>
  );
}
