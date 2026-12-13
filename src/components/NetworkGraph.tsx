import { useEffect, useRef } from "react";
import { icons } from "../lib/assets";
import { formatNumber } from "../lib/format";
import type { Aggregate } from "../lib/types";

type Point = { down: number; up: number };

export function NetworkGraph({ aggregate }: { aggregate: Aggregate }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<Point[]>([]);
  const targetRef = useRef<Point>({ down: aggregate.down, up: aggregate.up });

  targetRef.current = { down: aggregate.down, up: aggregate.up };

  useEffect(() => {
    const seed = Array.from({ length: 36 }, (_, index) => {
      const wave = Math.sin(index / 4) * 0.25 + 1;
      return { down: aggregate.down * wave, up: aggregate.up * (2 - wave) };
    });
    historyRef.current = seed;
    const timer = window.setInterval(() => {
      const last = historyRef.current[historyRef.current.length - 1] || targetRef.current;
      const target = targetRef.current;
      const next = {
        down: Math.max(0, last.down * 0.55 + target.down * 0.45 + (Math.random() - 0.5) * Math.max(0.05, target.down * 0.12)),
        up: Math.max(0, last.up * 0.55 + target.up * 0.45 + (Math.random() - 0.5) * Math.max(0.2, target.up * 0.12)),
      };
      historyRef.current = [...historyRef.current.slice(-47), next];
    }, 1200);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    let raf = 0;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, rect.width, rect.height);
      const points = historyRef.current;
      if (points.length < 2) {
        raf = requestAnimationFrame(draw);
        return;
      }
      const max = Math.max(1, ...points.map((p) => Math.max(p.down, p.up)));
      const x = (index: number) => (index / (points.length - 1)) * rect.width;
      const y = (value: number) => rect.height - 6 - (value / max) * (rect.height - 18);

      const line = (key: "down" | "up", color: string, fill: string) => {
        context.beginPath();
        points.forEach((point, index) => {
          const px = x(index);
          const py = y(point[key]);
          if (index === 0) context.moveTo(px, py);
          else context.lineTo(px, py);
        });
        context.strokeStyle = color;
        context.lineWidth = 1.8;
        context.lineJoin = "round";
        context.stroke();

        context.lineTo(rect.width, rect.height);
        context.lineTo(0, rect.height);
        context.closePath();
        const gradient = context.createLinearGradient(0, 0, 0, rect.height);
        gradient.addColorStop(0, fill);
        gradient.addColorStop(1, "rgba(0,0,0,0)");
        context.fillStyle = gradient;
        context.fill();
      };

      line("up", "rgba(91, 141, 239, 0.85)", "rgba(91, 141, 239, 0.18)");
      line("down", "rgba(175, 218, 53, 0.95)", "rgba(175, 218, 53, 0.16)");
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <section className="network-graph" aria-label="График сети">
      <span className="graph-title">Сеть</span>
      <span className="graph-speed up">
        <img src={icons.graphUp} alt="" />
        {formatNumber(aggregate.up, 2)} Mbit/s
      </span>
      <span className="graph-speed down">
        <img src={icons.graphDown} alt="" />
        {formatNumber(aggregate.down, 2)} Mbit/s
      </span>
      <img className="graph-glow" src={icons.graphGlow} alt="" />
      <canvas ref={canvasRef} className="graph-canvas" aria-hidden="true" />
    </section>
  );
}
