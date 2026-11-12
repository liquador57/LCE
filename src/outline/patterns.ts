// Line-oriented, regex-based symbol finding. No parser: first every comment and the inside of
// every string is blanked with spaces (keeping each newline and character position, so line
// numbers stay exact), then simple patterns are tried on each line. It is "good enough" outline
// extraction, not a compiler: odd formatting can be missed, and that is fine.

import type { Lang, OutlineSymbol } from "./outline";

// ---------------------------------------------------------------------------------------------
// Step 1: blank comments and string contents
// ---------------------------------------------------------------------------------------------

type Rules = {
  hashComment: boolean; // `# …` (Python)
  slashComments: boolean; // `// …` and `/* … */`
  singleIsString: boolean; // 'x' is a string (JS, Python) rather than a char literal
  triple: boolean; // """…""" and '''…''' (Python)
  backtick: boolean; // `…` (JS template literal, Go raw string)
  rustRaw: boolean; // r"…" and r#"…"#
  verbatim: boolean; // C# @"…"
};

const NONE: Rules = {
  hashComment: false,
  slashComments: true,
  singleIsString: false,
  triple: false,
  backtick: false,
  rustRaw: false,
  verbatim: false,
};
const RULES: Record<Lang, Rules> = {
  js: { ...NONE, singleIsString: true, backtick: true },
  py: { ...NONE, hashComment: true, slashComments: false, singleIsString: true, triple: true },
  c: NONE,
  cpp: NONE,
  cs: { ...NONE, verbatim: true },
  java: NONE,
  go: { ...NONE, backtick: true },
  rust: { ...NONE, rustRaw: true },
};

// A complete char literal such as 'a', '\n', '\u{1F600}'. Anything else (a Rust lifetime
// like 'a, a C++ digit separator) is left alone instead of swallowing code.
const CHAR_LITERAL = /'(?:\\.[^'\n]*|[^'\\\n])'/y;
const RUST_RAW_OPEN = /r(#*)"/y;
const isIdentChar = (ch: string | undefined): boolean => ch !== undefined && /[\w$]/.test(ch);

/** Returns `text` with comments and string/char contents replaced by spaces (newlines kept). */
export function blankNonCode(text: string, lang: Lang): string {
  const r = RULES[lang];
  const n = text.length;
  const parts: string[] = [];
  let kept = 0; // text before this index is already in `parts`

  /** Blanks text[from, to): flushes the untouched code before it, then appends spaces. */
  const erase = (from: number, to: number): void => {
    if (to <= from) return;
    parts.push(text.slice(kept, from));
    parts.push(text.slice(from, to).replace(/[^\r\n]/g, " "));
    kept = to;
  };

  /** Blanks from `i` up to (not including) the end of the line; returns the new position. */
  const eraseToLineEnd = (i: number): number => {
    const end = text.indexOf("\n", i);
    const stop = end < 0 ? n : end;
    erase(i, stop);
    return stop;
  };

  let i = 0;
  while (i < n) {
    const ch = text[i] as string;
    const next = text[i + 1];

    if (r.hashComment && ch === "#") {
      i = eraseToLineEnd(i);
    } else if (r.slashComments && ch === "/" && next === "/") {
      i = eraseToLineEnd(i);
    } else if (r.slashComments && ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      erase(i, stop);
      i = stop;
    } else if (r.triple && (ch === '"' || ch === "'") && text.startsWith(ch.repeat(3), i)) {
      const q = ch.repeat(3);
      const end = text.indexOf(q, i + 3);
      erase(i + 3, end < 0 ? n : end); // keep the quotes, blank what is inside
      i = end < 0 ? n : end + 3;
    } else if (
      r.rustRaw &&
      ch === "r" &&
      !isIdentChar(text[i - 1]) &&
      matchesAt(RUST_RAW_OPEN, text, i)
    ) {
      // r"…" or r#"…"#: the body ends at a quote followed by the same number of hashes.
      RUST_RAW_OPEN.lastIndex = i;
      const hashes = (RUST_RAW_OPEN.exec(text) as RegExpExecArray)[1] as string;
      const close = '"' + hashes;
      const bodyStart = i + 2 + hashes.length; // r + hashes + opening quote
      const end = text.indexOf(close, bodyStart);
      erase(bodyStart, end < 0 ? n : end);
      i = end < 0 ? n : end + close.length;
    } else if (ch === '"' || (ch === "'" && r.singleIsString)) {
      const verbatim = r.verbatim && ch === '"' && text[i - 1] === "@";
      let j = i + 1;
      while (j < n) {
        const c = text[j];
        if (verbatim) {
          if (c === '"') {
            if (text[j + 1] === '"') {
              j += 2;
              continue;
            } // "" is an escaped quote
            break;
          }
          j++;
        } else if (c === "\\") {
          j += 2; // skip the escaped character (even a quote)
        } else if (c === ch || c === "\n") {
          break; // closing quote, or an unterminated string ends at the line end
        } else {
          j++;
        }
      }
      const stop = Math.min(j, n);
      erase(i + 1, stop);
      i = text[stop] === ch ? stop + 1 : stop;
    } else if (ch === "'") {
      // Char literal languages: blank only if it is a complete literal.
      CHAR_LITERAL.lastIndex = i;
      const m = CHAR_LITERAL.exec(text);
      if (m) {
        erase(i + 1, i + m[0].length - 1);
        i += m[0].length;
      } else {
        i++;
      }
    } else if (ch === "`" && r.backtick) {
      // Template literal / raw string: runs to the next backtick, possibly over many lines.
      // `${ … }` nesting is deliberately not parsed.
      let j = i + 1;
      while (j < n && text[j] !== "`") j += text[j] === "\\" ? 2 : 1;
      const stop = Math.min(j, n);
      erase(i + 1, stop);
      i = stop + 1;
    } else {
      i++;
    }
  }
  parts.push(text.slice(kept));
  return parts.join("");
}

// ---------------------------------------------------------------------------------------------
// Step 2: per-language patterns
// ---------------------------------------------------------------------------------------------

/** Lines longer than this (minified code) are skipped: nothing useful lives there. */
const MAX_LINE = 1000;

/** Words that look like `name(` … `{` but are statements. */
const CONTROL = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "function",
  "else",
  "try",
  "finally",
  "do",
  "with",
  "new",
  "typeof",
  "sizeof",
  "await",
  "throw",
  "delete",
  "synchronized",
  "using",
  "lock",
  "foreach",
  "fixed",
  "when",
  "case",
  "yield",
  "super",
  "this",
  "defined",
  "elif",
]);
/** Words that, appearing in a declaration's prefix, show it is a statement instead. */
const STATEMENT_PREFIX =
  /\b(?:return|else|new|throw|case|delete|await|yield|goto|sizeof|typedef)\b/;

/** The cleaned file: whole text, its lines, and the offset where each line starts. */
type Source = { text: string; lines: string[]; starts: number[] };

/**
 * Index of the `)` matching the `(` at `open`, or -1. Gives up after 500 characters, at a `;`,
 * or at 8 levels of nesting: real signatures are shorter and shallower, and the limits stop
 * hostile files (200k unclosed `(`) from costing seconds.
 */
function closeParen(text: string, open: number): number {
  let depth = 0;
  const limit = Math.min(text.length, open + 500);
  for (let i = open; i < limit; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 40) {
      if (++depth > 8) return -1; // (
    } else if (ch === 41) {
      if (--depth === 0) return i; // )
    } else if (ch === 59) {
      return -1; // ; ends a statement
    }
  }
  return -1;
}

/** True if the sticky regex `re` matches in `text` right at `index`. */
function matchesAt(re: RegExp, text: string, index: number): boolean {
  re.lastIndex = index;
  return re.test(text);
}

const sym = (kind: OutlineSymbol["kind"], name: string, line: number): OutlineSymbol => ({
  kind,
  name,
  line,
});

/** Runs `visit` for every line short enough to be worth matching (1-based line numbers). */
function eachLine(src: Source, visit: (line: string, no: number, start: number) => void): void {
  for (let i = 0; i < src.lines.length; i++) {
    const line = src.lines[i] as string;
    if (line.length <= MAX_LINE) visit(line, i + 1, src.starts[i] as number);
  }
}

// ---- JS / TS ----
const JS_FUNCTION =
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)/;
const JS_CLASS =
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/;
const JS_ARROW =
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|(?:<[^>]*>\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]*)?=>)/;
const JS_METHOD =
  /^\s+(?:(?:static|async|get|set|public|private|protected|readonly|override|abstract)\s+)*\*?\s*([A-Za-z_$#][\w$]*)\s*(?:<[^>]*>)?\s*\(/;
// After a method's `)`: optional `: ReturnType`, then the body's `{`.
const JS_BODY = /\s*(?::[^{;=]*)?\{/y;

function scanJs(src: Source): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  eachLine(src, (line, no, start) => {
    let m = JS_FUNCTION.exec(line);
    if (m) return void out.push(sym("function", m[1] as string, no));
    m = JS_CLASS.exec(line);
    if (m) return void out.push(sym("class", m[1] as string, no));
    m = JS_ARROW.exec(line);
    if (m) return void out.push(sym("function", m[1] as string, no));
    m = JS_METHOD.exec(line);
    if (m && !CONTROL.has(m[1] as string)) {
      const close = closeParen(src.text, start + m[0].length - 1);
      if (close >= 0 && matchesAt(JS_BODY, src.text, close + 1))
        out.push(sym("function", m[1] as string, no));
    }
  });
  return out;
}

// ---- Python ----
const PY_DEF = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;
const PY_CLASS = /^\s*class\s+([A-Za-z_]\w*)/;

function scanPy(src: Source): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  eachLine(src, (line, no) => {
    const d = PY_DEF.exec(line);
    if (d) return void out.push(sym("function", d[1] as string, no));
    const c = PY_CLASS.exec(line);
    if (c) out.push(sym("class", c[1] as string, no));
  });
  return out;
}

// ---- C / C++ ----
const C_TYPE =
  /^\s*(?:typedef\s+)?(?:struct|class|union|enum(?:\s+class|\s+struct)?)\s+([A-Za-z_]\w*)/;
// Up to the `{` that opens the type body; a `;`, `(` or `=` first means it is not a definition.
const C_TYPE_BODY = /[^;{}()=]*\{/y;
const C_FUNC = /^\s*((?:[A-Za-z_][\w:<>,*&~\s]*?[\s*&])?)((?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*)\s*\(/;
// After `)`: qualifiers, optional `-> T` and constructor initialiser list, then `{`.
const C_BODY = /(?:\s|const|noexcept|override|final|volatile|&&?)*(?:->\s*[^{;]+)?(?::[^{;]*)?\{/y;

function scanC(src: Source, cpp: boolean): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  const typeNames = new Set<string>(); // lets C++ recognise `Widget(int x) {` as a constructor
  eachLine(src, (line, no, start) => {
    const t = C_TYPE.exec(line);
    if (t && matchesAt(C_TYPE_BODY, src.text, start + t[0].length)) {
      typeNames.add(t[1] as string);
      return void out.push(sym("class", t[1] as string, no));
    }
    const m = C_FUNC.exec(line);
    if (!m) return;
    const prefix = (m[1] as string).trim();
    const name = m[2] as string;
    const base = name.slice(name.lastIndexOf(":") + 1).replace(/^~/, "");
    if (CONTROL.has(name) || STATEMENT_PREFIX.test(prefix)) return;
    // Without a return type only C++ constructors/destructors/qualified names are accepted;
    // otherwise `FOREACH(x) {` style macros would count as functions.
    if (
      prefix === "" &&
      !(cpp && (name.includes("::") || name.startsWith("~") || typeNames.has(base)))
    )
      return;
    const close = closeParen(src.text, start + m[0].length - 1);
    if (close >= 0 && matchesAt(C_BODY, src.text, close + 1)) out.push(sym("function", name, no));
  });
  return out;
}

// ---- C# / Java ----
const CJ_TYPE =
  /^\s*(?:@\w+\s+)*(?:(?:public|private|protected|internal|static|abstract|sealed|final|partial|readonly|unsafe|new|strictfp)\s+)*(?:class|interface|enum|record|struct)\s+([A-Za-z_]\w*)/;
const CJ_METHOD =
  /^\s*(?:@\w+(?:\([^)]*\))?\s+)*([A-Za-z_][\w.<>[\],?\s]*?\s+)([A-Za-z_]\w*)\s*(?:<[^>()]*>\s*)?\(/;
// After `)`: throws/where clauses and `: base(...)` calls, then a body `{` or C# `=>`.
const CJ_BODY =
  /\s*(?:throws\s+[\w.,\s]+?)?\s*(?:where\s+[^{;=]+?)?\s*(?::\s*(?:base|this)\s*\([^)]*\)\s*)?(?:=>|\{)/y;

function scanCsJava(src: Source): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  eachLine(src, (line, no, start) => {
    const t = CJ_TYPE.exec(line);
    if (t) return void out.push(sym("class", t[1] as string, no));
    const m = CJ_METHOD.exec(line);
    if (!m) return;
    const name = m[2] as string;
    if (CONTROL.has(name) || STATEMENT_PREFIX.test(m[1] as string)) return;
    const close = closeParen(src.text, start + m[0].length - 1);
    if (close >= 0 && matchesAt(CJ_BODY, src.text, close + 1)) out.push(sym("function", name, no));
  });
  return out;
}

// ---- Go ----
const GO_FUNC = /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*[[(]/;
const GO_TYPE = /^type\s+([A-Za-z_]\w*)(?:\[[^\]]*\])?\s+(?:struct|interface)\b/;

function scanGo(src: Source): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  eachLine(src, (line, no) => {
    const f = GO_FUNC.exec(line);
    if (f) return void out.push(sym("function", f[1] as string, no));
    const t = GO_TYPE.exec(line);
    if (t) out.push(sym("class", t[1] as string, no));
  });
  return out;
}

// ---- Rust ----
const RS_FN =
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)/;
const RS_TYPE = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union)\s+([A-Za-z_]\w*)/;
// Generic parameter lists, allowing one level of nesting: <T: Into<String>>
const GEN = "<(?:[^<>]|<[^<>]*>)*>";
const RS_IMPL = new RegExp(
  `^\\s*(?:unsafe\\s+)?impl(?:${GEN})?\\s+(?:(!?[\\w:]+)(?:${GEN})?\\s+for\\s+)?&?(?:mut\\s+)?([A-Za-z_][\\w:]*)`,
);

function scanRust(src: Source): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  eachLine(src, (line, no) => {
    const f = RS_FN.exec(line);
    if (f) return void out.push(sym("function", f[1] as string, no));
    const t = RS_TYPE.exec(line);
    if (t) return void out.push(sym("class", t[1] as string, no));
    const i = RS_IMPL.exec(line);
    if (i) out.push(sym("class", i[1] ? `impl ${i[1]} for ${i[2]}` : `impl ${i[2]}`, no));
  });
  return out;
}

// ---------------------------------------------------------------------------------------------

/** Finds functions/classes in `text` for a supported language, in file order, without duplicates. */
export function scanSymbols(text: string, lang: Lang): OutlineSymbol[] {
  const clean = blankNonCode(text, lang);
  const lines = clean.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const l of lines) {
    starts.push(offset);
    offset += l.length + 1;
  }
  const src: Source = { text: clean, lines, starts };

  let found: OutlineSymbol[];
  switch (lang) {
    case "js":
      found = scanJs(src);
      break;
    case "py":
      found = scanPy(src);
      break;
    case "c":
      found = scanC(src, false);
      break;
    case "cpp":
      found = scanC(src, true);
      break;
    case "cs":
    case "java":
      found = scanCsJava(src);
      break;
    case "go":
      found = scanGo(src);
      break;
    case "rust":
      found = scanRust(src);
      break;
  }

  // Lines are visited in order, so `found` is already sorted; only drop repeats.
  const seen = new Set<string>();
  return found.filter((s) => {
    const key = `${s.line}\0${s.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
