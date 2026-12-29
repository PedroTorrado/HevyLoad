// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  // supabase/functions runs in Deno, with its own way of importing.
  { ignores: ["dist/*", "dist-cloudflare/*", ".expo/*", "supabase/functions/*"] },
  expoConfig,
  { files: ["scripts/**/*.js", "server/**/*.js", "cloudflare/build.js"], languageOptions: { globals: { __dirname: "readonly", Buffer: "readonly" } } },
]);
