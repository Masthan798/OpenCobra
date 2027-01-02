import * as path from "node:path";
import {
  DependencyEdgeSchema,
  SymbolInfoSchema,
  type DependencyEdge,
  type SymbolInfo
} from "./types.js";

/**
 * Per-language parser contract. Implementations must be side-effect free and
 * offline. Tree-sitter adapters can implement this interface later.
 */
export interface LanguageParser {
  /** Language identifier, e.g. "typescript". */
  readonly language: string;
  /** File extensions (with dot, lowercase) handled by this parser. */
  readonly extensions: readonly string[];
  /** Extract top-level (and nested, if cheap) symbols from file content. */
  extractSymbols(content: string, file: string): SymbolInfo[];
  /** Extract dependency edges (imports, calls, references). */
  extractDependencies(content: string, file: string): DependencyEdge[];
}

/** Map a workspace-relative file path to a language id, or null if unknown. */
export function languageForFile(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  const parser = PARSERS.find((p) => p.extensions.includes(ext));
  return parser ? parser.language : null;
}

/** All registered language parsers, ordered by registration. */
const PARSERS: LanguageParser[] = [];

/** Register a language parser (idempotent per language id). */
export function registerParser(parser: LanguageParser): void {
  if (!PARSERS.some((p) => p.language === parser.language)) PARSERS.push(parser);
}

function parserFor(filePath: string): LanguageParser | undefined {
  const ext = path.extname(filePath).toLowerCase();
  return PARSERS.find((p) => p.extensions.includes(ext));
}

/** Extract symbols from file content using the registered parser for its language. */
export function extractSymbols(
  content: string,
  file: string,
  language: string
): SymbolInfo[] {
  const parser = PARSERS.find((p) => p.language === language);
  return parser ? parser.extractSymbols(content, file) : [];
}

/** Extract dependencies from file content using the parser for its language. */
export function extractDependencies(content: string, file: string): DependencyEdge[] {
  const parser = parserFor(file);
  return parser ? parser.extractDependencies(content, file) : [];
}

// ---------------------------------------------------------------------------
// JavaScript / TypeScript heuristic parser
// ---------------------------------------------------------------------------

const JS_SYMBOL_PATTERN = new RegExp(
  [
    "export\\s+default\\s+(?:async\\s+)?function\\s+([A-Za-z_$][\\w$]*)",
    "(?:export\\s+)?(?:async\\s+)?function\\s+([A-Za-z_$][\\w$]*)",
    "export\\s+(?:default\\s+)?class\\s+([A-Za-z_$][\\w$]*)",
    "class\\s+([A-Za-z_$][\\w$]*)",
    "export\\s+interface\\s+([A-Za-z_$][\\w$]*)",
    "interface\\s+([A-Za-z_$][\\w$]*)",
    "export\\s+type\\s+([A-Za-z_$][\\w$]*)",
    "export\\s+enum\\s+([A-Za-z_$][\\w$]*)",
    "export\\s+const\\s+([A-Za-z_$][\\w$]*)",
    "export\\s+let\\s+([A-Za-z_$][\\w$]*)",
    "export\\s+var\\s+([A-Za-z_$][\\w$]*)",
    "const\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:\\(|function|[A-Za-z_$])"
  ].join("|")
);

const JS_IMPORT_PATTERN =
  /import\s+(?:type\s+)?(?:[\w*\s{},$]*\s+from\s+)?["']([^"']+)["']/g;
const JS_EXPORT_FROM_PATTERN = /export\s+[\w*\s{},$]*\s+from\s+["']([^"']+)["']/g;
const JS_REQUIRE_PATTERN = /require\(\s*["']([^"']+)["']\s*\)/g;

function jsSymbols(content: string, file: string): SymbolInfo[] {
  const lines = content.split("\n");
  const symbols: SymbolInfo[] = [];
  const seen = new Set<string>();
  lines.forEach((line, i) => {
    const m = JS_SYMBOL_PATTERN.exec(line);
    if (!m) return;
    // Find first defined capture group.
    for (let g = 1; g < m.length; g++) {
      const name = m[g];
      if (name === undefined) continue;
      const key = `${name}:${i + 1}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const kind = inferJsKind(line, name);
      symbols.push(
        SymbolInfoSchema.parse({
          name,
          kind,
          file,
          line: i + 1,
          endLine: i + 1,
          signature: line.trim()
        })
      );
      break;
    }
  });
  return symbols;
}

function inferJsKind(line: string, name: string): SymbolInfo["kind"] {
  const before = line.slice(0, line.indexOf(name));
  if (/class\s+$/.test(before)) return "class";
  if (/interface\s+$/.test(before)) return "interface";
  if (/enum\s+$/.test(before)) return "enum";
  if (/type\s+$/.test(before)) return "type";
  if (/function\s+$/.test(before)) return "function";
  if (/const\s+$/.test(before)) return "const";
  if (/let\s+$/.test(before)) return "let";
  if (/var\s+$/.test(before)) return "var";
  return "other";
}

function jsDependencies(content: string, file: string): DependencyEdge[] {
  const edges: DependencyEdge[] = [];
  const collect = (re: RegExp, kind: DependencyEdge["kind"]): void => {
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(content)) !== null) {
      const target = m[1];
      if (target !== undefined) {
        edges.push(DependencyEdgeSchema.parse({ from: file, to: target, kind }));
      }
    }
  };
  collect(JS_IMPORT_PATTERN, "import");
  collect(JS_EXPORT_FROM_PATTERN, "import");
  collect(JS_REQUIRE_PATTERN, "call");
  return edges;
}

// ---------------------------------------------------------------------------
// Python heuristic parser
// ---------------------------------------------------------------------------

const PY_SYMBOL_PATTERN =
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)|^\s*class\s+([A-Za-z_]\w*)/;

function pySymbols(content: string, file: string): SymbolInfo[] {
  const symbols: SymbolInfo[] = [];
  content.split("\n").forEach((line, i) => {
    const m = PY_SYMBOL_PATTERN.exec(line);
    if (!m) return;
    const name = m[1] ?? m[2];
    if (name === undefined) return;
    symbols.push(
      SymbolInfoSchema.parse({
        name,
        kind: m[2] !== undefined ? "class" : "function",
        file,
        line: i + 1,
        endLine: i + 1,
        signature: line.trim()
      })
    );
  });
  return symbols;
}

function pyDependencies(content: string, file: string): DependencyEdge[] {
  const edges: DependencyEdge[] = [];
  content.split("\n").forEach((line) => {
    const imp = /^\s*import\s+([A-Za-z_.][\w.]*)/.exec(line);
    if (imp && imp[1] !== undefined) {
      edges.push({ from: file, to: imp[1], kind: "import" });
      return;
    }
    const from = /^\s*from\s+([A-Za-z_.][\w.]*)\s+import/.exec(line);
    if (from && from[1] !== undefined) {
      edges.push({ from: file, to: from[1], kind: "import" });
    }
  });
  return edges;
}

// ---------------------------------------------------------------------------
// Plain-text languages (json, markdown) — no symbols, no dependencies.
// ---------------------------------------------------------------------------

const plainParser = (language: string, extensions: readonly string[]): LanguageParser => ({
  language,
  extensions,
  extractSymbols: () => [],
  extractDependencies: () => []
});

registerParser({
  language: "typescript",
  extensions: [".ts", ".mts", ".cts"],
  extractSymbols: jsSymbols,
  extractDependencies: jsDependencies
});
registerParser({
  language: "tsx",
  extensions: [".tsx"],
  extractSymbols: jsSymbols,
  extractDependencies: jsDependencies
});
registerParser({
  language: "javascript",
  extensions: [".js", ".mjs", ".cjs", ".jsx"],
  extractSymbols: jsSymbols,
  extractDependencies: jsDependencies
});
registerParser(plainParser("json", [".json"]));
registerParser(plainParser("markdown", [".md", ".markdown"]));
registerParser({
  language: "python",
  extensions: [".py"],
  extractSymbols: pySymbols,
  extractDependencies: pyDependencies
});
