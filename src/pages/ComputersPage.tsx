import type { ArenaState, Pc } from "../lib/types";
import { PcCard } from "../components/PcCard";
import { SummaryCard } from "../components/SummaryCard";
import { NetworkGraph } from "../components/NetworkGraph";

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
  return (
    <section className="dashboard">
      <div className="summaries">
        <SummaryCard value={state.summary.total} label="Всего ПК" />
        <SummaryCard value={state.summary.online} label="В сети" />
        <SummaryCard value={state.summary.offline} label="Оффлайн" />
      </div>
      <div className="pc-grid">
        {state.computers.map((pc) => (
          <PcCard
            key={pc.id}
            pc={pc}
            selected={panelOpen && selectedId === pc.id}
            onSelect={() => onSelect(pc)}
          />
        ))}
      </div>
      <NetworkGraph aggregate={state.aggregate} />
    </section>
  );
}
