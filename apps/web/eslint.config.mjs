import js from "@eslint/js";
import ts from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";

export default [
  { ignores: [".next/**", "node_modules/**", "dist/**", "next-env.d.ts"] },
  js.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tsParser, globals: { window: "readonly", document: "readonly", fetch: "readonly", URL: "readonly", process: "readonly", __dirname: "readonly", RequestInit: "readonly" } },
    plugins: { "@typescript-eslint": ts },
    rules: { ...ts.configs.recommended.rules, "no-undef": "off" },
  },
];
