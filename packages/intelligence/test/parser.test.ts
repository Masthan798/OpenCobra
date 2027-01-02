import { describe, expect, it } from "vitest";
import {
  extractDependencies,
  extractSymbols,
  languageForFile
} from "../src/parser.js";

const TS_CONTENT = `import { z } from "zod";
import helper from "./util.js";
export interface Foo { a: number }
export type Bar = string;
export function doWork(x: number): number { return x + 1; }
const internal = 2;
export const answer = 42;
class Widget { run() {} }
export class Engine {}
`;

describe("parser", () => {
  it("detects language from extension", () => {
    expect(languageForFile("src/a.ts")).toBe("typescript");
    expect(languageForFile("src/b.jsx")).toBe("javascript");
    expect(languageForFile("c.py")).toBe("python");
    expect(languageForFile("d.md")).toBe("markdown");
    expect(languageForFile("d.unknown")).toBeNull();
  });

  it("extracts TS symbols with kinds and lines", () => {
    const symbols = extractSymbols(TS_CONTENT, "a.ts", "typescript");
    const names = symbols.map((s) => s.name);
    expect(names).toContain("Foo");
    expect(names).toContain("Bar");
    expect(names).toContain("doWork");
    expect(names).toContain("answer");
    expect(names).toContain("Engine");
    const foo = symbols.find((s) => s.name === "Foo");
    expect(foo?.kind).toBe("interface");
    const fn = symbols.find((s) => s.name === "doWork");
    expect(fn?.kind).toBe("function");
    expect(fn?.line).toBe(5);
  });

  it("extracts import dependencies", () => {
    const edges = extractDependencies(TS_CONTENT, "a.ts");
    const imports = edges.filter((e) => e.kind === "import");
    expect(imports.map((e) => e.to)).toContain("zod");
    expect(imports.map((e) => e.to)).toContain("./util.js");
  });

  it("extracts python defs, classes and imports", () => {
    const py = `import os
from .base import Thing

class Foo:
    def bar(self):
        pass

def top(x):
    return x
`;
    const symbols = extractSymbols(py, "m.py", "python");
    expect(symbols.map((s) => s.name)).toEqual(["Foo", "bar", "top"]);
    expect(symbols.find((s) => s.name === "Foo")?.kind).toBe("class");
    const deps = extractDependencies(py, "m.py");
    expect(deps.map((d) => d.to)).toEqual(["os", ".base"]);
  });
});
