import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { buffer, text } from "node:stream/consumers";

const [beforePath, afterPath, outputPath, ...extra] = process.argv.slice(2);

if (!beforePath || !afterPath || !outputPath || extra.length > 0 || !/\.(diff|patch)$/.test(outputPath)) {
  console.error("Usage: node diff-ui-spec.mjs <before.ui.dsl> <after.ui.dsl> <output.diff|output.patch>");
  process.exitCode = 1;
} else {
  try {
    const diff = spawn("git", [
      "diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "--unified=1000000", "--", beforePath, afterPath,
    ], { stdio: ["ignore", "pipe", "pipe"] });
    const [[status], patch, stderr] = await Promise.all([once(diff, "close"), buffer(diff.stdout), text(diff.stderr)]);

    // Git returns 1 for both a difference and certain errors, such as a missing input.
    if (status === 0 || (status === 1 && patch.length > 0 && stderr.length === 0)) {
      await writeFile(outputPath, patch);
    } else {
      throw new Error(stderr.trim() || `git diff failed (exit code ${status})`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
