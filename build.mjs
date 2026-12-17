import { readFile, writeFile, readdir, mkdir, rm } from "fs/promises";
import { extname } from "path";
import { createHash } from "crypto";

import { rollup } from "rollup";
import esbuild from "rollup-plugin-esbuild";
import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import swc from "@swc/core";

const extensions = [".js", ".jsx", ".mjs", ".ts", ".tsx", ".cts", ".mts"];

const plugins = [
    nodeResolve({ extensions }),
    commonjs(),
    {
        name: "swc",
        async transform(code, id) {
            const ext = extname(id);
            if (!extensions.includes(ext)) return null;

            const isTypeScript = ext.includes("ts");
            const isTSX = isTypeScript && ext.endsWith("x");
            const isJSX = !isTypeScript && ext.endsWith("x");

            const result = await swc.transform(code, {
                filename: id,
                jsc: {
                    externalHelpers: false,
                    parser: {
                        syntax: isTypeScript ? "typescript" : "ecmascript",
                        tsx: isTSX,
                        jsx: isJSX,
                    },
                },
                env: {
                    targets: "defaults",
                    include: ["transform-classes", "transform-arrow-functions"],
                },
            });

            return { code: result.code, map: result.map };
        },
    },
    esbuild({ minify: true }),
];

await rm("./dist", { recursive: true, force: true });
await mkdir("./dist", { recursive: true });

let pluginPageTemplate;
try {
    pluginPageTemplate = await readFile("./docs/plugin.html", "utf8");
} catch {
    console.error("❌ docs/plugin.html could not be found.");
    process.exit(1);
}

const pluginFolders = await readdir("./plugins", { withFileTypes: true });
const pluginsToBuild = pluginFolders
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));
const pluginRegistry = [];

for (const pluginFolder of pluginsToBuild) {
    const plug = pluginFolder.name;
    try {
        const manifestPath = `./plugins/${plug}/manifest.json`;
        let manifest;
        try {
            manifest = JSON.parse(await readFile(manifestPath, "utf8"));
        } catch {
            console.warn(`⚠️ Skipping ${plug} - manifest.json missing or invalid.`);
            continue;
        }

        const pluginDist = `./dist/${plug}`;
        await mkdir(pluginDist, { recursive: true });
        const outputFile = `${pluginDist}/index.js`;

        const bundle = await rollup({
            input: `./plugins/${plug}/${manifest.main || "index.tsx"}`,
            external: (id) => id.startsWith("@vendetta") || id.startsWith("@revenge") || id === "react",
            onwarn(warning, warn) {
                if (warning.code === "CIRCULAR_DEPENDENCY") return;
                warn(warning);
            },
            plugins,
        });

        await bundle.write({
            file: outputFile,
            format: "iife",
            compact: true,
            exports: "named",
            globals(id) {
                if (id.startsWith("@vendetta") || id.startsWith("@revenge")) {
                    return id.substring(1).replace(/\//g, ".");
                }
                if (id === "react") return "React";
                return null;
            },
        });

        await bundle.close();

        const compiledPlugin = await readFile(outputFile);
        manifest.hash = createHash("sha256").update(compiledPlugin).digest("hex");
        manifest.main = "index.js";

        await writeFile(`${pluginDist}/manifest.json`, JSON.stringify(manifest, null, 2));
        await writeFile(`${pluginDist}/index.html`, pluginPageTemplate);

        pluginRegistry.push({
            id: plug,
            name: manifest.name || plug,
            description: manifest.description || "",
            version: manifest.version || ""
        });

        console.log(`✅ Built ${manifest.name || plug}`);
    } catch (error) {
        console.error(`❌ Failed to build plugin ${plug}:`, error);
        process.exit(1);
    }
}

const catalog = {
    schemaVersion: 1,
    repository: "https://github.com/fshinz/Revenge-Plugins",
    generatedAt: new Date().toISOString(),
    count: pluginRegistry.length,
    plugins: pluginRegistry,
};

await writeFile("./dist/index.json", JSON.stringify(catalog, null, 2));

try {
    const homepage = await readFile("./docs/index.html", "utf8");
    await writeFile("./dist/index.html", homepage);
    await writeFile("./dist/.nojekyll", "");
} catch {
    console.error("❌ docs/index.html could not be found.");
    process.exit(1);
}

/* Admin dashboard is optional: it only works once the analytics Worker is deployed. */
try {
    const adminPage = await readFile("./docs/admin.html", "utf8");
    await writeFile("./dist/admin.html", adminPage);
} catch {
    console.warn("⚠️ docs/admin.html not found — skipping admin dashboard.");
}

console.log(`\n✅ Build completed! Registered ${pluginRegistry.length} plugin(s).\n`);
