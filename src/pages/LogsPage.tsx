import { useEffect, useMemo, useState } from "react";
import { fetchLogDays, fetchLogs } from "../lib/api";
import { formatDay, formatTime, todayKey } from "../lib/format";
import type { LogEntry, LogsResponse } from "../lib/types";

const CATEGORY_LABELS: Record<string, string> = {
  admin: "Админ",
  agent: "Агент",
  smartshell: "SmartShell",
  system: "Система",
  api: "API",
};

const LEVEL_LABELS: Record<string, string> = {
  info: "Инфо",
  warn: "Внимание",
  error: "Ошибка",
  debug: "Отладка",
};

function levelClass(level: string) {
  if (level === "error") return "error";
  if (level === "warn") return "warn";
  if (level === "debug") return "debug";
  return "info";
}

export function LogsPage({ onToast }: { onToast: (message: string, tone?: "info" | "error") => void }) {
  const [date, setDate] = useState(todayKey());
  const [days, setDays] = useState<string[]>([]);
  const [level, setLevel] = useState("");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<LogsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchLogDays()
      .then((result) => {
        setDays(result.days);
        if (!result.days.includes(date)) setDate(result.today);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const result = await fetchLogs({ date, level, category, search, limit: 500 });
        if (!cancelled) setData(result);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Не удалось загрузить логи");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [date, level, category, search]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      fetchLogs({ date, level, category, search, limit: 500 })
        .then(setData)
        .catch(() => undefined);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [date, level, category, search]);

  const total = useMemo(() => data?.total ?? 0, [data]);

  const openComputer = (entry: LogEntry) => {
    if (entry.computerId) onToast(`Компьютер: ${entry.computerName || entry.computerId}`);
  };

  return (
    <section className="dashboard page">
      <header className="page-header">
        <div>
          <h1>Логи</h1>
          <p>Все взаимодействия администратора с компьютерами</p>
        </div>
        <span className="page-counter">{total} записей</span>
      </header>

      <div className="logs-toolbar">
        <label className="field inline">
          <span>День</span>
          <input type="date" value={date} max={todayKey()} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className="field inline">
          <span>Уровень</span>
          <select value={level} onChange={(event) => setLevel(event.target.value)}>
            <option value="">Все</option>
            <option value="info">Инфо</option>
            <option value="warn">Внимание</option>
            <option value="error">Ошибка</option>
          </select>
        </label>
        <label className="field inline">
          <span>Категория</span>
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">Все</option>
            {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="field inline grow">
          <span>Поиск</span>
          <input value={search} placeholder="Компьютер, действие, сообщение" onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>

      <div className="day-chips">
        {(days.length ? days : [todayKey()]).slice(0, 14).map((day) => (
          <button key={day} className={`day-chip ${date === day ? "active" : ""}`} type="button" onClick={() => setDate(day)}>
            {formatDay(day)}
          </button>
        ))}
      </div>

      {error ? <div className="form-error">{error}</div> : null}

      <div className="logs-table-wrap">
        <table className="logs-table">
          <thead>
            <tr>
              <th>Время</th>
              <th>Уровень</th>
              <th>Категория</th>
              <th>Компьютер</th>
              <th>Событие</th>
              <th>Сообщение</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {loading && !data ? (
              <tr><td colSpan={7} className="table-empty">Загрузка…</td></tr>
            ) : null}
            {data?.items.length === 0 ? (
              <tr><td colSpan={7} className="table-empty">За этот день записей нет</td></tr>
            ) : null}
            {data?.items.map((entry) => (
              <tr key={entry.id} onClick={() => openComputer(entry)} className={entry.computerId ? "clickable" : ""}>
                <td className="mono">{formatTime(entry.ts)}</td>
                <td><span className={`level-badge ${levelClass(entry.level)}`}>{LEVEL_LABELS[entry.level] || entry.level}</span></td>
                <td>{CATEGORY_LABELS[entry.category] || entry.category}</td>
                <td>{entry.computerName || "—"}</td>
                <td className="mono">{entry.action}</td>
                <td className="log-message">{entry.message}</td>
                <td className="mono">{String((entry.meta as Record<string, unknown> | null)?.ip || "—")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
