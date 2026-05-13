"use client";

import { useEffect, useMemo, useState } from "react";

export default function PriceHeatGauge({ analysis, compact = false }) {
  const targetScore = Math.max(0, Math.min(100, Number(analysis?.score || 0)));
  const [displayScore, setDisplayScore] = useState(0);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setDisplayScore(targetScore);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [targetScore]);

  const dashOffset = 100 - displayScore;
  const needle = useMemo(() => {
    const angle = Math.PI - (Math.PI * displayScore) / 100;
    const radius = 44;
    const centerX = 56;
    const centerY = 56;

    return {
      x: centerX + Math.cos(angle) * radius,
      y: centerY - Math.sin(angle) * radius
    };
  }, [displayScore]);

  return (
    <div className={`price-heat-gauge ${analysis?.tone || "warm"} ${compact ? "compact" : ""}`}>
      <div className="price-heat-gauge-visual">
        <svg viewBox="0 0 112 64" aria-hidden="true">
          <path
            d="M12 56 A44 44 0 0 1 100 56"
            pathLength="100"
            className="price-heat-gauge-track"
          />
          <path
            d="M12 56 A44 44 0 0 1 100 56"
            pathLength="100"
            className="price-heat-gauge-progress"
            style={{ strokeDasharray: 100, strokeDashoffset: dashOffset }}
          />
          <circle className="price-heat-gauge-dot" cx={needle.x} cy={needle.y} r="4.5" />
        </svg>
        <div className="price-heat-gauge-center">
          <strong>{analysis?.label || "⚖️ TIEDE"}</strong>
          <span>{analysis?.deltaPercent > 0 ? "+" : ""}{Number(analysis?.deltaPercent || 0).toFixed(1)}%</span>
        </div>
      </div>

      <div className="price-heat-gauge-meta">
        <span>{analysis?.accentLabel || "Prix du marche"}</span>
        <strong>{analysis?.marketAverageLabel || "0,00 €"}</strong>
      </div>
    </div>
  );
}
