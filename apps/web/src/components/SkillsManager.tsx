import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Icon } from "./Icon";
import { MarkdownView } from "./MarkdownView";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, Modal, Spinner, useConfirm, useToast } from "./ui";

export interface Skill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  createdBy: string | null;
  ownerName: string;
  isOwner: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export function SkillsManager(props: { workspaceId: string; onCountChange?: (count: number) => void }) {
  const { workspaceId, onCountChange } = props;
  const { notify } = useToast();
  const confirm = useConfirm();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [disabled, setDisabled] = useState(false);
  const [allowDownloads, setAllowDownloads] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Skill | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);
  const [runSkill, setRunSkill] = useState<Skill | null>(null);
  const [runInput, setRunInput] = useState("");
  const [runOutput, setRunOutput] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [runBusy, setRunBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await api.get<{ skills: Skill[]; disabled?: boolean; allowDownloads?: boolean }>(
        `/api/workspaces/${workspaceId}/ai/skills`,
      );
      setSkills(response.skills);
      setDisabled(Boolean(response.disabled));
      setAllowDownloads(response.allowDownloads !== false);
      onCountChange?.(response.skills.length);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [onCountChange, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleSkills = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return skills;
    return skills.filter((skill) =>
      `${skill.name} ${skill.description} ${skill.instructions} ${skill.ownerName}`.toLowerCase().includes(term),
    );
  }, [search, skills]);

  function openCreate() {
    if (disabled) return;
    setEditing(null);
    setName("");
    setDescription("");
    setInstructions("");
    setEditorOpen(true);
  }

  function openEdit(skill: Skill) {
    if (disabled) return;
    setEditing(skill);
    setName(skill.name);
    setDescription(skill.description);
    setInstructions(skill.instructions);
    setEditorOpen(true);
  }

  function downloadSkill(skill: Skill) {
    if (!allowDownloads) return;
    const slug =
      skill.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "skill";
    const lines = [
      "---",
      `name: ${skill.name}`,
      `description: ${skill.description.replace(/\n/g, " ")}`,
      "---",
      "",
      `# ${skill.name}`,
      "",
      skill.description ? `${skill.description}\n` : "",
      skill.instructions,
      "",
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${slug}.md`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function saveSkill() {
    if (!name.trim() || !instructions.trim() || saving) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
      };
      if (editing) {
        await api.patch(`/api/ai/skills/${editing.id}`, payload);
        notify("Skill updated.");
      } else {
        await api.post(`/api/workspaces/${workspaceId}/ai/skills`, payload);
        notify("Skill created.");
      }
      setEditorOpen(false);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function deleteSkill(skill: Skill) {
    const approved = await confirm({
      title: "Delete skill",
      message: `Delete "${skill.name}"? People in the workspace will no longer be able to run it. This cannot be undone.`,
      confirmLabel: "Delete skill",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/ai/skills/${skill.id}`);
      notify("Skill deleted.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function openRun(skill: Skill) {
    if (disabled) return;
    setRunSkill(skill);
    setRunInput("");
    setRunOutput(null);
    setRunError(null);
  }

  async function runSelectedSkill() {
    if (!runSkill || !runInput.trim() || runBusy) return;
    setRunBusy(true);
    setRunError(null);
    try {
      const result = await api.post<{ output: string }>(`/api/ai/skills/${runSkill.id}/run`, {
        input: runInput.trim(),
      });
      setRunOutput(result.output);
    } catch (caught) {
      setRunError(errorMessage(caught));
    } finally {
      setRunBusy(false);
    }
  }

  return (
    <div className="stack skills-manager">
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {disabled ? (
        <div className="banner" role="status">
          Skills are disabled for this workspace. An owner or admin can enable them in Settings -&gt; AI.
        </div>
      ) : null}
      <div className="row-between skills-toolbar">
        <input
          className="input skills-search"
          placeholder="Search skills"
          aria-label="Search skills"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="badge badge-muted">{skills.length} skill(s)</span>
          {!disabled ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
              <Icon name="plus" size={14} /> New skill
            </button>
          ) : null}
        </div>
      </div>
      <p className="small muted skills-hint">
        Skills are reusable AI instructions your team can run again and again. Try one on a page, a draft or a quick
        question.
      </p>
      {loading && skills.length === 0 ? <LoadingBlock /> : null}
      {!loading && !error && skills.length === 0 ? (
        <EmptyState
          title="No skills yet"
          hint={
            disabled
              ? "Skills are disabled for this workspace."
              : "Create a skill to save your best prompt or workflow so anyone in the workspace can reuse it."
          }
          action={
            !disabled ? (
              <button type="button" className="btn btn-primary" onClick={openCreate}>
                <Icon name="plus" size={14} /> Create a skill
              </button>
            ) : undefined
          }
        />
      ) : null}
      {!loading && skills.length > 0 && visibleSkills.length === 0 ? (
        <EmptyState
          title="No skills match your search"
          hint="Try another name or clear the search to see every skill."
        />
      ) : null}
      {visibleSkills.length > 0 ? (
        <div className="skills-grid">
          {visibleSkills.map((skill) => (
            <article key={skill.id} className="card skill-card" aria-label={`Skill ${skill.name}`}>
              <div className="row-between skill-card-header">
                <div className="row" style={{ gap: 8, alignItems: "flex-start", minWidth: 0 }}>
                  <span className="skill-icon" aria-hidden="true">
                    <Icon name="sparkles" size={16} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <h2 className="skill-name">{skill.name}</h2>
                    <span className="small muted">
                      Created by {skill.isOwner ? "you" : skill.ownerName}
                      {skill.updatedAt ? ` · Updated ${formatDate(skill.updatedAt)}` : ""}
                    </span>
                  </div>
                </div>
              </div>
              <p className="small skill-description">
                {skill.description || skill.instructions.slice(0, 200) || "No description yet."}
              </p>
              <div className="row skill-card-actions">
                {!disabled ? (
                  <>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => openRun(skill)}>
                      <Icon name="play" size={13} /> Run
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => openEdit(skill)}>
                      <Icon name="pencil" size={13} /> Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      aria-label={`Delete ${skill.name}`}
                      onClick={() => void deleteSkill(skill)}
                    >
                      <Icon name="trash" size={13} /> Delete
                    </button>
                  </>
                ) : null}
                {allowDownloads ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Download ${skill.name}`}
                    onClick={() => downloadSkill(skill)}
                  >
                    <Icon name="download" size={13} /> Download
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {editorOpen ? (
        <Modal
          title={editing ? "Edit skill" : "New skill"}
          onClose={() => {
            if (!saving) setEditorOpen(false);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setEditorOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !name.trim() || !instructions.trim()}
                onClick={() => void saveSkill()}
              >
                {saving ? <Spinner /> : editing ? "Save changes" : "Create skill"}
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="skill-name">
              Name
            </label>
            <input
              id="skill-name"
              className="input"
              data-autofocus
              placeholder="e.g. Meeting recap"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="skill-description">
              Description (optional)
            </label>
            <input
              id="skill-description"
              className="input"
              placeholder="What this skill helps with"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="skill-instructions">
              Instructions
            </label>
            <textarea
              id="skill-instructions"
              className="textarea"
              rows={6}
              placeholder="Tell Lume exactly how to do this task"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Everyone in the workspace can run this skill. You and workspace admins can edit or delete it.
          </p>
        </Modal>
      ) : null}

      {runSkill ? (
        <Modal
          title={`Run ${runSkill.name}`}
          onClose={() => {
            if (!runBusy) setRunSkill(null);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={runBusy} onClick={() => setRunSkill(null)}>
                Close
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={runBusy || !runInput.trim()}
                onClick={() => void runSelectedSkill()}
              >
                {runBusy ? <Spinner /> : "Run skill"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            {runSkill.description || runSkill.instructions.slice(0, 220)}
          </p>
          <div className="field">
            <label className="label" htmlFor="skill-run-input">
              Input for the skill
            </label>
            <textarea
              id="skill-run-input"
              className="textarea"
              rows={4}
              data-autofocus
              placeholder="Paste the text or details this skill should work on"
              value={runInput}
              onChange={(event) => setRunInput(event.target.value)}
            />
          </div>
          {runError ? <ErrorBanner message={runError} /> : null}
          {runOutput !== null ? (
            <div className="panel skill-run-output" role="region" aria-label="Skill output">
              <strong>Result</strong>
              {runOutput.trim() ? (
                <MarkdownView content={runOutput} />
              ) : (
                <p className="small muted" style={{ marginBottom: 0 }}>
                  No output returned.
                </p>
              )}
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}
