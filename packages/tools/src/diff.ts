/**
 * Computes a minimal line-based unified diff between two texts.
 * Zero dependencies; uses a simple LCS over lines which is adequate
 * for agent-scale file edits.
 */
export function unifiedDiff(
  oldText: string,
  newText: string,
  filePath: string
): string {
  const oldLines = oldText.length === 0 ? [] : oldText.split(/\r?\n/);
  const newLines = newText.length === 0 ? [] : newText.split(/\r?\n/);

  const lcs = lcsMatrix(oldLines, newLines);
  const hunks = buildHunks(oldLines, newLines, lcs);

  if (hunks.length === 0) return "";

  return hunks
    .map((hunk) => {
      const header = `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`;
      const body = hunk.lines.map((l) => `${l.kind}${l.text}`).join("\n");
      return `--- a/${filePath}\n+++ b/${filePath}\n${header}\n${body}`;
    })
    .join("\n");
}

interface DiffLine {
  kind: " " | "-" | "+";
  text: string;
}

interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

function lcsMatrix(a: string[], b: string[]): number[][] {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0)
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i]![j] =
        a[i] === b[j]
          ? (dp[i + 1]![j + 1] ?? 0) + 1
          : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
    }
  }
  return dp;
}

const CONTEXT_LINES = 3;

function buildHunks(a: string[], b: string[], dp: number[][]): Hunk[] {
  const diffLines: DiffLine[] = [];
  let i = 0;
  let j = 0;

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      diffLines.push({ kind: " ", text: a[i]! });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      diffLines.push({ kind: "-", text: a[i]! });
      i += 1;
    } else {
      diffLines.push({ kind: "+", text: b[j]! });
      j += 1;
    }
  }
  while (i < a.length) {
    diffLines.push({ kind: "-", text: a[i]! });
    i += 1;
  }
  while (j < b.length) {
    diffLines.push({ kind: "+", text: b[j]! });
    j += 1;
  }

  const hunks: Hunk[] = [];
  let idx = 0;
  while (idx < diffLines.length) {
    if (diffLines[idx]!.kind === " ") {
      idx += 1;
      continue;
    }
    const start = Math.max(0, idx - CONTEXT_LINES);
    let end = idx;
    while (end < diffLines.length) {
      if (diffLines[end]!.kind === " ") {
        // Look ahead: if only context until next change is small, extend.
        let lookahead = end;
        while (lookahead < diffLines.length && diffLines[lookahead]!.kind === " ") {
          lookahead += 1;
        }
        if (lookahead - end > 2 * CONTEXT_LINES) break;
        end = lookahead;
        if (end >= diffLines.length) break;
        continue;
      }
      end += 1;
    }
    const sliceEnd = Math.min(diffLines.length, end + CONTEXT_LINES);
    const slice = diffLines.slice(start, sliceEnd).filter(
      (l) => !(l.kind === " " && l.text === "" && sliceEnd === diffLines.length)
    );

    let oldStart = 1;
    let newStart = 1;
    for (let k = 0; k < start; k += 1) {
      const line = diffLines[k]!;
      if (line.kind === " " || line.kind === "-") oldStart += 1;
      if (line.kind === " " || line.kind === "+") newStart += 1;
    }

    hunks.push({
      oldStart,
      newStart,
      oldCount: slice.filter((l) => l.kind !== "+").length,
      newCount: slice.filter((l) => l.kind !== "-").length,
      lines: slice
    });
    idx = sliceEnd;
  }

  return hunks;
}
