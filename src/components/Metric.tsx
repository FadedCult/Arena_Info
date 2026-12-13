import { icons } from "../lib/assets";
import { formatNumber } from "../lib/format";

export type Tone = "green" | "red" | "orange";

function Bar({ value }: { value: number }) {
  return (
    <span className="bar" aria-hidden="true">
      <span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </span>
  );
}

export function Metric({
  icon,
  label,
  value,
  tone,
  temp,
  pct,
  power,
}: {
  icon: string;
  label: string;
  value?: string;
  tone?: Tone;
  temp?: number;
  pct?: number;
  power?: number;
}) {
  return (
    <div className={`metric ${pct !== undefined ? "load" : "value"}`}>
      <img className="m-icon" src={icon} alt="" />
      <span className="m-label">{label}</span>
      {pct !== undefined ? (
        <>
          <b className="m-temp">{temp !== undefined && temp > 0 ? `${formatNumber(temp, 0)}°` : "—"}</b>
          {power !== undefined && power > 0 ? <b className="m-power">{formatNumber(power, 0)} Вт</b> : null}
          <Bar value={pct} />
        </>
      ) : (
        <b className={`m-val ${tone || ""}`}>{value ?? "—"}</b>
      )}
    </div>
  );
}

export function NetMetric({
  icon = icons.networkSmall,
  down,
  up,
  arrowUp = icons.arrowUp,
  arrowDown = icons.arrowDown,
}: {
  icon?: string;
  down: number;
  up: number;
  arrowUp?: string;
  arrowDown?: string;
}) {
  return (
    <div className="metric net">
      <img className="m-icon" src={icon} alt="" />
      <span className="m-label">Сеть</span>
      <span className="net-value up">
        <img src={arrowUp} alt="Выгрузка" />
        <b>{formatNumber(up, 2)}</b>
        <small>Mbit/s</small>
      </span>
      <span className="net-value down">
        <img src={arrowDown} alt="Загрузка" />
        <b>{formatNumber(down, 2)}</b>
        <small>Mbit/s</small>
      </span>
    </div>
  );
}
