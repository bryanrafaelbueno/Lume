import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import {
  DATABASE_MODULE_IDS,
  type DatabaseModuleId,
  type DatabasePageLayout,
  DEFAULT_DATABASE_PAGE_LAYOUT,
  normalizeDatabasePageLayout,
} from "../databaseLayout";
import { propertyIcon } from "./databaseIcons";
import { Icon, type IconName, PageIcon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { Modal, Spinner } from "./ui";

const MODULE_META: Record<DatabaseModuleId, { label: string; icon: IconName }> = {
  header: { label: "Header", icon: "layout-template" },
  properties: { label: "Property group", icon: "list" },
  discussions: { label: "Page discussions", icon: "message-circle" },
  content: { label: "Content", icon: "file-text" },
};

function ToggleRow(props: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      className="page-layout-toggle-row"
      onClick={() => props.onChange(!props.checked)}
    >
      <span className="page-layout-row-title">{props.label}</span>
      <span className={`page-layout-switch${props.checked ? " on" : ""}`} aria-hidden="true">
        <span />
      </span>
      {props.description ? <span className="db-layout-row-description">{props.description}</span> : null}
    </button>
  );
}

export function DatabaseLayoutModal(props: {
  workspaceId: string;
  properties: Array<{ name: string; type: string }>;
  initialLayout: DatabasePageLayout;
  onClose: () => void;
  onApply: (layout: DatabasePageLayout) => Promise<void> | void;
}) {
  const propertyNames = useMemo(() => props.properties.map((property) => property.name), [props.properties]);
  const [draft, setDraft] = useState<DatabasePageLayout>(() => normalizeDatabasePageLayout(props.initialLayout));
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState<Array<{ id: string; title: string; icon: string | null; inTrash?: boolean }>>([]);
  const [pagesLoading, setPagesLoading] = useState(true);
  const [pageSearch, setPageSearch] = useState("");
  const [draggedModule, setDraggedModule] = useState<DatabaseModuleId | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ pages: Array<{ id: string; title: string; icon: string | null; inTrash?: boolean }> }>(
        `/api/workspaces/${props.workspaceId}/pages`,
      )
      .then((result) => {
        if (!cancelled) setPages(result.pages.filter((page) => !page.inTrash));
      })
      .catch(() => {
        if (!cancelled) setPages([]);
      })
      .finally(() => {
        if (!cancelled) setPagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.workspaceId]);

  const orderedProperties = useMemo(() => {
    const byName = new Map(props.properties.map((property) => [property.name, property]));
    const order = [
      ...draft.propertyOrder.filter((name) => byName.has(name)),
      ...propertyNames.filter((name) => !draft.propertyOrder.includes(name)),
    ];
    return order.map((name) => byName.get(name)!).filter(Boolean);
  }, [draft.propertyOrder, props.properties, propertyNames]);
  const pinnedProperties = orderedProperties.filter((property) => draft.headerProperties.includes(property.name));
  const groupProperties = orderedProperties.filter(
    (property) => !draft.headerProperties.includes(property.name) && !draft.hiddenProperties.includes(property.name),
  );
  const visibleProperties = orderedProperties.filter((property) => !draft.hiddenProperties.includes(property.name));
  const panelPages = useMemo(() => {
    const byId = new Map(pages.map((page) => [page.id, page]));
    return draft.panelPageIds.map((id) => byId.get(id) ?? { id, title: "Untitled", icon: null });
  }, [draft.panelPageIds, pages]);
  const filteredPages = useMemo(() => {
    const term = pageSearch.trim().toLowerCase();
    const list = term ? pages.filter((page) => `${page.title ?? ""}`.toLowerCase().includes(term)) : pages;
    return list.slice(0, 60);
  }, [pages, pageSearch]);

  function update(patch: Partial<DatabasePageLayout>) {
    setDraft((current) => normalizeDatabasePageLayout({ ...current, ...patch }));
  }

  function togglePinned(name: string) {
    update({
      headerProperties: draft.headerProperties.includes(name)
        ? draft.headerProperties.filter((item) => item !== name)
        : [...draft.headerProperties, name],
    });
  }

  function toggleHidden(name: string) {
    update({
      hiddenProperties: draft.hiddenProperties.includes(name)
        ? draft.hiddenProperties.filter((item) => item !== name)
        : [...draft.hiddenProperties, name],
    });
  }

  function togglePanelPage(id: string) {
    update({
      panelPageIds: draft.panelPageIds.includes(id)
        ? draft.panelPageIds.filter((item) => item !== id)
        : [...draft.panelPageIds, id],
    });
  }

  function moveProperty(name: string, direction: -1 | 1) {
    const order = orderedProperties.map((property) => property.name);
    const index = order.indexOf(name);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target]!, order[index]!];
    update({ propertyOrder: order });
  }

  function moveModule(id: DatabaseModuleId, direction: -1 | 1) {
    const order = [...draft.moduleOrder];
    const index = order.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target]!, order[index]!];
    update({ moduleOrder: order });
  }

  function reorderModule(source: DatabaseModuleId, target: DatabaseModuleId) {
    if (source === target) return;
    const order = draft.moduleOrder.filter((id) => id !== source);
    const targetIndex = order.indexOf(target);
    if (targetIndex < 0) return;
    order.splice(targetIndex, 0, source);
    update({ moduleOrder: order });
  }

  function addSection() {
    const existing = new Set(draft.propertySections.map((section) => section.id));
    let counter = draft.propertySections.length + 1;
    let id = `section-${counter}`;
    while (existing.has(id)) {
      counter += 1;
      id = `section-${counter}`;
    }
    update({
      propertySections: [
        ...draft.propertySections,
        { id, title: `Section ${draft.propertySections.length + 1}`, propertyNames: [] },
      ],
    });
  }

  function updateSection(id: string, patch: { title?: string }) {
    update({
      propertySections: draft.propertySections.map((section) =>
        section.id === id ? { ...section, ...patch } : section,
      ),
    });
  }

  function removeSection(id: string) {
    update({ propertySections: draft.propertySections.filter((section) => section.id !== id) });
  }

  function setPropertySection(propertyName: string, sectionId: string) {
    update({
      propertySections: draft.propertySections.map((section) => ({
        ...section,
        propertyNames:
          section.id === sectionId
            ? [...new Set([...section.propertyNames, propertyName])]
            : section.propertyNames.filter((name) => name !== propertyName),
      })),
    });
  }

  function addTab() {
    const existing = new Set(draft.tabs.map((tab) => tab.id));
    let counter = draft.tabs.length + 1;
    let id = `tab-${counter}`;
    while (existing.has(id)) {
      counter += 1;
      id = `tab-${counter}`;
    }
    update({ tabs: [...draft.tabs, { id, title: `Tab ${draft.tabs.length + 1}`, modules: [] }] });
  }

  function updateTab(id: string, patch: { title?: string }) {
    update({ tabs: draft.tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)) });
  }

  function removeTab(id: string) {
    if (draft.tabs.length <= 1) return;
    update({ tabs: draft.tabs.filter((tab) => tab.id !== id) });
  }

  function toggleTabModule(id: string, moduleId: DatabaseModuleId) {
    update({
      tabs: draft.tabs.map((tab) =>
        tab.id === id
          ? {
              ...tab,
              modules: tab.modules.includes(moduleId)
                ? tab.modules.filter((item) => item !== moduleId)
                : [...tab.modules, moduleId],
            }
          : tab,
      ),
    });
  }

  async function apply() {
    setSaving(true);
    try {
      const next = normalizeDatabasePageLayout({
        ...draft,
        headerProperties: draft.headerProperties.filter((name) => propertyNames.includes(name)),
        hiddenProperties: draft.hiddenProperties.filter((name) => propertyNames.includes(name)),
        propertyOrder: orderedProperties.map((property) => property.name),
        propertySections: draft.propertySections.map((section) => ({
          ...section,
          propertyNames: section.propertyNames.filter((name) => propertyNames.includes(name)),
        })),
      });
      await props.onApply(next);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Customize layout"
      onClose={props.onClose}
      wide
      className="database-layout-modal"
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={saving}
            onClick={() => setDraft({ ...DEFAULT_DATABASE_PAGE_LAYOUT })}
          >
            <Icon name="refresh" size={14} /> Restore original layout
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" disabled={saving} onClick={props.onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void apply()}>
            {saving ? <Spinner /> : <Icon name="check" size={14} />} Apply to all pages
          </button>
        </>
      }
    >
      <div className="db-layout-grid">
        <section className="db-layout-preview" aria-label="Layout preview">
          <div className="db-layout-preview-bar">
            <Icon name="file-text" size={14} />
            <span>
              Preview: <strong>New page</strong>
            </span>
          </div>
          {draft.structure === "tabs" ? (
            <div className="db-layout-preview-tabs" role="presentation">
              {draft.tabs.map((tab) => (
                <span key={tab.id} className="db-layout-preview-tab">
                  {tab.title || "Untitled tab"}
                </span>
              ))}
            </div>
          ) : null}
          {draft.moduleOrder.map((moduleId, index) => {
            const meta = MODULE_META[moduleId];
            return (
              <div
                key={moduleId}
                className={`db-layout-module db-layout-module-${moduleId}${draggedModule === moduleId ? " is-dragging" : ""}`}
                data-module={moduleId}
                draggable
                onDragStart={(event) => {
                  setDraggedModule(moduleId);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", moduleId);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const source = (draggedModule ?? event.dataTransfer.getData("text/plain")) as DatabaseModuleId;
                  if (source && source !== moduleId) reorderModule(source, moduleId);
                  setDraggedModule(null);
                }}
                onDragEnd={() => setDraggedModule(null)}
              >
                <div className="db-layout-module-head">
                  <div className="db-layout-module-title">
                    <Icon name={meta.icon} size={13} /> {meta.label}
                  </div>
                  <div className="db-layout-module-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Move ${meta.label} up`}
                      title="Move up"
                      disabled={index === 0}
                      onClick={() => moveModule(moduleId, -1)}
                    >
                      <Icon name="arrow-up" size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Move ${meta.label} down`}
                      title="Move down"
                      disabled={index === draft.moduleOrder.length - 1}
                      onClick={() => moveModule(moduleId, 1)}
                    >
                      <Icon name="arrow-down" size={12} />
                    </button>
                    <span className="db-layout-drag-handle" title="Drag to reorder" aria-hidden="true">
                      <Icon name="grip" size={12} />
                    </span>
                  </div>
                </div>
                {moduleId === "header" ? (
                  <>
                    <div className="db-layout-preview-title">New page</div>
                    {pinnedProperties.length > 0 ? (
                      <div className="db-layout-pinned-preview">
                        {pinnedProperties.map((property) => (
                          <div key={property.name} className="db-layout-preview-property">
                            {draft.propertyIcons ? <Icon name={propertyIcon(property.type)} size={12} /> : null}
                            {draft.propertyLabels ? (
                              <span className="db-layout-property-label">{property.name}</span>
                            ) : null}
                            <span className="db-layout-property-value">Empty</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="db-layout-empty">No pinned properties</div>
                    )}
                    <div className="db-layout-backlinks-preview">
                      {draft.headerBacklinks ? "No backlinks" : "Backlinks hidden"}
                    </div>
                  </>
                ) : null}
                {moduleId === "properties" ? (
                  <>
                    {groupProperties.length > 0 ? (
                      <div className="db-layout-group-preview">
                        {groupProperties.map((property) => (
                          <div key={property.name} className="db-layout-preview-property">
                            {draft.propertyIcons ? <Icon name={propertyIcon(property.type)} size={12} /> : null}
                            {draft.propertyLabels ? (
                              <span className="db-layout-property-label">{property.name}</span>
                            ) : null}
                            <span className="db-layout-property-value">Empty</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="db-layout-empty">Empty</div>
                    )}
                  </>
                ) : null}
                {moduleId === "discussions" ? (
                  draft.pageDiscussions ? (
                    <div className="db-layout-discussion-preview">
                      <span className="db-layout-avatar" aria-hidden="true">
                        Y
                      </span>
                      <span className="db-layout-property-value">Add a comment…</span>
                    </div>
                  ) : (
                    <div className="db-layout-empty">Hidden</div>
                  )
                ) : null}
                {moduleId === "content" ? <div className="db-layout-empty">Record content</div> : null}
              </div>
            );
          })}
          <div className="db-layout-panel-preview">
            <div className="db-layout-module-title">
              <Icon name="columns" size={13} /> Panel
            </div>
            {panelPages.length > 0 ? (
              panelPages.map((page) => (
                <div key={page.id} className="db-layout-preview-property">
                  <PageIcon icon={page.icon ?? "file-text"} size={13} />
                  <span className="db-layout-property-label">{page.title || "Untitled"}</span>
                </div>
              ))
            ) : (
              <div className="db-layout-empty">No pages added</div>
            )}
          </div>
        </section>
        <section className="db-layout-settings" aria-label="Page settings">
          <div className="db-layout-settings-heading">Page settings</div>
          <div className="db-layout-section">
            <div className="page-layout-section-label">Structure</div>
            <div className="db-layout-structure" role="group" aria-label="Structure">
              <button
                type="button"
                className={`db-layout-structure-option${draft.structure === "simple" ? " selected" : ""}`}
                aria-pressed={draft.structure === "simple"}
                onClick={() => update({ structure: "simple" })}
              >
                <Icon name="file-text" size={18} />
                <span>Simple</span>
              </button>
              <button
                type="button"
                className={`db-layout-structure-option${draft.structure === "tabs" ? " selected" : ""}`}
                aria-pressed={draft.structure === "tabs"}
                onClick={() => update({ structure: "tabs" })}
              >
                <Icon name="tabs" size={18} />
                <span>With tabs</span>
              </button>
            </div>
          </div>
          {draft.structure === "tabs" ? (
            <div className="db-layout-section">
              <div className="page-layout-section-label">Tabs</div>
              <p className="small muted" style={{ margin: "0 0 6px" }}>
                Name each tab and choose which modules appear in it.
              </p>
              <div className="db-layout-tabs-editor">
                {draft.tabs.map((tab, index) => (
                  <div key={tab.id} className="db-layout-tab-card">
                    <div className="db-layout-tab-head">
                      <input
                        className="input input-sm"
                        aria-label={`Tab ${index + 1} name`}
                        placeholder="Tab name"
                        value={tab.title}
                        onChange={(event) => updateTab(tab.id, { title: event.target.value })}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove tab ${index + 1}`}
                        title="Remove tab"
                        disabled={draft.tabs.length <= 1}
                        onClick={() => removeTab(tab.id)}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                    <div
                      className="row"
                      style={{ gap: 4, flexWrap: "wrap" }}
                      role="group"
                      aria-label={`Modules for tab ${index + 1}`}
                    >
                      {DATABASE_MODULE_IDS.map((moduleId) => {
                        const active = tab.modules.includes(moduleId);
                        return (
                          <button
                            key={moduleId}
                            type="button"
                            className={`btn btn-sm${active ? " btn-primary" : ""}`}
                            aria-pressed={active}
                            onClick={() => toggleTabModule(tab.id, moduleId)}
                          >
                            {MODULE_META[moduleId].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <button type="button" className="btn btn-sm" onClick={addTab}>
                  <Icon name="plus" size={13} /> Add tab
                </button>
              </div>
            </div>
          ) : null}
          <div className="db-layout-section">
            <div className="page-layout-section-label">Options</div>
            <div className="field db-layout-inline-comments">
              <label className="label" htmlFor="db-layout-inline-comments">
                Inline comments
              </label>
              <SelectMenu
                id="db-layout-inline-comments"
                value={draft.inlineComments}
                ariaLabel="Inline comments"
                options={[
                  { value: "default", label: "Default", icon: "message-circle" },
                  { value: "minimal", label: "Minimal", icon: "message-circle" },
                ]}
                onChange={(value) => update({ inlineComments: value === "minimal" ? "minimal" : "default" })}
              />
            </div>
            <div className="db-layout-toggles">
              <ToggleRow
                label="Page discussions"
                checked={draft.pageDiscussions}
                onChange={(next) => update({ pageDiscussions: next })}
              />
              <ToggleRow
                label="Property icons"
                checked={draft.propertyIcons}
                onChange={(next) => update({ propertyIcons: next })}
              />
              <ToggleRow
                label="Full width"
                checked={draft.fullWidth}
                onChange={(next) => update({ fullWidth: next })}
              />
              <ToggleRow
                label="Database templates"
                checked={draft.databaseTemplates}
                onChange={(next) => update({ databaseTemplates: next })}
              />
            </div>
          </div>
          <div className="db-layout-section">
            <div className="page-layout-section-label">Header</div>
            <ToggleRow
              label="Property labels"
              checked={draft.propertyLabels}
              onChange={(next) => update({ propertyLabels: next })}
            />
            <ToggleRow
              label="Backlinks"
              checked={draft.headerBacklinks}
              onChange={(next) => update({ headerBacklinks: next })}
            />
            <div className="db-layout-property-list">
              {orderedProperties.map((property) => {
                const pinned = draft.headerProperties.includes(property.name);
                return (
                  <button
                    key={property.name}
                    type="button"
                    role="switch"
                    aria-checked={pinned}
                    aria-label={`Pin ${property.name} to header`}
                    className="db-layout-property-row"
                    onClick={() => togglePinned(property.name)}
                  >
                    <Icon name={propertyIcon(property.type)} size={13} />
                    <span className="db-layout-property-name">{property.name}</span>
                    <span className={`page-layout-switch${pinned ? " on" : ""}`} aria-hidden="true">
                      <span />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="db-layout-section">
            <div className="page-layout-section-label">Property group</div>
            <p className="small muted" style={{ margin: "0 0 6px" }}>
              {visibleProperties.length} of {orderedProperties.length} properties shown on record pages.
            </p>
            <div className="db-layout-sections-editor">
              <button type="button" className="btn btn-sm" onClick={addSection}>
                <Icon name="plus" size={13} /> Add section
              </button>
              {draft.propertySections.map((section, index) => (
                <div key={section.id} className="db-layout-section-card">
                  <div className="db-layout-tab-head">
                    <input
                      className="input input-sm"
                      aria-label={`Section ${index + 1} name`}
                      placeholder="Section name"
                      value={section.title}
                      onChange={(event) => updateSection(section.id, { title: event.target.value })}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove section ${index + 1}`}
                      title="Remove section"
                      onClick={() => removeSection(section.id)}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                  <span className="small muted">
                    {section.propertyNames.length} propert{section.propertyNames.length === 1 ? "y" : "ies"}
                  </span>
                </div>
              ))}
            </div>
            <div className="db-layout-property-list">
              {orderedProperties.map((property, index) => {
                const hidden = draft.hiddenProperties.includes(property.name);
                return (
                  <div key={property.name} className="db-layout-property-row is-static">
                    <Icon name={propertyIcon(property.type)} size={13} />
                    <span className="db-layout-property-name">{property.name}</span>
                    {draft.propertySections.length > 0 ? (
                      <SelectMenu
                        className="db-layout-section-select"
                        value={
                          draft.propertySections.find((section) => section.propertyNames.includes(property.name))?.id ??
                          ""
                        }
                        ariaLabel={`Section for ${property.name}`}
                        options={[
                          { value: "", label: "No section", icon: "x" },
                          ...draft.propertySections.map((section, sectionIndex) => ({
                            value: section.id,
                            label: section.title || `Section ${sectionIndex + 1}`,
                            icon: "list" as const,
                          })),
                        ]}
                        onChange={(value) => setPropertySection(property.name, value)}
                      />
                    ) : null}
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Move ${property.name} up`}
                      title="Move up"
                      disabled={index === 0}
                      onClick={() => moveProperty(property.name, -1)}
                    >
                      <Icon name="arrow-up" size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Move ${property.name} down`}
                      title="Move down"
                      disabled={index === orderedProperties.length - 1}
                      onClick={() => moveProperty(property.name, 1)}
                    >
                      <Icon name="arrow-down" size={13} />
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!hidden}
                      aria-label={`Show ${property.name} in property group`}
                      className={`db-layout-visibility-btn${hidden ? " is-hidden" : ""}`}
                      title={hidden ? "Hidden" : "Shown"}
                      onClick={() => toggleHidden(property.name)}
                    >
                      <Icon name={hidden ? "x" : "check"} size={12} />
                      {hidden ? "Hidden" : "Shown"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="db-layout-section">
            <div className="page-layout-section-label">Panel</div>
            <p className="small muted" style={{ margin: "0 0 6px" }}>
              Pages added to the panel appear as quick links on record pages.
            </p>
            <input
              className="input input-sm"
              placeholder="Search pages..."
              aria-label="Search pages for panel"
              value={pageSearch}
              onChange={(event) => setPageSearch(event.target.value)}
            />
            {pagesLoading ? (
              <p className="small muted" style={{ margin: 0 }}>
                Loading pages…
              </p>
            ) : filteredPages.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                No pages available.
              </p>
            ) : (
              <div className="db-layout-property-list">
                {filteredPages.map((page) => {
                  const added = draft.panelPageIds.includes(page.id);
                  return (
                    <button
                      key={page.id}
                      type="button"
                      role="switch"
                      aria-checked={added}
                      aria-label={`${added ? "Remove" : "Add"} ${page.title || "Untitled"} ${added ? "from" : "to"} panel`}
                      className="db-layout-property-row"
                      onClick={() => togglePanelPage(page.id)}
                    >
                      <PageIcon icon={page.icon ?? "file-text"} size={13} />
                      <span className="db-layout-property-name">{page.title || "Untitled"}</span>
                      <span className={`page-layout-switch${added ? " on" : ""}`} aria-hidden="true">
                        <span />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
