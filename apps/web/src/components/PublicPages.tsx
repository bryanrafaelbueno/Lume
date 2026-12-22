import { dateMentionInfo } from "@lume/core";
import { type CSSProperties, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link, navigate } from "../navigation";
import type { Block, RichTextSpan } from "../types";
import { useUserAppPreferences } from "../userPreferences";
import { CodeBlockDisplay, EquationDisplay, LinkBlock, PublicMediaBlock } from "./BlockContent";
import { coverBackgroundStyleFor } from "./coverDisplay";
import { PublicFormEmbed } from "./DatabasePage";
import {
  BreadcrumbBlock,
  type BreadcrumbTrailItem,
  collectTableOfContents,
  headingAnchorId,
  TableOfContentsBlock,
  type TocHeading,
} from "./documentNavigation";
import { Icon, LumeLogo, PageIcon } from "./Icon";
import { imageAlignment, imageCropRatio, imageWidthPercent, MAX_IMAGE_WIDTH_PERCENT } from "./imageDisplay";
import { PublicCollabEditor, type PublicPageData } from "./PublicCollabEditor";
import { PublicTabs } from "./PublicTabs";
import { calloutColor, calloutIconName, highlightColorCss, isTextColor, richTextStyle } from "./richTextDisplay";
import { SimpleTableDisplay } from "./SimpleTableView";
import { ErrorBanner, errorMessage, LoadingBlock } from "./ui";

function PublicRichText(props: { spans: RichTextSpan[] }) {
  const { dateFormat } = useUserAppPreferences();
  return (
    <>
      {(props.spans ?? []).map((span, index) => {
        const className = [
          span.annotations?.bold ? "rt-bold" : "",
          span.annotations?.italic ? "rt-italic" : "",
          span.annotations?.underline ? "rt-underline" : "",
          span.annotations?.strikethrough ? "rt-strike" : "",
          span.annotations?.code ? "rt-code" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const style = richTextStyle(span.annotations);
        const content =
          className || style ? (
            <span
              className={className || undefined}
              style={style}
              data-color={isTextColor(span.annotations?.color) ? span.annotations?.color : undefined}
              data-bg={isTextColor(span.annotations?.backgroundColor) ? span.annotations?.backgroundColor : undefined}
            >
              {span.text}
            </span>
          ) : (
            span.text
          );
        if (span.mention?.type === "page" && span.mention.id) {
          return (
            <Link key={index} to={`/app/page/${span.mention.id}`} className="inline-page-mention">
              {content}
            </Link>
          );
        }
        if (span.mention?.type === "date") {
          const info = dateMentionInfo(span.mention.date, new Date(), dateFormat);
          return (
            <span key={index} className="inline-date-mention" title={info.title}>
              {info.label}
            </span>
          );
        }
        if (span.mention?.type === "user") {
          return (
            <span key={index} className="inline-user-mention" title="Mentioned person">
              {span.text}
            </span>
          );
        }
        return span.link?.url ? (
          <a key={index} href={span.link.url} target="_blank" rel="noopener noreferrer">
            {content}
          </a>
        ) : (
          <span key={index}>{content}</span>
        );
      })}
    </>
  );
}

function PublicToggle(props: {
  block: Block;
  depth: number;
  headings?: TocHeading[];
  breadcrumbs?: BreadcrumbTrailItem[];
  currentTitle?: string;
  workspaceName?: string;
  style?: CSSProperties;
  idPrefix?: string;
}) {
  const [open, setOpen] = useState(false);
  const children = props.block.children ?? [];
  const hasChildren = children.length > 0;
  const arrow = <Icon name={open ? "chevron-down" : "chevron-right"} size={13} />;
  return (
    <div className="public-toggle" style={props.style} dir={blockDirection(props.block)}>
      {hasChildren ? (
        <button
          type="button"
          className="public-toggle-button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="public-toggle-arrow" aria-hidden="true">
            {arrow}
          </span>
          <span className="public-toggle-title">
            <PublicRichText spans={props.block.richText} />
          </span>
        </button>
      ) : (
        <div className="public-toggle-button public-toggle-static">
          <span className="public-toggle-arrow" aria-hidden="true">
            {arrow}
          </span>
          <span className="public-toggle-title">
            <PublicRichText spans={props.block.richText} />
          </span>
        </div>
      )}
      {open && hasChildren ? (
        <div className="public-toggle-children">
          <PublicBlocks
            blocks={children}
            depth={props.depth + 1}
            headings={props.headings}
            breadcrumbs={props.breadcrumbs}
            currentTitle={props.currentTitle}
            workspaceName={props.workspaceName}
            idPrefix={props.idPrefix}
          />
        </div>
      ) : null}
    </div>
  );
}

function blockDirection(block: Block): "ltr" | "rtl" | undefined {
  return block.content.direction === "rtl" ? "rtl" : block.content.direction === "ltr" ? "ltr" : undefined;
}

export function PublicBlocks(props: {
  blocks: Block[];
  depth?: number;
  headings?: TocHeading[];
  breadcrumbs?: BreadcrumbTrailItem[];
  currentTitle?: string;
  workspaceName?: string;
  idPrefix?: string;
}) {
  const segments: Array<{ kind: "block"; block: Block } | { kind: "list"; ordered: boolean; blocks: Block[] }> = [];
  for (const block of props.blocks) {
    if (block.type === "bulleted_list_item" || block.type === "numbered_list_item") {
      const ordered = block.type === "numbered_list_item";
      const last = segments[segments.length - 1];
      if (last?.kind === "list" && last.ordered === ordered) last.blocks.push(block);
      else segments.push({ kind: "list", ordered, blocks: [block] });
    } else {
      segments.push({ kind: "block", block });
    }
  }
  return (
    <>
      {segments.map((segment) => {
        if (segment.kind === "list") {
          const ListTag = segment.ordered ? "ol" : "ul";
          return (
            <ListTag
              key={`list-${segment.blocks[0]?.id ?? "items"}`}
              className={`public-list ${segment.ordered ? "public-list-ordered" : "public-list-bulleted"}`}
              style={{ marginLeft: (props.depth ?? 0) * 20 }}
            >
              {segment.blocks.map((item) => (
                <li key={item.id} dir={blockDirection(item)}>
                  <PublicRichText spans={item.richText} />
                  {item.children && item.children.length > 0 ? (
                    <PublicBlocks
                      blocks={item.children}
                      depth={(props.depth ?? 0) + 1}
                      headings={props.headings}
                      breadcrumbs={props.breadcrumbs}
                      currentTitle={props.currentTitle}
                      workspaceName={props.workspaceName}
                      idPrefix={props.idPrefix}
                    />
                  ) : null}
                </li>
              ))}
            </ListTag>
          );
        }
        const block = segment.block;
        const text = (block.richText ?? []).map((span) => span.text).join("");
        const common = { style: { marginLeft: (props.depth ?? 0) * 20 } };
        if (block.type === "column_list") {
          const columns = (block.children ?? []).filter((child) => child.type === "column");
          return (
            <div key={block.id} className="block-columns public-columns" style={common.style}>
              {columns.map((column) => (
                <div key={column.id} className="block-column public-column">
                  {column.children && column.children.length > 0 ? (
                    <PublicBlocks
                      blocks={column.children}
                      depth={(props.depth ?? 0) + 1}
                      headings={props.headings}
                      breadcrumbs={props.breadcrumbs}
                      currentTitle={props.currentTitle}
                      workspaceName={props.workspaceName}
                      idPrefix={props.idPrefix}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          );
        }
        if (block.type === "column") {
          return (
            <div key={block.id} className="block-column public-column" style={common.style}>
              {block.children && block.children.length > 0 ? (
                <PublicBlocks
                  blocks={block.children}
                  depth={(props.depth ?? 0) + 1}
                  headings={props.headings}
                  breadcrumbs={props.breadcrumbs}
                  currentTitle={props.currentTitle}
                  workspaceName={props.workspaceName}
                  idPrefix={props.idPrefix}
                />
              ) : null}
            </div>
          );
        }
        if (block.type === "tab" && (block.children ?? []).some((child) => child.type === "tab")) {
          return (
            <PublicTabs
              key={block.id}
              block={block}
              depth={props.depth ?? 0}
              style={common.style}
              renderChildBlocks={(blocks, depth) => (
                <PublicBlocks
                  blocks={blocks}
                  depth={depth}
                  headings={props.headings}
                  breadcrumbs={props.breadcrumbs}
                  currentTitle={props.currentTitle}
                  workspaceName={props.workspaceName}
                  idPrefix={props.idPrefix}
                />
              )}
            />
          );
        }
        if (block.type === "table") return <SimpleTableDisplay key={block.id} block={block} style={common.style} />;
        if (block.type === "table_of_contents")
          return <TableOfContentsBlock key={block.id} headings={props.headings ?? []} style={common.style} />;
        if (block.type === "breadcrumb")
          return (
            <BreadcrumbBlock
              key={block.id}
              items={props.breadcrumbs ?? []}
              currentTitle={props.currentTitle ?? ""}
              rootLabel={props.workspaceName || "Lume Workspace"}
              style={common.style}
            />
          );
        if (block.type === "heading_1")
          return (
            <h2
              key={block.id}
              id={headingAnchorId(block.id, props.idPrefix)}
              tabIndex={-1}
              className="block-heading-1"
              dir={blockDirection(block)}
              {...common}
            >
              <PublicRichText spans={block.richText} />
            </h2>
          );
        if (block.type === "heading_2")
          return (
            <h3
              key={block.id}
              id={headingAnchorId(block.id, props.idPrefix)}
              tabIndex={-1}
              className="block-heading-2"
              dir={blockDirection(block)}
              {...common}
            >
              <PublicRichText spans={block.richText} />
            </h3>
          );
        if (block.type === "heading_3")
          return (
            <h4
              key={block.id}
              id={headingAnchorId(block.id, props.idPrefix)}
              tabIndex={-1}
              className="block-heading-3"
              dir={blockDirection(block)}
              {...common}
            >
              <PublicRichText spans={block.richText} />
            </h4>
          );
        if (block.type === "heading_4")
          return (
            <h5
              key={block.id}
              id={headingAnchorId(block.id, props.idPrefix)}
              tabIndex={-1}
              className="block-heading-4"
              dir={blockDirection(block)}
              {...common}
            >
              <PublicRichText spans={block.richText} />
            </h5>
          );
        if (block.type === "divider") return <hr key={block.id} />;
        if (block.type === "toggle") {
          return (
            <PublicToggle
              key={block.id}
              block={block}
              depth={props.depth ?? 0}
              headings={props.headings}
              breadcrumbs={props.breadcrumbs}
              currentTitle={props.currentTitle}
              workspaceName={props.workspaceName}
              style={common.style}
              idPrefix={props.idPrefix}
            />
          );
        }
        if (block.type === "code")
          return (
            <CodeBlockDisplay
              key={block.id}
              code={text || String(block.content.code ?? "")}
              language={typeof block.content.language === "string" ? block.content.language : undefined}
              style={common.style}
            />
          );
        if (block.type === "quote")
          return (
            <blockquote key={block.id} className="block-quote" dir={blockDirection(block)} {...common}>
              <PublicRichText spans={block.richText} />
            </blockquote>
          );
        if (block.type === "callout") {
          const tone = calloutColor(block.content.color);
          const background = highlightColorCss(tone);
          const icon = calloutIconName(block.content.icon);
          return (
            <aside
              key={block.id}
              className="block-callout"
              data-color={tone !== "default" ? tone : undefined}
              data-icon={icon}
              dir={blockDirection(block)}
              style={
                background ? { ...common.style, background, borderColor: "var(--color-border-subtle)" } : common.style
              }
            >
              <Icon name={icon} size={16} />
              <span>
                <PublicRichText spans={block.richText} />
              </span>
            </aside>
          );
        }
        if (block.type === "to_do")
          return (
            <p key={block.id} dir={blockDirection(block)} {...common}>
              <input type="checkbox" disabled checked={Boolean(block.content.checked)} /> {text}
            </p>
          );
        if (block.type === "image" && typeof block.content.url === "string") {
          const widthPercent = imageWidthPercent(block.content);
          const cropRatio = imageCropRatio(block.content);
          const caption = String(block.content.caption ?? "");
          const align = imageAlignment(block.content);
          return (
            <figure
              key={block.id}
              className={`public-image-figure${cropRatio ? " cropped" : ""}`}
              style={{
                ...common.style,
                ...(widthPercent < MAX_IMAGE_WIDTH_PERCENT || cropRatio ? { width: `${widthPercent}%` } : {}),
                textAlign: align,
                ...(align === "center"
                  ? { marginLeft: "auto", marginRight: "auto" }
                  : align === "right"
                    ? { marginLeft: "auto", marginRight: 0 }
                    : {}),
              }}
            >
              <div
                className={`public-image-crop-frame${cropRatio ? " cropped" : ""}`}
                style={cropRatio ? { aspectRatio: cropRatio } : undefined}
              >
                <img
                  src={block.content.url}
                  alt={caption || "Image"}
                  style={{
                    maxWidth: "100%",
                    width: widthPercent < MAX_IMAGE_WIDTH_PERCENT || cropRatio ? "100%" : undefined,
                    height: cropRatio ? "100%" : undefined,
                    objectFit: cropRatio ? "cover" : undefined,
                    borderRadius: 8,
                  }}
                />
              </div>
              {caption ? <figcaption className="small">{caption}</figcaption> : null}
            </figure>
          );
        }
        if (block.type === "video" || block.type === "audio" || block.type === "file" || block.type === "pdf")
          return <PublicMediaBlock key={block.id} block={block} style={common.style} />;
        if (block.type === "bookmark" || block.type === "embed" || block.type === "link_preview")
          return <LinkBlock key={block.id} block={block} style={common.style} />;
        if (block.type === "equation")
          return (
            <div key={block.id} className="block-equation-card public-equation" style={common.style}>
              <EquationDisplay expression={String(block.content.expression ?? text)} emptyLabel="Empty equation." />
            </div>
          );
        if (text)
          return (
            <p key={block.id} dir={blockDirection(block)} {...common}>
              <PublicRichText spans={block.richText} />
            </p>
          );
        return block.children && block.children.length > 0 ? (
          <PublicBlocks
            key={block.id}
            blocks={block.children}
            depth={(props.depth ?? 0) + 1}
            headings={props.headings}
            breadcrumbs={props.breadcrumbs}
            currentTitle={props.currentTitle}
            workspaceName={props.workspaceName}
            idPrefix={props.idPrefix}
          />
        ) : null;
      })}
    </>
  );
}

export function PublicPage(props: { slug: string }) {
  const [data, setData] = useState<{
    page: {
      id: string;
      title: string;
      icon: string | null;
      cover: string | null;
      updatedAt: string;
      publicSlug: string;
      publicLevel: string;
      canEdit: boolean;
      layout?: Record<string, unknown>;
    };
    blocks: Block[];
    breadcrumbs?: Array<{ id: string; title: string; slug?: string | null }>;
    children: Array<{ id: string; title: string; icon: string | null; slug: string | null }>;
    workspaceName: string;
    showPublicBadge?: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setError(null);
    api
      .get<NonNullable<typeof data>>(`/api/public/pages/${encodeURIComponent(props.slug)}`)
      .then(setData)
      .catch((caught) => setError(errorMessage(caught)));
  }, [props.slug]);
  if (error)
    return (
      <main className="public-page">
        <div className="public-page-inner">
          <ErrorBanner message={error} />
          <Link to="/app" className="btn">
            Go to Lume
          </Link>
        </div>
      </main>
    );
  if (!data)
    return (
      <main className="public-page">
        <div className="public-page-inner">
          <LoadingBlock label="Loading public page…" />
        </div>
      </main>
    );
  if (data.page.canEdit) return <PublicCollabEditor slug={props.slug} initial={data as PublicPageData} />;
  return (
    <main className="public-page">
      <div className="public-page-inner">
        <header className="public-page-header">
          <div className="brand">
            <span className="brand-mark" style={{ background: "transparent" }}>
              <LumeLogo size={24} title="Lume" />
            </span>
            <span>{data.workspaceName || "Lume Workspace"}</span>
          </div>
          {data.showPublicBadge !== false ? (
            <span className="small">Published with Lume · updated on {formatDate(data.page.updatedAt)}</span>
          ) : null}
        </header>
        {data.page.cover ? (
          <div
            className="editor-cover"
            style={{ ...coverBackgroundStyleFor(data.page.cover, data.page.layout), marginBottom: 20 }}
            role="img"
            aria-label="Cover"
          />
        ) : null}
        <div className="public-page-icon">
          <PageIcon icon={data.page.icon} size={56} />
        </div>
        <h1>{data.page.title || "Untitled"}</h1>
        {typeof data.page.layout?.description === "string" && data.page.layout.description.trim() ? (
          <p className="public-page-description">{String(data.page.layout.description)}</p>
        ) : null}
        <article className="stack" style={{ gap: 10 }}>
          <PublicBlocks
            blocks={data.blocks}
            headings={collectTableOfContents(data.blocks)}
            breadcrumbs={(data.breadcrumbs ?? []).map((item) => ({
              id: item.id,
              title: item.title,
              href: item.slug ? `/p/${item.slug}` : undefined,
            }))}
            currentTitle={data.page.title || "Untitled"}
            workspaceName={data.workspaceName}
          />
        </article>
        {data.children.length > 0 ? (
          <section
            style={{
              marginTop: 28,
              borderTop: "1px solid var(--color-border-subtle)",
              paddingTop: 16,
            }}
          >
            <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Subpages</h2>
            <div className="stack">
              {data.children.map((child) => (
                <Link key={child.id} to={`/p/${child.slug ?? child.id}`} className="card">
                  <PageIcon icon={child.icon} size={15} /> {child.title}
                </Link>
              ))}
            </div>
          </section>
        ) : null}
        <footer
          style={{
            marginTop: 32,
            paddingTop: 16,
            borderTop: "1px solid var(--color-border-subtle)",
          }}
          className="row-between"
        >
          <span className="small">{data.showPublicBadge !== false ? "Made with Lume Workspace." : ""}</span>
          <Link to={`/app/page/${data.page.id}`} className="btn btn-sm">
            Open in Lume
          </Link>
        </footer>
      </div>
    </main>
  );
}

export function PublicFormPage(props: { viewId: string }) {
  return (
    <main className="public-page">
      <div className="public-page-inner">
        <PublicFormEmbed viewId={props.viewId} />
      </div>
    </main>
  );
}

export function JoinPage(props: { token: string; loggedIn: boolean; onAccepted: () => void }) {
  const [invite, setInvite] = useState<{ workspaceName: string; workspaceIcon: string; role: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .get<NonNullable<typeof invite>>(`/api/join/${encodeURIComponent(props.token)}`)
      .then(setInvite)
      .catch((caught) => setError(errorMessage(caught)));
  }, [props.token]);
  return (
    <main className="auth-page" style={{ gridTemplateColumns: "1fr" }}>
      <section className="auth-panel">
        <div className="auth-card stack">
          <div className="brand">
            <span className="brand-mark" style={{ background: "transparent" }}>
              <LumeLogo size={24} title="Lume" />
            </span>
            <span>Lume Invite</span>
          </div>
          {error ? <ErrorBanner message={error} /> : null}
          {!invite && !error ? <LoadingBlock /> : null}
          {invite ? (
            <>
              <h2>Join {invite.workspaceName}</h2>
              <p className="muted">
                You have been invited to join this workspace as a <strong>{invite.role}</strong>.
              </p>
              {props.loggedIn ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const result = await api.post<{ workspaceId: string }>(
                        `/api/join/${encodeURIComponent(props.token)}/accept`,
                        {},
                      );
                      window.localStorage.setItem("lume_workspace_id", result.workspaceId);
                      props.onAccepted();
                      navigate("/app");
                    } catch (caught) {
                      setError(errorMessage(caught));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy ? "Joining..." : "Join workspace"}
                </button>
              ) : (
                <p className="banner">Sign in or create an account to join this workspace.</p>
              )}
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}

export function InvitePage(props: { token: string; loggedIn: boolean; onAccepted: () => void }) {
  const [invitation, setInvitation] = useState<{
    workspaceName: string;
    email: string;
    role: string;
    pageTitle: string | null;
    level: string | null;
    expiresAt: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .get<NonNullable<typeof invitation>>(`/api/invitations/${encodeURIComponent(props.token)}`)
      .then(setInvitation)
      .catch((caught) => setError(errorMessage(caught)));
  }, [props.token]);
  return (
    <main className="auth-page" style={{ gridTemplateColumns: "1fr" }}>
      <section className="auth-panel">
        <div className="auth-card stack">
          <div className="brand">
            <span className="brand-mark" style={{ background: "transparent" }}>
              <LumeLogo size={24} title="Lume" />
            </span>
            <span>Lume Invite</span>
          </div>
          {error ? <ErrorBanner message={error} /> : null}
          {!invitation && !error ? <LoadingBlock /> : null}
          {invitation ? (
            <>
              <h2>Invitation to {invitation.workspaceName}</h2>
              <p className="muted">
                Invited email: <strong>{invitation.email}</strong>
              </p>
              <p className="muted">
                Role: <strong>{invitation.role}</strong>
                {invitation.pageTitle ? ` · page "${invitation.pageTitle}" (${invitation.level})` : ""}
              </p>
              <p className="small">Expires on {formatDate(invitation.expiresAt)}.</p>
              {props.loggedIn ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const result = await api.post<{ workspaceId: string }>(
                        `/api/invitations/${encodeURIComponent(props.token)}/accept`,
                        {},
                      );
                      window.localStorage.setItem("lume_workspace_id", result.workspaceId);
                      props.onAccepted();
                      navigate("/app");
                    } catch (caught) {
                      setError(errorMessage(caught));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Accept invitation
                </button>
              ) : (
                <p className="banner">Sign in or create an account with the invited email to accept.</p>
              )}
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}
