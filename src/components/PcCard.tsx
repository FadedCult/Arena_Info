import { icons, pcImage } from "../lib/assets";
import type { Pc } from "../lib/types";
import { Metric, NetMetric } from "./Metric";

export function PcCard({ pc, selected, onSelect }: { pc: Pc; selected: boolean; onSelect: () => void }) {
  return (
    <article className={`pc-card ${selected ? "selected" : ""}`} data-pc={pc.id}>
      <header>
        <img src={pc.online ? icons.online : icons.offline} alt="" />
        <strong>{pc.name}</strong>
        {pc.powerTotal ? <span className="pc-power">{Math.round(pc.powerTotal)} Вт</span> : null}
        <span className={pc.online ? "status online" : "status offline"}>{pc.online ? "Онлайн" : "Оффлайн"}</span>
      </header>
      <img className="pc-picture" src={pcImage} alt="Игровой компьютер" />
      <div className="pc-metrics">
        <Metric icon={icons.cpuSmall} label="CPU" temp={pc.cpuTemp} pct={pc.cpu} tone="green" />
        <Metric icon={icons.gpuSmall} label="GPU" temp={pc.gpuTemp} pct={pc.gpu} tone="green" />
        <Metric icon={icons.fanSmall} label="Вентиляторы" value={`${Math.round(pc.fan)} RPM`} />
        <Metric
          icon={icons.diskSmall}
          label="Диск (C:)"
          value={`${Math.round(pc.diskC)}%`}
          tone={pc.diskC > 80 ? "red" : "orange"}
        />
        {pc.hasDiskD && pc.diskD !== null ? (
          <Metric
            icon={icons.diskSmall}
            label="Диск (D:)"
            value={`${Math.round(pc.diskD)}%`}
            tone={pc.diskD > 80 ? "red" : "green"}
          />
        ) : null}
        <NetMetric down={pc.down} up={pc.up} />
        <button className="manage" type="button" onClick={onSelect}>
          <img src={icons.play} alt="" />
          Управление
        </button>
      </div>
    </article>
  );
}
