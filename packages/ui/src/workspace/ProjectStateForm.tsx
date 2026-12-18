import type { Project } from '../../../../apps/web/src/shared-pages/project-types.ts';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';

export function ProjectStateForm({ project, endpoint, csrf }: { project: Project; endpoint: string; csrf: string }) {
  const write = useBrowserOperation(csrf);
  const archived = project.state === 'archived';
  const label = archived ? 'Restore project' : 'Archive project';
  return <>
    <div className="project-actions">
      <button type="button" className={archived ? 'project-text-button' : 'primary-action editorial-button'}
        disabled={write.busy} onClick={() => void write.submit<Project>(endpoint,
          { state: archived ? 'active' : 'archived', expectedRevision: project.revision }, (record) => {
            window.location.assign(record.path + (archived ? '?saved=restored' : '?saved=archived'));
          }, 'PATCH')}>{label}</button>
      {!archived && <a href={project.path}>Cancel</a>}
    </div>
    {write.error && <p className="project-feedback attention" role="alert">{write.error} {write.failureStatus === 409 && <a href={project.path}>Review project</a>}</p>}
  </>;
}
