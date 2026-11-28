import type { Detection, VehicleClass } from "./types";

interface TrackedVehicle {
  id: number;
  class: VehicleClass;
  cx: number;
  cy: number;
  prevCx: number;
  prevCy: number;
  bbox: [number, number, number, number];
  score: number;
  age: number;
  missed: number;
  history: Array<{ t: number; cx: number; cy: number }>;
  speedKmh: number;
  lane: number;
  direction: Detection["direction"];
}

const COCO_TO_VEHICLE: Record<string, VehicleClass> = {
  car: "car",
  motorcycle: "motorcycle",
  bicycle: "motorcycle",
  bus: "bus",
  truck: "truck",
  person: "person",
};

// px/frame -> km/h. Rough calibration: assume ~10 px = 1 meter for a typical road scene, 30fps.
const PX_PER_METER = 10;
const FPS = 30;
const SPEED_LIMIT_KMH = 60;

export class VehicleTracker {
  private nextId = 1;
  private tracks = new Map<number, TrackedVehicle>();
  private maxMissed = 15;
  private matchDist = 90;

  update(
    rawDetections: Array<{ class: string; score: number; bbox: [number, number, number, number] }>,
  ): Detection[] {
    const now = performance.now();
    const dets = rawDetections
      .map((d) => ({ ...d, mapped: COCO_TO_VEHICLE[d.class] }))
      .filter((d) => d.mapped);

    // Mark all as unmatched
    for (const t of this.tracks.values()) t.missed++;

    const used = new Set<number>();
    for (const d of dets) {
      const [x, y, w, h] = d.bbox;
      const cx = x + w / 2;
      const cy = y + h / 2;
      let best: TrackedVehicle | null = null;
      let bestDist = this.matchDist;
      for (const t of this.tracks.values()) {
        if (used.has(t.id)) continue;
        if (t.class !== d.mapped) continue;
        const dist = Math.hypot(t.cx - cx, t.cy - cy);
        if (dist < bestDist) {
          best = t;
          bestDist = dist;
        }
      }
      if (best) {
        best.prevCx = best.cx;
        best.prevCy = best.cy;
        best.cx = cx;
        best.cy = cy;
        best.bbox = d.bbox;
        best.score = d.score;
        best.missed = 0;
        best.age++;
        best.history.push({ t: now, cx, cy });
        if (best.history.length > 8) best.history.shift();
        // speed
        const dx = best.cx - best.prevCx;
        const dy = best.cy - best.prevCy;
        const pxPerFrame = Math.hypot(dx, dy);
        const metersPerSec = (pxPerFrame * FPS) / PX_PER_METER;
        const inst = metersPerSec * 3.6;
        best.speedKmh = best.speedKmh * 0.6 + inst * 0.4;
        // direction
        if (Math.abs(dx) > Math.abs(dy)) {
          best.direction = dx > 1 ? "E" : dx < -1 ? "W" : best.direction;
        } else {
          best.direction = dy > 1 ? "S" : dy < -1 ? "N" : best.direction;
        }
        used.add(best.id);
      } else {
        const id = this.nextId++;
        this.tracks.set(id, {
          id,
          class: d.mapped as VehicleClass,
          cx,
          cy,
          prevCx: cx,
          prevCy: cy,
          bbox: d.bbox,
          score: d.score,
          age: 1,
          missed: 0,
          history: [{ t: now, cx, cy }],
          speedKmh: 0,
          lane: 0,
          direction: "?",
        });
      }
    }

    // Purge stale
    for (const [id, t] of this.tracks) {
      if (t.missed > this.maxMissed) this.tracks.delete(id);
    }

    // Assign lanes by cx bucket relative to frame width — approximate.
    const width = Math.max(...Array.from(this.tracks.values()).map((t) => t.bbox[0] + t.bbox[2]), 800);
    const laneWidth = width / 4;

    return Array.from(this.tracks.values())
      .filter((t) => t.missed === 0)
      .map((t) => ({
        id: t.id,
        class: t.class,
        score: t.score,
        bbox: t.bbox,
        speedKmh: Math.round(t.speedKmh),
        lane: Math.min(3, Math.max(0, Math.floor(t.cx / laneWidth))) + 1,
        direction: t.direction,
        overspeed: t.speedKmh > SPEED_LIMIT_KMH,
      }));
  }

  reset() {
    this.tracks.clear();
    this.nextId = 1;
  }
}

export const SPEED_LIMIT = SPEED_LIMIT_KMH;
