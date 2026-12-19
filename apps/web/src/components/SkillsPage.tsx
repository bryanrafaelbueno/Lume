import { Link } from "../navigation";
import { Icon } from "./Icon";
import { SkillsManager } from "./SkillsManager";

export function SkillsPage(props: { workspaceId: string }) {
  return (
    <div className="page-container skills-page">
      <div className="page-header">
        <div>
          <h1>Skills</h1>
          <p className="page-subtitle">Create reusable AI instructions your team can run anytime.</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Link className="btn btn-sm" to="/app/ai?tab=skills">
            <Icon name="sparkles" size={14} /> Lume AI
          </Link>
          <Link className="btn btn-sm" to="/app/library">
            <Icon name="library" size={14} /> Library
          </Link>
        </div>
      </div>
      <SkillsManager workspaceId={props.workspaceId} />
    </div>
  );
}
