import path from "node:path";
import { applyMerchantTakeoutMigration, checkMerchantTakeoutMigration } from "../merchant-takeout/lib/migrate-v5";

const args = process.argv.slice(2);
try {
  const dirIndex = args.indexOf("--dir");
  if (dirIndex < 0 || !args[dirIndex + 1] || args[dirIndex + 1].startsWith("--")) throw new Error("--dir DIR is required");
  const root = path.resolve(args[dirIndex + 1]);
  if (args[0] !== "--check" && args[0] !== "--apply") throw new Error("usage: --check|--apply --dir DIR [--stopped-confirm]");
  if (args[0] === "--apply" && !args.includes("--stopped-confirm")) throw new Error("--apply requires --stopped-confirm");
   const options = { scope: "demand-v2" as const };
   const result = args[0] === "--check" ? checkMerchantTakeoutMigration(root, options) : applyMerchantTakeoutMigration(root, options);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.errors.length) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
