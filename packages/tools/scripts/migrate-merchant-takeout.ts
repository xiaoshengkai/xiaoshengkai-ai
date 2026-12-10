import path from "node:path";
import {
  applyMerchantTakeoutMigration,
  checkMerchantTakeoutMigration,
  recoverMerchantTakeoutMigration,
  rollbackMerchantTakeoutMigration,
} from "../merchant-takeout/lib/migrate-v5";

const args = process.argv.slice(2);
const command = args[0];
const dirIndex = args.indexOf("--dir");
const positionalDir = command !== "--rollback" && args[1] && !args[1].startsWith("--") ? args[1] : undefined;
const root = path.resolve(dirIndex >= 0 ? args[dirIndex + 1] : positionalDir ?? path.resolve(process.cwd(), "data/merchant-takeout"));

try {
  const result = command === "--check"
    ? checkMerchantTakeoutMigration(root)
    : command === "--apply"
      ? args.includes("--stopped-confirm")
        ? applyMerchantTakeoutMigration(root)
        : (() => { throw new Error("--apply requires explicit --stopped-confirm"); })()
      : command === "--recover"
        ? args.includes("--stopped-confirm")
          ? recoverMerchantTakeoutMigration(root)
          : (() => { throw new Error("--recover requires explicit --stopped-confirm"); })()
      : command === "--rollback" && args[1]
        ? args.includes("--stopped-confirm")
          ? rollbackMerchantTakeoutMigration(root, path.resolve(args[1]))
          : (() => { throw new Error("--rollback requires explicit --stopped-confirm"); })()
        : (() => { throw new Error("usage: --check [DIR] | --apply [DIR|--dir DIR] --stopped-confirm | --recover [DIR|--dir DIR] --stopped-confirm | --rollback BACKUP [--dir DIR] --stopped-confirm"); })();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if ("errors" in result && result.errors.length) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
