import { useMemo, useState } from "react";
import { type DatabasePageLayout, DEFAULT_DATABASE_PAGE_LAYOUT, normalizeDatabasePageLayout } from "../databaseLayout";
import { propertyIcon } from "./databaseIcons";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { Modal, Spinner } from "./ui";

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
  properties: Array<{ name: string; type: string }>;
  initialLayout: DatabasePageLayout;
  onClose: () => void;
  onApply: (layout: DatabasePageLayout) => Promise<void> | void;
}) {
  const propertyNames = useMemo(() => props.properties.map((property) => property.name), [props.properties]);
  const [draft, setDraft] = useState<DatabasePageLayout>(() => normalizeDatabasePageLayout(props.initialLayout));
  const [saving, setSaving] = useState(false);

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

  function moveProperty(name: string, direction: -1 | 1) {
    const order = orderedProperties.map((property) => property.name);
    const index = order.indexOf(name);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target]!, order[index]!];
    update({ propertyOrder: order });
  }

  async function apply() {
    setSaving(true);
    try {
      const next = normalizeDatabasePageLayout({
        ...draft,
        headerProperties: draft.headerProperties.filter((name) => propertyNames.includes(name)),
        hiddenProperties: draft.hiddenProperties.filter((name) => propertyNames.includes(name)),
        propertyOrder: orderedProperties.map((property) => property.name),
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
          <div className="db-layout-module">
            <div className="db-layout-module-title">
              <Icon name="layout-template" size={13} /> Header
            </div>
            <div className="db-layout-preview-title">New page</div>
            {pinnedProperties.length > 0 ? (
              <div className="db-layout-pinned-preview">
                {pinnedProperties.map((property) => (
                  <div key={property.name} className="db-layout-preview-property">
                    {draft.propertyIcons ? <Icon name={propertyIcon(property.type)} size={12} /> : null}
                    {draft.propertyLabels ? <span className="db-layout-property-label">{property.name}</span> : null}
                    <span className="db-layout-property-value">Empty</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="db-layout-empty">No pinned properties</div>
            )}
          </div>
          {draft.structure === "tabs" ? (
            <div className="db-layout-preview-tabs" role="presentation">
              <span className="db-layout-preview-tab active">Properties</span>
              <span className="db-layout-preview-tab">Details</span>
            </div>
          ) : null}
          <div className="db-layout-module">
            <div className="db-layout-module-title">
              <Icon name="list" size={13} /> Property group
            </div>
            {groupProperties.length > 0 ? (
              <div className="db-layout-group-preview">
                {groupProperties.map((property) => (
                  <div key={property.name} className="db-layout-preview-property">
                    {draft.propertyIcons ? <Icon name={propertyIcon(property.type)} size={12} /> : null}
                    {draft.propertyLabels ? <span className="db-layout-property-label">{property.name}</span> : null}
                    <span className="db-layout-property-value">Empty</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="db-layout-empty">Empty</div>
            )}
          </div>
          {draft.pageDiscussions ? (
            <div className="db-layout-module">
              <div className="db-layout-module-title">
                <Icon name="message-circle" size={13} /> Page discussions
              </div>
              <div className="db-layout-discussion-preview">
                <span className="db-layout-avatar" aria-hidden="true">
                  Y
                </span>
                <span className="db-layout-property-value">Add a comment…</span>
              </div>
            </div>
          ) : null}
          <div className="db-layout-module">
            <div className="db-layout-module-title">
              <Icon name="file-text" size={13} /> Content
            </div>
            <div className="db-layout-empty">Record content</div>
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
            <div className="db-layout-property-list">
              {orderedProperties.map((property, index) => {
                const hidden = draft.hiddenProperties.includes(property.name);
                return (
                  <div key={property.name} className="db-layout-property-row is-static">
                    <Icon name={propertyIcon(property.type)} size={13} />
                    <span className="db-layout-property-name">{property.name}</span>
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
        </section>
      </div>
    </Modal>
  );
}
