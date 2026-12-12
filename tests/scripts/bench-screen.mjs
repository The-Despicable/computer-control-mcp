import { Mcp, textJson } from "./mcp-client.mjs";
import { performance } from "node:perf_hooks";

const client = new Mcp({ COMPUTER_CONTROL_INPUT_ENABLED: "false", COMPUTER_CONTROL_LOG: "error" });
const profiles = [
  { format: "png", max_dimension: 1924 },
  { format: "jpeg", max_dimension: 1280, quality: 80 },
  { format: "jpeg", max_dimension: 1280, quality: 70 },
];
const samples = profiles.map(() => []);
try {
  await client.start();
  for (let round = 0; round <= 20; round++) {
    for (const [i, profile] of profiles.entries()) {
      const start = performance.now();
      const frame = textJson(await client.callTool("observe", profile));
      const ms = performance.now() - start;
      if (!frame.ok || !frame.image?.bytes) throw new Error(frame.error?.message ?? "Missing frame");
      if (round) samples[i].push({ ms, bytes: frame.image.bytes });
    }
  }
  for (const [i, profile] of profiles.entries()) {
    const rows = samples[i].sort((a, b) => a.ms - b.ms);
    const percentile = p => Number(rows[Math.ceil(rows.length * p) - 1].ms.toFixed(1));
    console.log({ ...profile, n: rows.length, p50_ms: percentile(.5), p95_ms: percentile(.95),
      mean_bytes: Math.round(rows.reduce((sum, row) => sum + row.bytes, 0) / rows.length) });
  }
} finally { client.stop(); }
