import type { Detection, RiskAssessment } from "./types";
import { SPEED_LIMIT } from "./tracker";

// Explainable risk score. Weighted sum with reason list and prevention advice.
export function assessRisk(detections: Detection[]): RiskAssessment {
  const vehicles = detections.filter((d) => d.class !== "person");
  const count = vehicles.length;

  // Speed factor: mean overspeed magnitude
  const speeds = vehicles.map((v) => v.speedKmh);
  const meanSpeed = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
  const overspeeders = vehicles.filter((v) => v.overspeed).length;
  const speedFactor = Math.min(1, (Math.max(0, meanSpeed - SPEED_LIMIT * 0.7) / SPEED_LIMIT) + overspeeders * 0.08);

  // Distance factor: tailgating — min pairwise center distance normalised
  let minDist = Infinity;
  let tailgates = 0;
  for (let i = 0; i < vehicles.length; i++) {
    for (let j = i + 1; j < vehicles.length; j++) {
      const a = vehicles[i], b = vehicles[j];
      const acx = a.bbox[0] + a.bbox[2] / 2, acy = a.bbox[1] + a.bbox[3] / 2;
      const bcx = b.bbox[0] + b.bbox[2] / 2, bcy = b.bbox[1] + b.bbox[3] / 2;
      const d = Math.hypot(acx - bcx, acy - bcy);
      const safeGap = Math.max(a.bbox[3], b.bbox[3]) * 1.4;
      if (d < safeGap) tailgates++;
      if (d < minDist) minDist = d;
    }
  }
  const distanceFactor = Math.min(1, tailgates / Math.max(3, count));

  // Braking: variance of speed history — approximated by dispersion of instant speeds
  const speedVar = speeds.length
    ? speeds.reduce((s, v) => s + Math.pow(v - meanSpeed, 2), 0) / speeds.length
    : 0;
  const brakingFactor = Math.min(1, speedVar / 400);

  // Congestion
  const congestionFactor = Math.min(1, count / 20);

  // Wrong-way heuristic: vehicles moving against the dominant direction
  const dirCount: Record<string, number> = {};
  vehicles.forEach((v) => (dirCount[v.direction] = (dirCount[v.direction] || 0) + 1));
  const dominant = Object.entries(dirCount).sort((a, b) => b[1] - a[1])[0]?.[0];
  const wrongCount = vehicles.filter(
    (v) => v.direction !== "?" && dominant && v.direction !== dominant &&
      // opposite of dominant only
      ((dominant === "N" && v.direction === "S") ||
        (dominant === "S" && v.direction === "N") ||
        (dominant === "E" && v.direction === "W") ||
        (dominant === "W" && v.direction === "E")),
  ).length;
  const wrongFactor = Math.min(1, wrongCount / Math.max(4, count));

  const weights = { speed: 0.32, distance: 0.24, braking: 0.16, congestion: 0.16, wrongWay: 0.12 };

  const rawScore =
    speedFactor * weights.speed +
    distanceFactor * weights.distance +
    brakingFactor * weights.braking +
    congestionFactor * weights.congestion +
    wrongFactor * weights.wrongWay;

  const percent = Math.round(rawScore * 100);
  const level: RiskAssessment["level"] =
    percent >= 75 ? "Critical" : percent >= 50 ? "High" : percent >= 25 ? "Medium" : "Safe";

  // Contribution normalised so it sums to 100%
  const contributions = {
    speed: speedFactor * weights.speed,
    distance: distanceFactor * weights.distance,
    braking: brakingFactor * weights.braking,
    congestion: congestionFactor * weights.congestion,
    wrongWay: wrongFactor * weights.wrongWay,
  };
  const total = Object.values(contributions).reduce((a, b) => a + b, 0) || 1;
  const contribution = {
    speed: Math.round((contributions.speed / total) * 100),
    distance: Math.round((contributions.distance / total) * 100),
    braking: Math.round((contributions.braking / total) * 100),
    congestion: Math.round((contributions.congestion / total) * 100),
    wrongWay: Math.round((contributions.wrongWay / total) * 100),
  };

  const reasons: string[] = [];
  if (overspeeders > 0) reasons.push(`${overspeeders} vehicle(s) exceeding ${SPEED_LIMIT} km/h`);
  if (tailgates > 0) reasons.push(`${tailgates} tailgating event(s) detected`);
  if (brakingFactor > 0.3) reasons.push("Sudden braking / erratic speed changes");
  if (congestionFactor > 0.5) reasons.push("Heavy traffic density");
  if (wrongCount > 0) reasons.push(`${wrongCount} possible wrong-way vehicle(s)`);
  if (reasons.length === 0) reasons.push("All parameters within normal range");

  const recommendations: string[] = [];
  if (overspeeders > 0) recommendations.push(`Reduce speed by ~${Math.round(Math.max(10, meanSpeed - SPEED_LIMIT))} km/h`);
  if (tailgates > 0) recommendations.push("Maintain 2-second following distance");
  if (brakingFactor > 0.3) recommendations.push("Anticipate — avoid sudden braking");
  if (congestionFactor > 0.5) recommendations.push("Extend green time on primary approach");
  if (wrongCount > 0) recommendations.push("Alert authorities — wrong-way movement detected");
  if (percent >= 75) recommendations.push("Trigger emergency cross-traffic hold");
  if (recommendations.length === 0) recommendations.push("Continue normal signal cycle");

  return { percent, level, reasons, contribution, recommendations };
}

export function densityLevel(count: number): { label: string; color: string; ratio: number } {
  if (count >= 18) return { label: "Very High", color: "var(--color-critical)", ratio: 1 };
  if (count >= 12) return { label: "High", color: "var(--color-warning)", ratio: 0.75 };
  if (count >= 6) return { label: "Medium", color: "var(--color-info)", ratio: 0.5 };
  return { label: "Low", color: "var(--color-success)", ratio: 0.25 };
}
