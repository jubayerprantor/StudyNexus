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

    // Fenced code block ```
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={`b-${blockKey++}`} className="sn-md-pre">
          <code>{codeLines.join("\n")}</code>
        </pre>,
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
