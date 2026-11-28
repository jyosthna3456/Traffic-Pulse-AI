import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { Toaster } from "sonner";

const TrafficDashboard = lazy(() => import("@/components/TrafficDashboard"));

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Neural Traffic Ops · AI Traffic Monitoring & Accident Prediction" },
      { name: "description", content: "Real-time AI traffic monitoring dashboard with vehicle detection, tracking, explainable accident prediction, prevention recommendations, and smart signal optimisation." },
      { property: "og:title", content: "Neural Traffic Ops · AI Traffic Monitoring" },
      { property: "og:description", content: "Explainable AI dashboard for live vehicle detection, accident risk scoring and smart traffic signal optimisation." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <>
      <Toaster position="top-right" theme="dark" richColors />
      {mounted ? (
        <Suspense fallback={<Booting />}>
          <TrafficDashboard />
        </Suspense>
      ) : (
        <Booting />
      )}
    </>
  );
}

function Booting() {
  return (
    <div className="min-h-screen grid-bg flex items-center justify-center">
      <div className="text-center">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-primary/20 border border-primary/40 glow-primary flex items-center justify-center mb-4">
          <div className="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        </div>
        <h1 className="font-display text-xl">Neural Traffic Ops</h1>
        <p className="text-sm text-muted-foreground mt-1">Booting AI runtime…</p>
      </div>
    </div>
  );
}
