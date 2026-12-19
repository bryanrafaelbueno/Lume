import { parseInlineMarkdown } from "@lume/core";
import { Fragment, type ReactNode } from "react";
import { EquationDisplay } from "./BlockContent";
import { Icon } from "./Icon";

interface MdListItem {
  depth: number;
  text: string;
  checked?: boolean;
}

type MdBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "code"; language: string; code: string }
  | { kind: "quote"; text: string }
  | { kind: "divider" }
  | { kind: "list"; ordered: boolean; task: boolean; items: MdListItem[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "image"; alt: string; url: string }
  | { kind: "equation"; expression: string };

function safeUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^(?:https?:|mailto:)/i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (value.startsWith("#")) return value;
  return null;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function parseMarkdown(content: string): MdBlock[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let index = 0;
  const listPattern = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  while (index < lines.length) {
    const raw = lines[index]!;
    const trimmed = raw.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }
    const fence = /^\s*```(.*)$/.exec(raw);
    if (fence) {
      const language = fence[1]!.trim();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index]!)) {
        code.push(lines[index]!);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ kind: "code", language, code: code.join("\n") });
      continue;
    }
    const heading = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(raw);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1]!.length, text: heading[2]! });
      index += 1;
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) {
      blocks.push({ kind: "divider" });
      index += 1;
      continue;
    }
    const equation = /^\s*\$\$(.+?)\$\$\s*$/.exec(raw);
    if (equation) {
      blocks.push({ kind: "equation", expression: equation[1]! });
      index += 1;
      continue;
    }
    const image = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/.exec(raw);
    if (image) {
      const url = safeUrl(image[2]!);
      if (url) blocks.push({ kind: "image", alt: image[1]!, url });
      index += 1;
      continue;
    }
    if (raw.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1]!)) {
      const rows: string[][] = [splitTableRow(raw)];
      index += 2;
      while (index < lines.length && lines[index]!.trim() !== "" && lines[index]!.includes("|")) {
        rows.push(splitTableRow(lines[index]!));
        index += 1;
      }
      blocks.push({ kind: "table", rows });
      continue;
    }
    if (/^\s*>\s?/.test(raw)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index]!)) {
        quote.push(lines[index]!.replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({ kind: "quote", text: quote.join("\n") });
      continue;
    }
    const listItem = listPattern.exec(raw);
    if (listItem) {
      const ordered = /^\d/.test(listItem[2]!);
      const items: MdListItem[] = [];
      let task = false;
      while (index < lines.length) {
        const match = listPattern.exec(lines[index]!);
        if (!match) break;
        const itemOrdered = /^\d/.test(match[2]!);
        if (itemOrdered !== ordered) break;
        const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(match[3]!);
        if (taskMatch) task = true;
        items.push({
          depth: Math.min(4, Math.floor(match[1]!.replace(/\t/g, "  ").length / 2)),
          text: taskMatch ? taskMatch[2]! : match[3]!,
          checked: taskMatch ? taskMatch[1]!.toLowerCase() === "x" : undefined,
        });
        index += 1;
      }
      blocks.push({ kind: "list", ordered, task, items });
      continue;
    }
    const paragraph: string[] = [trimmed];
    index += 1;
    while (index < lines.length) {
      const next = lines[index]!;
      const nextTrimmed = next.trim();
      if (!nextTrimmed) break;
      if (
        /^\s*(?:```|#{1,6}\s|>\s?|[-*+]\s|\d+[.)]\s|!\[[^\]]*\]\([^)]+\)|\$\$.+\$\$)/.test(next) ||
        (next.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1]!))
      ) {
        break;
      }
      paragraph.push(nextTrimmed);
      index += 1;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}

function renderInline(text: string): ReactNode[] {
  const spans = parseInlineMarkdown(text);
  if (spans.length === 0) return [text];
  return spans.map((span, index) => {
    let node: ReactNode = span.text;
    if (span.annotations?.code) node = <code className="ai-md-code-inline">{node}</code>;
    if (span.annotations?.bold) node = <strong>{node}</strong>;
    if (span.annotations?.italic) node = <em>{node}</em>;
    if (span.annotations?.strikethrough) node = <del>{node}</del>;
    if (span.annotations?.underline) node = <u>{node}</u>;
    if (span.link?.url) {
      const href = safeUrl(span.link.url);
      if (href) {
        node = (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {node}
          </a>
        );
      }
    }
    return <Fragment key={index}>{node}</Fragment>;
  });
}

function renderList(block: Extract<MdBlock, { kind: "list" }>, key: number): ReactNode {
  const items = block.items.map((item, index) => {
    const content = block.task ? (
      <>
        <span
          className={`ai-md-check${item.checked ? " checked" : ""}`}
          aria-label={item.checked ? "Checked" : "Unchecked"}
          role="img"
        >
          {item.checked ? <Icon name="check" size={11} /> : null}
        </span>
        <span>{renderInline(item.text)}</span>
      </>
    ) : (
      renderInline(item.text)
    );
    return (
      <li key={index} style={{ marginLeft: item.depth * 16 }} className={block.task ? "ai-md-task-item" : undefined}>
        {content}
      </li>
    );
  });
  const className = `ai-md-list${block.task ? " ai-md-task-list" : ""}`;
  return block.ordered ? (
    <ol key={key} className={className}>
      {items}
    </ol>
  ) : (
    <ul key={key} className={className}>
      {items}
    </ul>
  );
}

function renderBlock(block: MdBlock, key: number): ReactNode {
  switch (block.kind) {
    case "heading": {
      const level = Math.min(6, Math.max(1, block.level));
      const Tag = `h${Math.min(6, level + 2)}` as "h3" | "h4" | "h5" | "h6";
      return (
        <Tag key={key} className={`ai-md-heading ai-md-h${level}`}>
          {renderInline(block.text)}
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p key={key} className="ai-md-paragraph">
          {renderInline(block.text)}
        </p>
      );
    case "code":
      return (
        <pre key={key} className="ai-md-code-block" data-language={block.language || undefined}>
          <code>{block.code}</code>
        </pre>
      );
    case "quote":
      return (
        <blockquote key={key} className="ai-md-quote">
          {block.text.split("\n").map((line, lineIndex) => (
            <Fragment key={lineIndex}>
              {lineIndex > 0 ? <br /> : null}
              {renderInline(line)}
            </Fragment>
          ))}
        </blockquote>
      );
    case "divider":
      return <hr key={key} className="ai-md-divider" />;
    case "list":
      return renderList(block, key);
    case "table":
      return (
        <div key={key} className="ai-md-table-wrap">
          <table className="ai-md-table">
            <thead>
              <tr>
                {(block.rows[0] ?? []).map((cell, cellIndex) => (
                  <th key={cellIndex}>{renderInline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.slice(1).map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>{renderInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "image":
      return <img key={key} className="ai-md-image" src={block.url} alt={block.alt} loading="lazy" />;
    case "equation":
      return (
        <div key={key} className="ai-md-equation">
          <EquationDisplay expression={block.expression} emptyLabel="Empty equation." />
        </div>
      );
    default:
      return null;
  }
}

/** Renders AI Markdown output safely without injecting HTML. */
export function MarkdownView(props: { content: string; className?: string }) {
  const blocks = parseMarkdown(props.content ?? "");
  return (
    <div className={`ai-markdown${props.className ? ` ${props.className}` : ""}`}>
      {blocks.map((block, index) => renderBlock(block, index))}
    </div>
  );
}
