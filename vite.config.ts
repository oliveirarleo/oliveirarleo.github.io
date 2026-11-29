import solid from "vite-plugin-solid";
import { defineConfig } from "vite-plus";

const ignored = [
  "dist/**",
  ".astro/**",
  "server/migrations/**",
  "src/content/**",
];

export default defineConfig({
  lint: {
    ignorePatterns: ignored,
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      // Solid assigns `let` refs through the JSX ref attribute.
      "no-unassigned-vars": "off",
    },
    overrides: [
      {
        files: ["src/env.d.ts"],
        rules: { "triple-slash-reference": "off" },
      },
    ],
  },
  fmt: {
    ignorePatterns: ignored,
    printWidth: 80,
  },
  test: {
    projects: [
      {
        test: {
          name: "server",
          environment: "node",
          include: [
            "server/**/*.test.ts",
            "shared/**/*.test.ts",
            "src/lib/**/*.test.ts",
          ],
          testTimeout: 30_000,
        },
      },
      {
        plugins: [solid()],
        test: {
          name: "ui",
          environment: "jsdom",
          globals: true,
          include: ["src/components/**/*.test.{ts,tsx}"],
        },
      },
    ],
  },
  // The API ships as one bundled file plus its migration folders. Everything
  // is inlined so the Nix output needs no node_modules.
  pack: {
    entry: ["server/index.ts"],
    outDir: "dist/api",
    format: "esm",
    platform: "node",
    target: "node24",
    clean: true,
    deps: { alwaysBundle: [/.*/], onlyBundle: false },
    copy: ["server/migrations"],
  },
  staged: {
    "*.{ts,tsx,js,jsx,json,astro,css,md}": "vp check --fix",
  },
});
