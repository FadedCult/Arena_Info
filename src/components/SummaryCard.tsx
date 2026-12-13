import { icons } from "../lib/assets";

export function SummaryCard({ value, label }: { value: number; label: string }) {
  return (
    <div className="summary-card">
      <img src={icons.computer} alt="" />
      <div>
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}
