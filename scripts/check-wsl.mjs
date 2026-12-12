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
  if (!tools.some(t => t.name === "click" && t.inputSchema.properties?.preview))
    throw new Error("Expected the 1.1 preview schema");
  const frame = await client.callTool({ name: "observe", arguments: {
    target: { monitor: 0 }, format: "jpeg", max_dimension: 640, quality: 70,
  } });
  const image = frame.content.find(item => item.type === "image");
  if (frame.isError || !image?.data || !frame.structuredContent?.screen_id)
    throw new Error(frame.structuredContent?.error?.message ?? "No bound Windows image received");
  console.log("Windows capture OK", tools.length, "tools", frame.structuredContent.image);
} finally {
  await client.close();
}
