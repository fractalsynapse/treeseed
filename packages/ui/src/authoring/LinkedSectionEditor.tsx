import { useEffect, useRef, type ClipboardEvent, type MouseEvent } from 'react';

export type WordingLink = { id: string; start: number; text: string; label: string };

export function LinkedSectionEditor({ value, links, update, editTarget, instructionsId, activeTarget, targetEditorId, linkLabel, disabled }: {
  value: string;
  links: WordingLink[];
  update: (value: string) => void;
  editTarget: (id: string) => void;
  instructionsId: string;
  activeTarget?: string;
  targetEditorId: string;
  linkLabel?: (link: WordingLink) => string;
  disabled: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  const lastInput = useRef<string | undefined>(undefined);
  const previousTarget = useRef(activeTarget);

  function draw(editor: HTMLDivElement) {
    const nodes: (string | HTMLElement)[] = [];
    let start = 0;
    for (const link of links) {
      nodes.push(value.slice(start, link.start));
      const button = document.createElement('button');
      button.type = 'button';
      button.contentEditable = 'false';
      button.dataset.sectionLink = link.id;
      button.setAttribute('aria-label', linkLabel?.(link) ?? `Edit ${link.label}, ${link.text}`);
      button.setAttribute('aria-expanded', String(link.id === activeTarget));
      if (link.id === activeTarget) button.setAttribute('aria-controls', targetEditorId);
      const wording = document.createElement('span');
      wording.textContent = link.text;
      button.append(wording);
      nodes.push(button);
      start = link.start + link.text.length;
    }
    editor.replaceChildren(...nodes, value.slice(start));
  }

  useEffect(() => {
    const editor = content.current;
    if (!editor || editor === document.activeElement && lastInput.current === value) return;
    draw(editor);
  }, [value, links, activeTarget, targetEditorId, linkLabel]);

  useEffect(() => {
    const previous = previousTarget.current;
    previousTarget.current = activeTarget;
    const editor = content.current;
    if (!editor || activeTarget || !previous) return;
    const target = Array.from(editor.querySelectorAll<HTMLButtonElement>('button[data-section-link]'))
      .find((button) => button.dataset.sectionLink === previous);
    (target ?? editor).focus();
  }, [activeTarget]);

  function paste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const editor = event.currentTarget;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    const text = document.createTextNode(event.clipboardData.getData('text/plain'));
    range.deleteContents();
    range.insertNode(text);
    selection.collapse(text, text.length);
    lastInput.current = editor.innerText;
    update(lastInput.current);
  }

  function openLink(event: MouseEvent<HTMLDivElement>) {
    const target = event.target instanceof Element && event.target.closest<HTMLButtonElement>('button[data-section-link]');
    if (target && target.dataset.sectionLink) editTarget(target.dataset.sectionLink);
  }

  return <div ref={content} className="linked-section-editor" contentEditable={!disabled} role="textbox"
    aria-label="Section text" aria-multiline="true" aria-readonly={disabled} aria-describedby={links.length ? instructionsId : undefined}
    onClick={openLink} onPaste={paste} onInput={(event) => {
      lastInput.current = event.currentTarget.innerText;
      update(lastInput.current);
    }} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) draw(event.currentTarget);
    }} />;
}
