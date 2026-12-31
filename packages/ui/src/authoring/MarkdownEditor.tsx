import { useEffect, useRef, useState, type Ref } from 'react';
import { MDXEditor, toolbarPlugin, headingsPlugin, listsPlugin, linkPlugin, linkDialogPlugin, quotePlugin, markdownShortcutPlugin,
  codeBlockPlugin, codeMirrorPlugin, InsertCodeBlock, UndoRedo, BlockTypeSelect, BoldItalicUnderlineToggles, ListsToggle, CreateLink, Separator, type MDXEditorMethods, type MDXEditorProps } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';

function markdownPlugins(compact: boolean, code = false) {
  return [headingsPlugin(), listsPlugin(), linkPlugin(), linkDialogPlugin(), ...(compact ? [quotePlugin()] : []), markdownShortcutPlugin(),
    ...(code ? [codeBlockPlugin({ defaultCodeBlockLanguage: 'text' }), codeMirrorPlugin({ codeBlockLanguages: {
      text: 'Plain text', javascript: 'JavaScript', js: 'JavaScript', typescript: 'TypeScript', ts: 'TypeScript',
      json: 'JSON', css: 'CSS', html: 'HTML', python: 'Python', bash: 'Shell', sql: 'SQL',
    } })] : []),
    toolbarPlugin(compact ? { toolbarClassName: 'toolbar compact-formatting', toolbarContents: () => <>
      <BlockTypeSelect /><span className="compact-emphasis"><BoldItalicUnderlineToggles options={['Bold', 'Italic']} /></span>
      <span className="compact-bullets"><ListsToggle options={['bullet']} /></span><span className="compact-link"><CreateLink /></span>
    </> } : { toolbarContents: () => <><UndoRedo /><Separator /><BlockTypeSelect /><Separator />
      <BoldItalicUnderlineToggles options={['Bold','Italic']} /><ListsToggle options={['bullet','number']} /><CreateLink />{code && <InsertCodeBlock />}</> }),
  ];
}
const plugins = markdownPlugins(false);
const compactPlugins = markdownPlugins(true);
const writingPlugins = markdownPlugins(false, true);
const compactTranslation: NonNullable<MDXEditorProps['translation']> = (key, fallback, values) => key === 'toolbar.blockTypeSelect.placeholder'
  ? 'Paragraph' : fallback.replace(/{{(\w+)}}/g, (token, variable: string) => String(values?.[variable] ?? token));

export function MarkdownEditor({ initial, onChange, labelId, sourceLabel, placeholder, compact = false, code = false, editorRef }: { initial: string;
  onChange: (value: string) => void; labelId: string; sourceLabel: string; placeholder?: string; compact?: boolean; code?: boolean; editorRef?: Ref<MDXEditorMethods> }) {
  const root = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<string>();
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    function labelEditor() {
      const editor = container?.querySelector('.mdxeditor-contenteditable-wrapper [contenteditable=true]');
      editor?.setAttribute('role', 'textbox');
      editor?.setAttribute('aria-multiline', 'true');
      editor?.setAttribute('aria-labelledby', labelId);
    }
    labelEditor();
    const observer = new MutationObserver(labelEditor);
    observer.observe(container, { childList:true, subtree:true });
    return () => observer.disconnect();
  }, [labelId]);
  if (source !== undefined) {
    return <div className={compact ? 'markdown-source' : 'project-fields'}>
      <p role="status">Some formatting couldn’t open in the rich-text editor. You can edit the Markdown source here.</p>
      <label className={compact ? 'field' : undefined}>{sourceLabel}<textarea rows={8} value={source} maxLength={262144} onChange={(event) => {
        setSource(event.currentTarget.value);
        onChange(event.currentTarget.value);
      }} /></label>
    </div>;
  }
  return <div ref={root}><MDXEditor ref={editorRef} className={compact ? undefined : 'project-overview-editor'} contentEditableClassName={compact ? 'wording' : 'project-prose'}
    markdown={initial} onChange={(value, normalized) => { if (!normalized) onChange(value); }} placeholder={placeholder}
    onError={({ source: markdown }) => { setSource(markdown); }} suppressHtmlProcessing plugins={code ? writingPlugins : compact ? compactPlugins : plugins}
    translation={compact ? compactTranslation : undefined} /></div>;
}
