import { useState } from "react";
import { Icon } from "./Icon";
import { Modal } from "./ui";

const SURFACES = ["canvas", "base", "raised", "sunken", "inverse", "sidebar", "topbar", "selected", "disabled"];
const TEXTS = ["primary", "secondary", "tertiary", "link", "accent"];
const STATES = ["success", "warning", "danger", "info"];
const BLOCK_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

export function StyleguidePage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [checked, setChecked] = useState(true);
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Lume Design System - Styleguide</h1>
          <p className="page-subtitle">
            Tokens semânticos, componentes e estados de UI da identidade própria Lume (claro/escuro/alto contraste).
          </p>
        </div>
        <span className="badge">DES-TOK-001 · 185 tokens</span>
      </div>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Cores - superfícies e texto</h2>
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
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Blocos - cores de texto e fundo</h2>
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
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Botões e ações</h2>
          <div className="row" style={{ marginBottom: 10 }}>
            <button type="button" className="btn btn-primary">
              Primário
            </button>
            <button type="button" className="btn">
              Secundário
            </button>
            <button type="button" className="btn btn-ghost">
              Ghost
            </button>
            <button type="button" className="btn btn-danger">
              Destrutivo
            </button>
            <button type="button" className="btn" disabled>
              Desabilitado
            </button>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm btn-primary">
              Pequeno
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setMenuOpen(!menuOpen)}
              aria-expanded={menuOpen}
            >
              Abrir menu
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setModalOpen(true)}>
              Abrir modal
            </button>
          </div>
          {menuOpen ? (
            <div className="menu" style={{ position: "relative", marginTop: 8, maxWidth: 240 }}>
              <div className="menu-label">Menu</div>
              <button type="button" className="menu-item" onClick={() => setMenuOpen(false)}>
                <Icon name="check" size={14} /> Item selecionado
              </button>
              <button type="button" className="menu-item">
                Item padrão
              </button>
              <button type="button" className="menu-item menu-item-danger">
                Ação destrutiva
              </button>
            </div>
          ) : null}
        </section>
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Formulários</h2>
          <div className="field">
            <label className="label" htmlFor="sg-input">
              Campo de texto
            </label>
            <input id="sg-input" className="input" placeholder="Placeholder acessível" />
          </div>
          <div className="field">
            <label className="label" htmlFor="sg-select">
              Select
            </label>
            <select id="sg-select" className="select">
              <option>Opção A</option>
              <option>Opção B</option>
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="sg-error">
              Campo com erro
            </label>
            <input
              id="sg-error"
              className="input"
              aria-invalid="true"
              aria-describedby="sg-error-msg"
              defaultValue="valor inválido"
            />
            <span id="sg-error-msg" className="small" style={{ color: "var(--color-danger-fg)" }}>
              <Icon name="alert-triangle" size={13} /> Mensagem de erro explicativa
            </span>
          </div>
          <label className="checkbox-row">
            <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /> Checkbox
            de exemplo
          </label>
        </section>
      </div>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Estados de UI</h2>
        <div className="grid-3">
          <div className="empty-state">Empty state - nada por aqui ainda.</div>
          <div className="banner" style={{ margin: 0 }}>
            <Icon name="info" size={15} /> Banner informativo
          </div>
          <div className="banner banner-success" style={{ margin: 0 }}>
            <Icon name="check-circle" size={15} /> Banner de sucesso
          </div>
          <div className="banner banner-error" style={{ margin: 0 }}>
            <Icon name="alert-triangle" size={15} /> Banner de erro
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
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Tipografia</h2>
        <h1 style={{ marginBottom: 4 }}>H1 - Título de página</h1>
        <h2 style={{ fontSize: "var(--text-3xl)", marginBottom: 4 }}>H2 - Seção</h2>
        <h3 style={{ fontSize: "var(--text-2xl)", marginBottom: 4 }}>H3 - Subseção</h3>
        <p style={{ marginBottom: 4 }}>
          Corpo de texto padrão com <strong>negrito</strong>, <em>itálico</em>, <u>sublinhado</u>, <s>tachado</s> e{" "}
          <span className="rt-code">código inline</span>.
        </p>
        <p className="small">Legenda / metadado em text-xs.</p>
        <pre className="code-block" style={{ marginTop: 8 }}>
          {"const lume = 'código monoespaçado';\nconsole.log(lume);"}
        </pre>
      </section>

      {modalOpen ? (
        <Modal
          title="Exemplo de modal"
          onClose={() => setModalOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                Cancelar
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setModalOpen(false)}>
                Confirmar
              </button>
            </>
          }
        >
          <p>Overlay com foco preso, fechamento por Escape e retorno de foco ao elemento de origem.</p>
        </Modal>
      ) : null}
    </div>
  );
}
