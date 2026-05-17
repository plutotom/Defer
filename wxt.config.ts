import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  extensionApi: "chrome",
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Defer",
    version: "1.0.4",
    description:
      "Block distracting websites with a commitment device lockout mode.",
    permissions: [
      "declarativeNetRequest",
      "declarativeNetRequestWithHostAccess",
      "storage",
      "alarms",
      "tabs",
    ],
    host_permissions: ["<all_urls>"],
  },
  runner: {
    chromiumArgs: ["--user-data-dir=./.wxt/chrome-profile"],
  },
});
