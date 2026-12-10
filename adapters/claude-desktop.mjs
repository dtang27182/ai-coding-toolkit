import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { build } from "vite";

export async function packageUiDesign(toolkitDirectory, destinationDirectory, outputDirectory) {
  const staging = await mkdtemp(path.join(destinationDirectory, ".ui-design-"));
  try {
    const parserDirectory = path.join(staging, "parser");
    const wasmPackage = fileURLToPath(import.meta.resolve("@oxc-parser/binding-wasm32-wasip1/package.json"));
    // Library mode embeds the WASM parser so it can run offline in Claude's environment.
    await build({
      root: toolkitDirectory,
      configFile: false,
      envDir: false,
      publicDir: false,
      logLevel: "warn",
      resolve: { alias: { "rolldown/experimental": path.join(path.dirname(wasmPackage), "browser-bundle.js") } },
      build: {
        target: "es2022",
        minify: false,
        lib: { entry: "common/ui-spec/parser/parse-spec.ts", formats: ["es"], fileName: () => "parse-spec.mjs" },
        rolldownOptions: { external: [/^node:/] },
        outDir: parserDirectory,
        license: { fileName: "LICENSES.md" },
      },
    });

    const skill = await readFile(path.join(toolkitDirectory, "ui-design/SKILL.md"), "utf8");
    const files = {
      "SKILL.md": strToU8(skill
        .replace("## Workflow", "## Workflow\n\nSet `SKILL_DIR` to the absolute directory containing this SKILL.md. In Cowork, resolve the design output directory against the shared project folder. In Chat, use the attached source files and provide the artifacts as downloadable files.")
        .replaceAll("ai-coding-toolkit/ui-design/", '"$SKILL_DIR"/')
        .replaceAll("ai-coding-toolkit/", '"$SKILL_DIR"/')
        .replaceAll("parser/parse-spec.ts", "parser/parse-spec.mjs")),
      "config.json": strToU8(JSON.stringify({ outputDirectory })),
      "common/ui-spec/parser/parse-spec.mjs": await readFile(path.join(parserDirectory, "parse-spec.mjs")),
      "common/ui-spec/parser/LICENSES.md": await readFile(path.join(parserDirectory, "LICENSES.md")),
      "common/ui-spec/parser/OXC-LICENSE.txt": await readFile(path.join(toolkitDirectory, "node_modules/@oxc-project/types/LICENSE")),
      "common/ui-spec/parser/TYPESCRIPT-NOTICE.txt": await readFile(path.join(toolkitDirectory, "node_modules/typescript/NOTICE.txt")),
    };
    for (const resource of [
      "common/ui-spec/ui-spec.schema.json",
      "common/ui-spec/ui-root.example.ui.dsl",
      "common/ui-spec/diff-ui-spec.mjs",
      "ui-design/generate/ui-design-manifest.schema.json",
      "ui-design/generate/ui-design-doc-template.md",
      "ui-design/generate/write-ui-design-manifest.mjs",
    ]) {
      files[resource.replace(/^ui-design\//, "")] = await readFile(path.join(toolkitDirectory, resource));
    }
    await writeFile(path.join(staging, "ui-design.zip"), zipSync({ "ui-design": files }));
    const destination = path.join(destinationDirectory, "ui-design.zip");
    await rename(path.join(staging, "ui-design.zip"), destination);
    console.log(`Created Claude Desktop skill ZIP: ${destination}`);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
