import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

// Explicit filenames work on Node 18+ and Windows shells without glob expansion.
const dir = "dist/tests/unit";
const files = readdirSync(dir).filter(name => name.endsWith(".test.js"));
if (!files.length) throw new Error("No compiled unit tests found");
execFileSync(process.execPath, ["--test", ...files.map(name => dir + "/" + name)], { stdio: "inherit" });
