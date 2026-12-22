import katex from "katex";
import { Fragment, memo, type ReactNode, useMemo } from "react";
import { api } from "../api";

interface MarkdownMathProps {
  content: string;
  className?: string;
}

function openLink(url: string) {
  if (!/^https?:\/\//i.test(url.trim())) return;
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    void api.openExternalUrl(url).catch(() => {});
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type LangFamily = "c-like" | "python" | "sql" | "bash" | "json" | "markup" | "css" | "plain";

const LANG_ALIASES: Record<string, { label: string; family: LangFamily }> = {
  py: { label: "python", family: "python" },
  python: { label: "python", family: "python" },
  rs: { label: "rust", family: "c-like" },
  rust: { label: "rust", family: "c-like" },
  js: { label: "js", family: "c-like" },
  jsx: { label: "jsx", family: "c-like" },
  javascript: { label: "js", family: "c-like" },
  ts: { label: "ts", family: "c-like" },
  tsx: { label: "tsx", family: "c-like" },
  typescript: { label: "ts", family: "c-like" },
  c: { label: "c", family: "c-like" },
  h: { label: "c", family: "c-like" },
  cpp: { label: "cpp", family: "c-like" },
  "c++": { label: "cpp", family: "c-like" },
  hpp: { label: "cpp", family: "c-like" },
  java: { label: "java", family: "c-like" },
  go: { label: "go", family: "c-like" },
  golang: { label: "go", family: "c-like" },
  sql: { label: "sql", family: "sql" },
  sh: { label: "bash", family: "bash" },
  bash: { label: "bash", family: "bash" },
  zsh: { label: "bash", family: "bash" },
  shell: { label: "bash", family: "bash" },
  json: { label: "json", family: "json" },
  html: { label: "html", family: "markup" },
  xml: { label: "xml", family: "markup" },
  svg: { label: "svg", family: "markup" },
  css: { label: "css", family: "css" },
  scss: { label: "scss", family: "css" },
};

const KEYWORDS_BY_FAMILY: Record<string, Set<string>> = {
  "c-like": new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "crate",
    "default", "defer", "do", "else", "enum", "export", "extends", "extern", "false", "finally",
    "fn", "for", "from", "func", "function", "go", "if", "impl", "import", "in", "interface",
    "let", "loop", "match", "mod", "move", "mut", "namespace", "new", "nil", "null", "package",
    "private", "protected", "pub", "public", "range", "ref", "return", "select", "self", "Self",
    "static", "struct", "super", "switch", "template", "this", "throw", "trait", "true", "try",
    "type", "typedef", "typeof", "undefined", "unsafe", "use", "var", "void", "where", "while",
    "yield", "auto", "bool", "char", "double", "f32", "f64", "float", "i8", "i16", "i32", "i64",
    "int", "isize", "long", "short", "str", "string", "u8", "u16", "u32", "u64", "usize",
  ]),
  python: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif",
    "else", "except", "False", "finally", "for", "from", "global", "if", "import", "in", "is",
    "lambda", "None", "nonlocal", "not", "or", "pass", "raise", "return", "True", "try", "while",
    "with", "yield", "self", "match", "case",
  ]),
  sql: new Set([
    "select", "from", "where", "insert", "into", "values", "update", "set", "delete", "create",
    "table", "index", "if", "not", "exists", "drop", "alter", "join", "left", "right", "inner",
    "outer", "on", "group", "by", "order", "asc", "desc", "limit", "offset", "having", "as",
    "and", "or", "in", "is", "null", "true", "false", "distinct", "count", "sum", "avg", "min",
    "max", "union", "all", "primary", "key", "foreign", "references", "default", "case", "when",
    "then", "else", "end",
  ]),
  bash: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until", "case",
    "esac", "function", "return", "export", "local", "echo", "exit", "cd", "pwd", "ls", "rm",
    "cp", "mv", "mkdir", "grep", "sed", "awk", "curl", "true", "false", "sudo", "set",
  ]),
  json: new Set(["true", "false", "null"]),
};

function tokenizeCode(code: string, langRaw: string, keyPrefix: string): { nodes: ReactNode[]; label: string } {
  const cleanLang = langRaw.trim().toLowerCase().split(/\s+/)[0] ?? "";
  const spec = LANG_ALIASES[cleanLang];
  if (!spec || spec.family === "plain") {
    return { nodes: [code], label: cleanLang };
  }
  const { family, label } = spec;
  const nodes: ReactNode[] = [];
  let seq = 0;

  // Build XSS-safe single-pass tokenizer emitting only React text/span elements (no HTML injection).
  let pattern: RegExp;
  if (family === "markup") {
    pattern = /(<!--[\s\S]*?-->|<\/?[A-Za-z][\w:-]*|\/?>|"[^"]*"|'[^']*'|\b[\w:-]+(?==))/g;
  } else if (family === "css") {
    pattern = /(\/\*[\s\S]*?\*\/|"[^"]*"|'[^']*'|#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms)?\b|[a-z-]+(?=\s*:)|@[a-z-]+|\.[A-Za-z_-][\w-]*)/g;
  } else if (family === "python" || family === "bash") {
    pattern = /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@[A-Za-z_]\w*|\$[A-Za-z_]\w*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*(?=\s*\()|\b[A-Za-z_]\w*\b)/g;
  } else if (family === "sql") {
    pattern = /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:\\.|[^"\\])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
  } else if (family === "json") {
    pattern = /("(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b(?:true|false|null)\b)/g;
  } else {
    // c-like: Rust, JS/TS, C/C++, Java, Go
    pattern = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#\s*[a-z]+|\b[A-Za-z_]\w*!|\b\d+(?:_\d+)*(?:\.\d+)?(?:[uif]\d+|L|f)?\b|\b[A-Za-z_]\w*(?=\s*\()|\b[A-Za-z_]\w*\b)/g;
  }

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const kw = KEYWORDS_BY_FAMILY[family];

  while ((match = pattern.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }
    const tok = match[0];
    let cls: string | null = null;

    if (family === "markup") {
      if (tok.startsWith("<!--")) cls = "sn-tok-comment";
      else if (tok.startsWith("<") || tok.endsWith(">")) cls = "sn-tok-keyword";
      else if (tok.startsWith('"') || tok.startsWith("'")) cls = "sn-tok-string";
      else cls = "sn-tok-fn";
    } else if (family === "css") {
      if (tok.startsWith("/*")) cls = "sn-tok-comment";
      else if (tok.startsWith('"') || tok.startsWith("'")) cls = "sn-tok-string";
      else if (tok.startsWith("@")) cls = "sn-tok-macro";
      else if (tok.startsWith(".")) cls = "sn-tok-type";
      else if (tok.startsWith("#") || /^\d/.test(tok)) cls = "sn-tok-number";
      else cls = "sn-tok-fn";
    } else if (family === "json") {
      if (tok.startsWith('"')) {
        cls = code.slice(pattern.lastIndex).match(/^\s*:/) ? "sn-tok-fn" : "sn-tok-string";
      } else if (kw?.has(tok)) cls = "sn-tok-keyword";
      else cls = "sn-tok-number";
    } else if (
      tok.startsWith("//") ||
      tok.startsWith("/*") ||
      (family === "sql" && tok.startsWith("--")) ||
      ((family === "python" || family === "bash") && tok.startsWith("#"))
    ) {
      cls = "sn-tok-comment";
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      cls = "sn-tok-string";
    } else if (tok.startsWith("@") || (family === "c-like" && (tok.startsWith("#") || tok.endsWith("!")))) {
      cls = "sn-tok-macro";
    } else if (family === "bash" && tok.startsWith("$")) {
      cls = "sn-tok-type";
    } else if (/^\d/.test(tok)) {
      cls = "sn-tok-number";
    } else if (kw?.has(family === "sql" ? tok.toLowerCase() : tok)) {
      cls = "sn-tok-keyword";
    } else if (family !== "sql" && /^[A-Z][A-Za-z0-9_]*$/.test(tok)) {
      cls = "sn-tok-type";
    } else if (family !== "sql" && code.slice(pattern.lastIndex).match(/^\s*\(/)) {
      cls = "sn-tok-fn";
    }

    if (cls) {
      nodes.push(
        <span key={`${keyPrefix}-${seq++}`} className={cls}>
          {tok}
        </span>,
      );
    } else {
      nodes.push(tok);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }
  return { nodes, label };
}

function renderKatexHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      maxExpand: 500,
      maxSize: 100,
    });
  } catch {
    return escapeHtml(tex);
  }
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Match inline code, $$inline-display$$, $inline-math$, [label](url), **bold**, *italic*, or bare https?:// links
  const pattern =
    /(`[^`]+`|\$\$[^$\n]+\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|https?:\/\/[^\s<>"')]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}-${seq++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={k} className="sn-md-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("$$") && token.endsWith("$$")) {
      const html = renderKatexHtml(token.slice(2, -2), true);
      nodes.push(
        <span
          key={k}
          className="sn-katex-block"
          dangerouslySetInnerHTML={{ __html: html }}
        />,
      );
    } else if (token.startsWith("$") && token.endsWith("$")) {
      const html = renderKatexHtml(token.slice(1, -1), false);
      nodes.push(
        <span
          key={k}
          className="sn-katex-inline"
          dangerouslySetInnerHTML={{ __html: html }}
        />,
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        nodes.push(
          <a
            key={k}
            href={href}
            className="sn-md-link"
            onClick={(e) => {
              e.preventDefault();
              openLink(href);
            }}
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={k}>{renderInline(token.slice(2, -2), k)}</strong>);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={k}>{renderInline(token.slice(1, -1), k)}</em>);
    } else if (/^https?:\/\//.test(token)) {
      nodes.push(
        <a
          key={k}
          href={token}
          className="sn-md-link"
          onClick={(e) => {
            e.preventDefault();
            openLink(token);
          }}
        >
          {token}
        </a>,
      );
    } else {
      nodes.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export const MarkdownMath = memo(function MarkdownMath({
  content,
  className,
}: MarkdownMathProps) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const blocks: ReactNode[] = [];
    let i = 0;
    let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block ```lang
    if (trimmed.startsWith("```")) {
      const langRaw = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const curKey = blockKey++;
      const { nodes, label } = tokenizeCode(codeLines.join("\n"), langRaw, `code-${curKey}`);
      blocks.push(
        <div key={`b-${curKey}`} className="sn-md-pre-wrap">
          {label && <span className="sn-md-lang-badge">{label}</span>}
          <pre className="sn-md-pre">
            <code>{nodes}</code>
          </pre>
        </div>,
      );
      continue;
    }

    // Display math block $$ ... $$
    if (trimmed.startsWith("$$")) {
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        const html = renderKatexHtml(trimmed.slice(2, -2), true);
        blocks.push(
          <div
            key={`b-${blockKey++}`}
            className="sn-katex-block"
            dangerouslySetInnerHTML={{ __html: html }}
          />,
        );
        i += 1;
        continue;
      }
      const mathLines: string[] = [trimmed.slice(2)];
      i += 1;
      while (i < lines.length && !lines[i].trim().endsWith("$$")) {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        const endLine = lines[i].trim();
        mathLines.push(endLine.slice(0, -2));
        i += 1;
      }
      const html = renderKatexHtml(mathLines.join("\n"), true);
      blocks.push(
        <div
          key={`b-${blockKey++}`}
          className="sn-katex-block"
          dangerouslySetInnerHTML={{ __html: html }}
        />,
      );
      continue;
    }

    // Headings # .. ####
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = renderInline(headingMatch[2], `h-${blockKey}`);
      const Tag = level === 1 ? "h2" : level === 2 ? "h3" : "h4";
      blocks.push(
        <Tag key={`b-${blockKey++}`} className={`sn-md-h${level}`}>
          {body}
        </Tag>,
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote key={`b-${blockKey++}`} className="sn-md-quote">
          {quoteLines.map((ql, idx) => (
            <p key={idx}>{renderInline(ql, `q-${blockKey}-${idx}`)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={`b-${blockKey++}`} className="sn-md-ul">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ul-${blockKey}-${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`b-${blockKey++}`} className="sn-md-ol">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ol-${blockKey}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect until blank line or block syntax)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("$$") &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`b-${blockKey++}`} className="sn-md-p">
        {paraLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 && " "}
            {renderInline(pl, `p-${blockKey}-${idx}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

    return blocks;
  }, [content]);

  return <div className={`sn-md-body ${className ?? ""}`}>{blocks}</div>;
});
