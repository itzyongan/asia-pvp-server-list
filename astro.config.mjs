import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://as.minecraft.pe",
  trailingSlash: "always",
  vite: { build: { cssMinify: false } }, // keep CSS byte-for-byte as authored
  build: {
    format: "directory",
    inlineStylesheets: "always", // CSS stays inline in <head>, exactly as before
  },
});
