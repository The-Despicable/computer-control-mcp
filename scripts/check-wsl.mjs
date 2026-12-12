import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const client = new Client({ name: "wsl-screen-check", version: "1.0.0" });
const transport = new StdioClientTransport({
  command: "bash",
  args: [fileURLToPath(new URL("./wsl.sh", import.meta.url))],
  env: { ...process.env, COMPUTER_CONTROL_INPUT_ENABLED: "false" },
});
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  console.log("Fresh WSL server", client.getServerVersion());
  if (!tools.some(t => t.name === "type" && t.inputSchema.properties?.transport))
    throw new Error("Missing type.transport. Check the launcher path and rebuild the checkout.");
  if (!tools.some(t => t.name === "click" && t.inputSchema.properties?.preview))
    throw new Error("Expected the 1.1 preview schema");
  const frame = await client.callTool({ name: "observe", arguments: {
    target: { monitor: 0 }, format: "jpeg", max_dimension: 640, quality: 70,
  } });
  const image = frame.content.find(item => item.type === "image");
  if (frame.isError || !image?.data || !frame.structuredContent?.screen_id)
    throw new Error(frame.structuredContent?.error?.message ?? "No bound Windows image received");
  console.log("Windows capture OK", tools.length, "tools", frame.structuredContent.image);
  if (process.argv.includes("--geometry")) {
    const geometry = result => {
      const data = result.structuredContent;
      if (result.isError || !data?.virtual_screen || !data.monitors?.length)
        throw new Error(data?.error?.message ?? "No desktop geometry");
      const { x, y, w, h } = data.virtual_screen;
      return JSON.stringify([x, y, w, h, data.monitors.map(m => [m.x, m.y, m.w, m.h])]);
    };
    const baseline = geometry(frame);
    console.log("Desktop and monitor rectangles", baseline);
    for (let i = 0; i < 5; i++) {
      const sample = () => client.callTool({ name: "observe", arguments: {
        target: { monitor: 0 }, format: "jpeg", max_dimension: 320, quality: 60,
      } });
      const batch = await Promise.all([client.callTool({ name: "window_list", arguments: {} }), sample(), sample()]);
      for (const result of batch) {
        const current = geometry(result);
        if (current !== baseline) throw new Error(result.structuredContent.tool + " geometry changed to " + current);
      }
    }
    console.log("15 control and capture samples agree with baseline");
  }
} finally {
  await client.close();
}
