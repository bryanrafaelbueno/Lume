import type { CSSProperties, MouseEvent } from "react";
import { Link } from "../navigation";
import type { Block } from "../types";
import { Icon } from "./Icon";

export interface TocHeading {
  blockId: string;
  level: 1 | 2 | 3 | 4;
  text: string;
  anchorId: string;
}

export interface BreadcrumbTrailItem {
  id: string;
  title: string;
  href?: string;
}

export function headingAnchorId(blockId: string, prefix = ""): string {
  return `${prefix}heading-${blockId}`;
}

export function headingLevel(type: string): 1 | 2 | 3 | 4 | null {
  if (type === "heading_1") return 1;
  if (type === "heading_2") return 2;
  if (type === "heading_3") return 3;
  if (type === "heading_4") return 4;
  return null;
}

export function isHeadingBlock(type: string): boolean {
  return headingLevel(type) !== null;
}

export function blockPlainText(block: Block): string {
  const rich = (block.richText ?? []).map((span) => span.text).join("");
  if (rich.trim()) return rich.trim();
  return typeof block.content.text === "string" ? block.content.text.trim() : "";
}

export function collectTableOfContents(blocks: Block[]): TocHeading[] {
  const headings: TocHeading[] = [];
  const visit = (list: Block[]) => {
    for (const block of list) {
      const level = headingLevel(block.type);
      if (level) {
        const text = blockPlainText(block);
        if (text) {
          headings.push({ blockId: block.id, level, text, anchorId: headingAnchorId(block.id) });
        }
      }
      if (block.children && block.children.length > 0) visit(block.children);
    }
  };
  visit(blocks);
  return headings;
}

export function focusHeading(anchorId: string): void {
  if (typeof document === "undefined") return;
  const target = document.getElementById(anchorId);
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "start" });
  const focusable = target.matches("[contenteditable='true'], [tabindex]")
    ? target
    : target.querySelector<HTMLElement>("[contenteditable='true'], [tabindex]");
  focusable?.focus({ preventScroll: true });
}

export function TableOfContentsBlock(props: { headings: TocHeading[]; emptyLabel?: string; style?: CSSProperties }) {
  if (props.headings.length === 0) {
    if (!props.emptyLabel) return null;
    return (
      <div className="block-toc block-toc-empty small" style={props.style}>
        <Icon name="toc" size={15} />
        <span>{props.emptyLabel}</span>
      </div>
    );
  }
  const jump = (event: MouseEvent<HTMLAnchorElement>, anchorId: string) => {
    event.preventDefault();
    focusHeading(anchorId);
  };
  return (
    <nav className="block-toc" aria-label="Table of contents" style={props.style}>
      <div className="block-toc-title">
        <Icon name="toc" size={14} />
        <span>Table of contents</span>
      </div>
      <ol className="block-toc-list">
        {props.headings.map((heading) => (
          <li
            key={heading.blockId}
            className={`block-toc-item block-toc-level-${heading.level}`}
            data-level={heading.level}
          >
            <a href={`#${heading.anchorId}`} onClick={(event) => jump(event, heading.anchorId)}>
              {heading.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function BreadcrumbBlock(props: {
  items: BreadcrumbTrailItem[];
  currentTitle: string;
  rootLabel: string;
  rootHref?: string;
  style?: CSSProperties;
}) {
  return (
    <nav className="block-breadcrumb" aria-label="Breadcrumb" style={props.style}>
      <span className="block-breadcrumb-item block-breadcrumb-root">
        <Icon name="home" size={13} />
        {props.rootHref ? <Link to={props.rootHref}>{props.rootLabel}</Link> : <span>{props.rootLabel}</span>}
      </span>
      {props.items.map((item) => (
        <span key={item.id} className="block-breadcrumb-segment">
          <span className="block-breadcrumb-sep" aria-hidden="true">
            /
          </span>
          {item.href ? (
            <Link to={item.href} className="block-breadcrumb-item">
              {item.title}
            </Link>
          ) : (
            <span className="block-breadcrumb-item">{item.title}</span>
          )}
        </span>
      ))}
      <span className="block-breadcrumb-sep" aria-hidden="true">
        /
      </span>
      <span className="block-breadcrumb-item block-breadcrumb-current" aria-current="page">
        {props.currentTitle || "Untitled"}
      </span>
    </nav>
  );
}
