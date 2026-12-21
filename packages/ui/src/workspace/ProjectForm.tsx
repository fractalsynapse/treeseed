import { useState, type FormEvent } from 'react';
import type { Project } from '../../../../apps/web/src/shared-pages/project-types.ts';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';
import { ProjectOverviewEditor } from './ProjectOverviewEditor.tsx';

export function ProjectForm({ initial, teams, endpoint, readEndpoint, csrf, cancelPath, returnPath, titlePlaceholder }: {
  initial?: Project; teams: { id: string; name: string }[]; endpoint: string; readEndpoint?: string; csrf: string;
  cancelPath: string; returnPath?: string; titlePlaceholder?: string;
}) {
  const [revision, setRevision] = useState(initial?.revision);
  const [markdown, setMarkdown] = useState(initial?.overviewMarkdown ?? '');
  const [trackerError, setTrackerError] = useState('');
  const [latest, setLatest] = useState<Project>();
  const [reviewError, setReviewError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const write = useBrowserOperation(csrf);
  const conflict = write.failureStatus === 409;
  const action = initial ? 'Save project' : 'Create project';

  async function reviewLatest() {
    if (!readEndpoint) return;
    setReviewing(true);
    setReviewError('');
    try {
      const result = await fetch(readEndpoint, { cache: 'no-store' });
      if (!result.ok) throw new Error();
      setLatest(await result.json() as Project);
    } catch {
      setReviewError('The latest profile is unavailable. Your edits are still here.');
    } finally {
      setReviewing(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conflict) return;
    const fields = new FormData(event.currentTarget);
    const trackerUrl = String(fields.get('trackerUrl')).trim();
    const tracker = URL.parse(trackerUrl);
    if (!trackerUrl.startsWith('https://') || !tracker?.hostname || tracker.username || tracker.password) {
      setTrackerError('Enter a tracker address that starts with https://.');
      return;
    }
    setTrackerError('');
    const teamId = String(fields.get('teamId') ?? '');
    const values = { title: String(fields.get('title')), summary: String(fields.get('summary')), trackerUrl, ...(teamId && { teamId }) };
    const overview = markdown.trim() ? markdown : null;
    const changes = initial && {
      ...(values.title !== initial.title && { title: values.title }),
      ...(values.summary !== initial.summary && { summary: values.summary }),
      ...(trackerUrl !== initial.trackerUrl && { trackerUrl }),
      ...(teamId !== (initial.teamId ?? '') && { teamId: teamId || null }),
      ...(overview !== (initial.overviewMarkdown ?? null) && { overviewMarkdown: overview }),
    };
    if (initial && changes && !Object.keys(changes).length) {
      window.location.assign(initial.path);
      return;
    }
    const body = initial ? { ...changes, expectedRevision: revision } : { ...values, ...(overview && { overviewMarkdown: overview }) };
    void write.submit<Project>(endpoint, body, (project) => {
      if (returnPath) {
        const next = new URL(returnPath, window.location.origin);
        next.searchParams.set('projectId', project.id);
        next.searchParams.set('saved', 'created');
        window.location.assign(next.href);
      } else window.location.assign(project.path + (initial ? '?saved=updated' : '?saved=created'));
    }, initial ? 'PATCH' : 'POST');
  }

  return <form onSubmit={submit} className="project-form">
    {conflict && <div className="project-feedback attention" role="alert">
      <strong>This project changed while you were editing.</strong><p>Your edits are still here. Review the latest saved profile before trying again.</p>
      <button className="project-text-button" disabled={reviewing} type="button" onClick={() => void reviewLatest()}>Review latest profile</button>
      {reviewError && <p>{reviewError}</p>}
      {latest && <div className="project-current-review"><h3>Latest saved profile</h3>
        <strong>{latest.title}</strong><p>{latest.summary}</p><p>{latest.trackerUrl}</p>
        {latest.teamName && <p>Owning working group · {latest.teamName}</p>}
        {latest.overviewMarkdown && <pre>{latest.overviewMarkdown}</pre>}
        <button type="button" className="secondary-action editorial-button" onClick={() => {
          setRevision(latest.revision);
          setLatest(undefined);
          write.clearFailure();
        }}>Keep my edits</button></div>}
    </div>}
    {write.error && !conflict && <p className="project-feedback attention" role="alert">{write.error}</p>}
    <section className="progress-panel" aria-labelledby="project-details-heading">
      <h2 id="project-details-heading">Project details</h2>
      <div className="project-fields">
        <label>Project name<input name="title" defaultValue={initial?.title} placeholder={titlePlaceholder} maxLength={240} required /></label>
        <label>What does this project deliver?<textarea name="summary" rows={3} maxLength={8000} defaultValue={initial?.summary} required /></label>
        <label>Project tracker URL<input type="url" name="trackerUrl" onChange={() => setTrackerError('')} aria-invalid={Boolean(trackerError)}
          aria-describedby={trackerError ? 'tracker-error' : undefined} defaultValue={initial?.trackerUrl}
          placeholder="https://github.com/your-org/your-project" required />
          {trackerError && <span id="tracker-error" className="project-field-error" role="alert">{trackerError}</span>}</label>
        <label>Owning working group <span className="subtle">Optional</span>
          <select name="teamId" defaultValue={initial?.teamId ?? ''}><option value="">No working group</option>
            {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      </div>
    </section>
    <section className="progress-panel" aria-labelledby="project-overview-heading">
      <h2 id="project-overview-heading">Project overview</h2>
      <div className="project-editor-intro"><span>Describe the project’s scope, approach, and useful references.</span><span>Optional</span></div>
      <ProjectOverviewEditor initial={initial?.overviewMarkdown ?? ''} onChange={setMarkdown} />
    </section>
    <div className="project-actions">
      <button type="submit" className="primary-action editorial-button" disabled={write.busy || conflict}>{action}</button>
      <a href={cancelPath}>Cancel</a>
    </div>
  </form>;
}
