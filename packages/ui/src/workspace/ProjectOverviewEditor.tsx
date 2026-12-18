import { MarkdownEditor } from '../authoring/MarkdownEditor.tsx';

export function ProjectOverviewEditor(props: { initial: string; onChange: (value: string) => void }) {
  return <MarkdownEditor {...props} labelId="project-overview-heading" sourceLabel="Overview Markdown" placeholder="Write a project overview…" />;
}
