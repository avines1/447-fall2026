import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { BoxStorageService } from "../services/box_storage_service";

const filePath = process.argv[2];
if (!filePath) {
  console.error("Usage: pnpm exec tsx --env-file=.env src/server/scripts/upload-demo.ts <path-to-file>");
  process.exit(1);
}

const box = BoxStorageService.fromEnv(process.env);
const result = await box.uploadBuffer(await readFile(filePath), basename(filePath));

console.log("Uploaded:", result);
console.log(`Open in Box: https://app.box.com/file/${result.id}`);