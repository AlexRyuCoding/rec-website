// brief-print.css is the Daily Brief's PAPER, and only that. It is loaded
// with the dashboard whatever tab is on show, so one rule in it that is not
// scoped to a print of the brief would change how every other dashboard tab
// prints (or looks). This reads the file as text and holds it to that.
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

const FILE = join(__dirname, "brief-print.css");

const WHY =
  'brief-print.css must only style the printed Daily Brief: one rule that is not under @media print AND html[data-print="brief"] would change how every other dashboard tab prints. The @page rule lives in BriefPrint.tsx, so that it leaves with the sheet.';

interface Rule {
  // The selector, or the at-rule's prelude ("@media print").
  head: string;
  // The declarations, or the nested rules' text.
  body: string;
}

// The top-level rules of a stylesheet (comments taken out first). Enough
// CSS for this file: rules and at-rule blocks, no strings holding braces.
function topLevelRules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  let depth = 0;
  let head = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      if (depth === 0) {
        head = text.slice(start, i).trim();
        start = i + 1;
      }
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth < 0) throw new Error("unbalanced } in the stylesheet");
      if (depth === 0) {
        rules.push({ head, body: text.slice(start, i) });
        start = i + 1;
      }
    } else if (c === ";" && depth === 0) {
      // A statement at-rule (@import …;) or stray text.
      rules.push({ head: text.slice(start, i).trim(), body: "" });
      start = i + 1;
    }
  }
  if (depth !== 0) throw new Error("unbalanced { in the stylesheet");
  if (text.slice(start).trim()) {
    rules.push({ head: text.slice(start).trim(), body: "" });
  }
  return rules;
}

// A selector list split at its top-level commas (not those inside :is(…)).
function selectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(list.slice(start).trim());
  return out.filter(Boolean);
}

const SCOPED = /^(?::where\()?html\[data-print="brief"\]/;
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

// What is wrong with the stylesheet, one line each; [] = nothing.
function printCssProblems(css: string): string[] {
  const problems: string[] = [];
  if (/@page\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, ""))) {
    problems.push("an @page rule (it belongs in BriefPrint.tsx)");
  }
  const outside: string[] = [];
  for (const rule of topLevelRules(css)) {
    if (/^@media\s+print$/.test(squash(rule.head))) {
      for (const inner of topLevelRules(rule.body)) {
        if (inner.head.startsWith("@")) {
          problems.push(`an at-rule inside @media print: ${inner.head}`);
          continue;
        }
        for (const selector of selectors(inner.head)) {
          if (!SCOPED.test(selector)) {
            problems.push(
              `not scoped to html[data-print="brief"]: ${selector}`
            );
          }
        }
      }
    } else {
      outside.push(`${squash(rule.head)} { ${squash(rule.body)} }`);
    }
  }
  if (outside.length !== 1 || outside[0] !== ".bp-sheet { display: none; }") {
    problems.push(
      `outside @media print, only ".bp-sheet { display: none; }" — found: ${outside.join(" | ") || "nothing"}`
    );
  }
  return problems;
}

describe("brief-print.css", () => {
  it("styles nothing but a print of the Daily Brief", () => {
    const problems = printCssProblems(readFileSync(FILE, "utf8"));
    expect(problems, `${WHY}\n${problems.join("\n")}`).toEqual([]);
  });
});

describe("the guard itself", () => {
  const ok = `
    .bp-sheet { display: none; }
    @media print {
      html[data-print="brief"] .bp-sheet { display: block; }
      :where(html[data-print="brief"] .bp-sheet :is(h1, p)) { margin: 0; }
      html[data-print="brief"] [data-print-hide],
      html[data-print="brief"] .staff-backdrop { display: none !important; }
    }`;

  it("passes a stylesheet that keeps to the rule", () => {
    expect(printCssProblems(ok)).toEqual([]);
  });

  it("catches a rule outside @media print", () => {
    expect(printCssProblems(`${ok} main { padding: 0; }`)).toHaveLength(1);
    expect(
      printCssProblems(
        ok.replace("display: none; }", "display: none; color: red; }")
      )
    ).toHaveLength(1);
  });

  it("catches an unscoped selector inside @media print, even in a list", () => {
    expect(
      printCssProblems(
        ok.replace(
          'html[data-print="brief"] .staff-backdrop',
          ".staff-backdrop"
        )
      )
    ).toEqual(['not scoped to html[data-print="brief"]: .staff-backdrop']);
    expect(
      printCssProblems(
        `${ok} @media print { .min-h-screen { min-height: 0; } }`
      )
    ).toEqual(['not scoped to html[data-print="brief"]: .min-h-screen']);
  });

  it("catches an @page rule, anywhere", () => {
    expect(
      printCssProblems(`${ok} @media print { @page { size: letter; } }`).length
    ).toBeGreaterThan(0);
    expect(
      printCssProblems(`@page { margin: 0; } ${ok}`).length
    ).toBeGreaterThan(0);
  });

  it("is not fooled by a comment", () => {
    expect(printCssProblems(`/* main { padding: 0 } @page */ ${ok}`)).toEqual(
      []
    );
  });

  it("a nested media query is not allowed through unchecked", () => {
    expect(
      printCssProblems(
        `${ok} @media print { @media (min-width: 1px) { p { x: y; } } }`
      ).length
    ).toBeGreaterThan(0);
  });
});
