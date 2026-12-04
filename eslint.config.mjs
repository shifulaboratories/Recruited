/**
 * Lint for the gate (npm run lint): Next's own rules and the rules of hooks,
 * on the app's code only. Type errors are tsc's job, and style is nobody's:
 * nothing here is about formatting.
 */
import next from "@next/eslint-plugin-next";
import hooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default [
  { ignores: [".next/**", "node_modules/**", "_site/**", "site/**", "docs/**", "brand/**"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { "@next/next": next, "react-hooks": hooks },
    rules: {
      ...next.configs.recommended.rules,
      ...next.configs["core-web-vitals"].rules,
      ...hooks.configs.recommended.rules,
      // Written for pages/_document; in the App Router the root layout is the one place a font link belongs.
      "@next/next/no-page-custom-font": "off",
    },
  },
];
