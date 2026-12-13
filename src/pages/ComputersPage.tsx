import { useMemo, useState } from "react";
import type { ArenaState, Pc } from "../lib/types";
import { PcCard } from "../components/PcCard";
import { SummaryCard } from "../components/SummaryCard";
import { NetworkGraph } from "../components/NetworkGraph";

type SortMode = "name" | "online" | "name-desc";

const nameCollator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });

function sortComputers(computers: Pc[], mode: SortMode) {
  return [...computers].sort((a, b) => {
    if (mode === "online" && a.online !== b.online) return a.online ? -1 : 1;
    const result = nameCollator.compare(a.name || a.hostname, b.name || b.hostname);
    return mode === "name-desc" ? -result : result;
  });
}

export function ComputersPage({
  state,
  selectedId,
  panelOpen,
  onSelect,
}: {
  state: ArenaState;
  selectedId: string | null;
  panelOpen: boolean;
  onSelect: (pc: Pc) => void;
}) {
  const [sort, setSort] = useState<SortMode>("name");
  const computers = useMemo(() => sortComputers(state.computers, sort), [state.computers, sort]);
  const aggregate = useMemo(() => {
    const down = state.computers.reduce((sum, pc) => sum + (Number(pc.down) || 0), 0);
    const up = state.computers.reduce((sum, pc) => sum + (Number(pc.up) || 0), 0);
    return {
      ...state.aggregate,
      down: state.aggregate.down || Math.round(down * 100) / 100,
      up: state.aggregate.up || Math.round(up * 100) / 100,
    };
  }, [state.aggregate, state.computers]);

  return (
    <section className="dashboard computers-page">
      <div className="computers-toolbar">
        <div className="summaries">
          <SummaryCard value={state.summary.total} label="Всего ПК" />
          <SummaryCard value={state.summary.online} label="В сети" />
          <SummaryCard value={state.summary.offline} label="Оффлайн" />
        </div>
        <label className="sort-control">
          <span>Сортировка</span>
          <select value={sort} onChange={(event) => setSort(event.target.value as SortMode)}>
            <option value="name">По номеру ПК</option>
            <option value="online">Сначала онлайн</option>
            <option value="name-desc">По номеру, обратно</option>
          </select>
        </label>
      </div>
      <div className="pc-grid">
        {computers.map((pc) => (
          <PcCard
            key={pc.id}
            pc={pc}
            selected={panelOpen && selectedId === pc.id}
            onSelect={() => onSelect(pc)}
          />
        ))}
      </div>
      <NetworkGraph aggregate={aggregate} />
    </section>
  );
}
