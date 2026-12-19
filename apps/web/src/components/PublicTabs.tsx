import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import type { Block } from "../types";

/** Shared accessible read-only/collaborative tabs renderer for public pages. */
export function PublicTabs(props: {
  block: Block;
  depth: number;
  style?: CSSProperties;
  renderChildBlocks: (blocks: Block[], depth: number) => ReactNode;
}) {
  const tabs = (props.block.children ?? []).filter((child) => child.type === "tab");
  const configuredLabels = Array.isArray(props.block.content.tabs)
    ? (props.block.content.tabs as unknown[]).map(String)
    : [];
  const labels = tabs.map((_, index) => configuredLabels[index] ?? `Tab ${index + 1}`);
  const [active, setActive] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.min(active, Math.max(0, tabs.length - 1));
  const activeTab = tabs[activeIndex];

  function selectTab(index: number, moveFocus = false) {
    if (tabs.length === 0) return;
    const next = Math.max(0, Math.min(tabs.length - 1, index));
    setActive(next);
    if (moveFocus) tabRefs.current[next]?.focus();
  }

  return (
    <div className="block-tabs public-tabs" style={props.style}>
      <div className="block-tabs-header" role="tablist" aria-label="Tabs">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={(element) => {
              tabRefs.current[index] = element;
            }}
            id={`public-tab-${props.block.id}-${index}`}
            type="button"
            role="tab"
            aria-selected={index === activeIndex}
            aria-controls={`public-tab-panel-${props.block.id}`}
            tabIndex={index === activeIndex ? 0 : -1}
            className={`block-tab-button${index === activeIndex ? " active" : ""}`}
            onClick={() => selectTab(index)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                selectTab((activeIndex + 1) % tabs.length, true);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                selectTab((activeIndex - 1 + tabs.length) % tabs.length, true);
              } else if (event.key === "Home") {
                event.preventDefault();
                selectTab(0, true);
              } else if (event.key === "End") {
                event.preventDefault();
                selectTab(tabs.length - 1, true);
              }
            }}
          >
            {labels[index]}
          </button>
        ))}
      </div>
      <div
        id={`public-tab-panel-${props.block.id}`}
        className="block-tab-panel"
        role="tabpanel"
        aria-labelledby={`public-tab-${props.block.id}-${activeIndex}`}
        aria-label={labels[activeIndex] ?? "Tab panel"}
      >
        {activeTab && activeTab.children && activeTab.children.length > 0
          ? props.renderChildBlocks(activeTab.children, props.depth + 1)
          : null}
      </div>
    </div>
  );
}
