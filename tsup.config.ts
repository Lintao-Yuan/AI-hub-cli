import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts", "src/skillshct-shim.ts"],
  format: ["esm"],
  target: "node20",
  clean: true,
  splitting: false,
  sourcemap: true,
  dts: false,
  banner: {
    js: "#!/usr/bin/env node",
  },
});
