import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStaticApp } from "../src/index.js";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

describe("dashboard static assets", () => {
  it("has an index.html", async () => {
    const html = await fs.readFile(path.join(publicDir, "index.html"), "utf8");
    expect(html).toContain("OpenCobra Dashboard");
  });

  it("has the vanilla JS app and stylesheet", async () => {
    await expect(fs.readFile(path.join(publicDir, "app.js"), "utf8")).resolves.toContain("/health");
    await expect(fs.readFile(path.join(publicDir, "style.css"), "utf8")).resolves.toContain("body");
  });
});

describe("buildStaticApp", () => {
  it("serves the index page via inject()", async () => {
    const app = buildStaticApp();
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("OpenCobra Dashboard");
    await app.close();
  });
});
