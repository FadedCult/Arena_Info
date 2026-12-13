import { icons, pcImage } from "../lib/assets";
import type { Pc } from "../lib/types";
import { Metric, NetMetric } from "./Metric";

export function ControlPanel({
  pc,
  onClose,
  onRemote,
  onFiles,
  onPower,
}: {
  pc: Pc;
  onClose: () => void;
  onRemote: () => void;
  onFiles: () => void;
  onPower: (action: "reboot" | "shutdown") => void;
}) {
  return (
    <aside className="control-panel">
      <header>
        <img src={pc.online ? icons.online : icons.offline} alt="" />
        <strong>{pc.name}</strong>
        {pc.powerTotal ? <span className="pc-power">{Math.round(pc.powerTotal)} Вт</span> : null}
        <span className={pc.online ? "status online" : "status offline"}>{pc.online ? "Онлайн" : "Оффлайн"}</span>
        <button className="close" type="button" onClick={onClose} aria-label="Закрыть">
          <img src={icons.close} alt="" />
        </button>
      </header>
      <div className="control-visual">
        <img className="glow" src={icons.glow} alt="" />
        <img className="large-pc" src={pcImage} alt="Игровой компьютер" />
      </div>
      <div className="control-body">
        <Metric icon={icons.cpu} label="CPU" temp={pc.cpuTemp} pct={pc.cpu} power={pc.cpuPower} tone="green" />
        <Metric
          icon={icons.gpu}
          label="GPU"
          temp={pc.gpuTemp}
          pct={pc.gpu}
          power={pc.gpuPower}
          detail={pc.gpuHotspot ? `Hotspot ${Math.round(pc.gpuHotspot)}°` : undefined}
          tone="green"
        />
        <Metric
          icon={icons.fan}
          label="Вентиляторы"
          value={`${Math.round(pc.fan)}${pc.gpuFan ? ` / ${Math.round(pc.gpuFan)}` : ""} RPM`}
        />
        <Metric
          icon={icons.disk}
          label="Диск (C:)"
          value={`${Math.round(pc.diskC)}%`}
          tone={pc.diskC > 80 ? "red" : "orange"}
        />
        {pc.hasDiskD && pc.diskD !== null ? (
          <Metric
            icon={icons.disk}
            label="Диск (D:)"
            value={`${Math.round(pc.diskD)}%`}
            tone={pc.diskD > 80 ? "red" : "green"}
          />
        ) : null}
        <NetMetric icon={icons.network} down={pc.down} up={pc.up} arrowUp={icons.arrowUp} arrowDown={icons.arrowDown} />
        <Metric icon={icons.network} label="IP Адрес" value={pc.ip || "—"} />
        <div className="actions">
          <button type="button" onClick={onRemote} disabled={!pc.online}>
            Удалённое управление
          </button>
          <button type="button" onClick={onFiles} disabled={!pc.online}>
            Очистка диска
          </button>
          <button type="button" onClick={() => onPower("reboot")} disabled={!pc.online}>
            Перезагрузить ПК
          </button>
          <button type="button" onClick={() => onPower("shutdown")} disabled={!pc.online}>
            Выключить ПК
          </button>
        </div>
      </div>
    </aside>
  );
}
