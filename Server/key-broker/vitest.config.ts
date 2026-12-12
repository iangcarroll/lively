import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("migrations");
  return {
    plugins: [
      cloudflareTest({
        // The AI binding is replaced by a fake in tests, so nothing connects to Cloudflare.
        remoteBindings: false,
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            SONIOX_API_KEY_US: "test-master-key",
            SONIOX_API_KEY_JP: "test-jp-master-key",
            SONIOX_API_KEY_EU: "test-eu-master-key",
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/apply-migrations.ts"] },
  };
});
