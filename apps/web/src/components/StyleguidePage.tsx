import { useState } from "react";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { Modal } from "./ui";

const SURFACES = ["canvas", "base", "raised", "sunken", "inverse", "sidebar", "topbar", "selected", "disabled"];
const TEXTS = ["primary", "secondary", "tertiary", "link", "accent"];
const STATES = ["success", "warning", "danger", "info"];
const BLOCK_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

export function StyleguidePage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectValue, setSelectValue] = useState("Option A");
  const [checked, setChecked] = useState(true);
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Lume Design System - Styleguide</h1>
          <p className="page-subtitle">
            Semantic tokens, components and UI states of the Lume identity (light/dark/high contrast).
          </p>
        </div>
        <span className="badge">Design system</span>
      </div>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Colors - surfaces and text</h2>
        <div className="grid-3">
          {SURFACES.map((name) => (
            <div
              key={name}
              style={{
                border: "1px solid var(--color-border-default)",
                borderRadius: "var(--radius-lg)",
                overflow: "hidden",
              }}
            >
              <div style={{ height: 44, background: `var(--color-surface-${name})` }} />
              <div style={{ padding: 8, fontSize: "var(--text-xs)" }}>color.surface.{name}</div>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          {TEXTS.map((name) => (
            <span key={name} style={{ color: `var(--color-text-${name})`, fontWeight: 600 }}>
              text.{name}
            </span>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          {STATES.map((name) => (
            <span key={name} className={`badge badge-${name}`}>
              badge.{name}
            </span>
          ))}
          <span className="badge badge-muted">badge.muted</span>
        </div>
      </section>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Blocks - text and background colors</h2>
        <div className="row">
          {BLOCK_COLORS.map((color) => (
            <span
              key={color}
              style={{
                color: `var(--color-block-text-${color})`,
                background: `var(--color-block-bg-${color})`,
                padding: "4px 10px",
                borderRadius: 6,
                fontWeight: 600,
              }}
            >
              {color}
            </span>
          ))}
        </div>
      </section>

      <div className="grid-2" style={{ marginBottom: 16 }}>
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Buttons and actions</h2>
          <div className="row" style={{ marginBottom: 10 }}>
            <button type="button" className="btn btn-primary">
              Primary
            </button>
            <button type="button" className="btn">
              Secondary
            </button>
            <button type="button" className="btn btn-ghost">
              Ghost
            </button>
            <button type="button" className="btn btn-danger">
              Destructive
            </button>
            <button type="button" className="btn" disabled>
              Disabled
            </button>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm btn-primary">
              Small
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setMenuOpen(!menuOpen)}
              aria-expanded={menuOpen}
            >
              Open menu
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setModalOpen(true)}>
              Open modal
            </button>
          </div>
          {menuOpen ? (
            <div className="menu" style={{ position: "relative", marginTop: 8, maxWidth: 240 }}>
              <div className="menu-label">Menu</div>
              <button type="button" className="menu-item" onClick={() => setMenuOpen(false)}>
                <Icon name="check" size={14} /> Selected item
              </button>
              <button type="button" className="menu-item">
                Default item
              </button>
              <button type="button" className="menu-item menu-item-danger">
                Destructive action
              </button>
            </div>
          ) : null}
        </section>
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Forms</h2>
          <div className="field">
            <label className="label" htmlFor="sg-input">
              Text field
            </label>
            <input id="sg-input" className="input" placeholder="Accessible placeholder" />
          </div>
          <div className="field">
            <label className="label" htmlFor="sg-select">
              Select
            </label>
            <SelectMenu
              id="sg-select"
              value={selectValue}
              ariaLabel="Select"
              options={[
                { value: "Option A", label: "Option A", icon: "check" },
                { value: "Option B", label: "Option B", icon: "list" },
              ]}
              onChange={setSelectValue}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="sg-error">
              Field with error
            </label>
            <input
              id="sg-error"
              className="input"
              aria-invalid="true"
              aria-describedby="sg-error-msg"
              defaultValue="invalid value"
            />
            <span id="sg-error-msg" className="small" style={{ color: "var(--color-danger-fg)" }}>
              <Icon name="alert-triangle" size={13} /> Clear error message
            </span>
          </div>
          <label className="checkbox-row">
            <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /> Example
            checkbox
          </label>
        </section>
      </div>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>UI states</h2>
        <div className="grid-3">
          <div className="empty-state">Empty state - nothing here yet.</div>
          <div className="banner" style={{ margin: 0 }}>
            <Icon name="info" size={15} /> Info banner
          </div>
          <div className="banner banner-success" style={{ margin: 0 }}>
            <Icon name="check-circle" size={15} /> Success banner
          </div>
          <div className="banner banner-error" style={{ margin: 0 }}>
            <Icon name="alert-triangle" size={15} /> Error banner
          </div>
          <div className="loading-block" style={{ padding: 0 }}>
            <span className="spinner" /> Loading / spinner
          </div>
          <div className="panel">
            <div className="skeleton" style={{ width: "80%", marginBottom: 6 }} />
            <div className="skeleton" style={{ width: "55%" }} />
          </div>
        </div>
      </section>

      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Typography</h2>
        <h1 style={{ marginBottom: 4 }}>H1 - Page title</h1>
        <h2 style={{ fontSize: "var(--text-3xl)", marginBottom: 4 }}>H2 - Section</h2>
        <h3 style={{ fontSize: "var(--text-2xl)", marginBottom: 4 }}>H3 - Subsection</h3>
        <p style={{ marginBottom: 4 }}>
          Default body text with <strong>bold</strong>, <em>italic</em>, <u>underline</u>, <s>strikethrough</s> and{" "}
          <span className="rt-code">inline code</span>.
        </p>
        <p className="small">Caption / metadata in text-xs.</p>
        <pre className="code-block" style={{ marginTop: 8 }}>
          {"const lume = 'monospaced code';\nconsole.log(lume);"}
        </pre>
      </section>

      {modalOpen ? (
        <Modal
          title="Modal example"
          onClose={() => setModalOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setModalOpen(false)}>
                Confirm
              </button>
            </>
          }
        >
          <p>Overlay with trapped focus, Escape to close and focus return to the originating element.</p>
        </Modal>
      ) : null}
    </div>
  );
}
