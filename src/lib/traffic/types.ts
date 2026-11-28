export type VehicleClass = "car" | "motorcycle" | "bus" | "truck" | "person";

export interface Detection {
  id: number;
  class: VehicleClass;
  score: number;
  bbox: [number, number, number, number]; // x, y, w, h
  speedKmh: number;
  lane: number;
  direction: "N" | "S" | "E" | "W" | "?";
  overspeed: boolean;
}

export interface RiskBreakdown {
  speed: number;
  distance: number;
  braking: number;
  congestion: number;
  wrongWay: number;
}

export interface RiskAssessment {
  percent: number;
  level: "Safe" | "Medium" | "High" | "Critical";
  reasons: string[];
  contribution: RiskBreakdown;
  recommendations: string[];
}

export interface Alert {
  id: string;
  time: number;
  kind: "risk" | "overspeed" | "wrong-way" | "signal";
  message: string;
  severity: "info" | "warning" | "critical";
}

export interface Hotspot {
  id: string;
  name: string;
  lat: number;
  lng: number;
  incidents: number;
  peakHour: string;
}
