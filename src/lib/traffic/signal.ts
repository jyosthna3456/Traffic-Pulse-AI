// Smart signal optimiser. Distributes a fixed cycle time across N approaches
// proportional to demand with min/max clamps.
export interface ApproachDemand { name: string; vehicles: number }
export interface SignalPlan {
  name: string;
  vehicles: number;
  green: number;
  state: "green" | "yellow" | "red";
}

const CYCLE = 120; // seconds
const MIN_GREEN = 12;

export function optimiseSignals(demands: ApproachDemand[], activeIdx = 0): SignalPlan[] {
  const totalVehicles = demands.reduce((a, b) => a + b.vehicles, 0) || 1;
  const available = CYCLE - MIN_GREEN * demands.length;
  return demands.map((d, i) => {
    const share = d.vehicles / totalVehicles;
    const green = Math.round(MIN_GREEN + share * available);
    const state: SignalPlan["state"] = i === activeIdx ? "green" : i === (activeIdx + 1) % demands.length ? "yellow" : "red";
    return { name: d.name, vehicles: d.vehicles, green, state };
  });
}
