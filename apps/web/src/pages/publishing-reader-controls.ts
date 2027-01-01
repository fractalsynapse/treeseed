function enhanceReader(reader: HTMLElement) {
  const tools = reader.querySelector<HTMLElement>('.publication-reading-tools')!;
  const fullScreen = tools.querySelector<HTMLButtonElement>('[data-reader-fullscreen]')!;
  const citationSelection = reader.querySelector<HTMLSelectElement>('[data-choose-citation]');
  const jump = tools.querySelector<HTMLSelectElement>('[data-reader-jump]')!;
  let focusDialog: HTMLDialogElement | undefined;

  const currentAnchor = () => decodeFragment(location.hash.slice(1));
  const syncContents = () => {
    const anchor = currentAnchor();
    if ([...jump.options].some(option => option.value === anchor)) jump.value = anchor;
    for (const link of reader.querySelectorAll<HTMLAnchorElement>('.release-toc a')) {
      if (link.hash.slice(1) === anchor) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  };
  if (jump.options.length > 1) tools.querySelector<HTMLElement>('[data-reader-section-picker]')!.hidden = false;
  jump.addEventListener('change', () => {
    if (!jump.value) return;
    if (location.hash === '#' + jump.value) document.getElementById(jump.value)?.scrollIntoView();
    else location.hash = jump.value;
  });
  window.addEventListener('hashchange', syncContents);
  syncContents();

  const updateFullscreen = () => {
    const active = document.fullscreenElement === reader || Boolean(focusDialog?.open);
    reader.classList.toggle('reading-fullscreen', active);
    const label = active ? 'Exit full screen' : 'Full screen';
    fullScreen.setAttribute('aria-label', label);
    fullScreen.title = label;
    fullScreen.setAttribute('aria-pressed', String(active));
    fullScreen.querySelector<HTMLElement>('[data-enter-fullscreen]')!.hidden = active;
    fullScreen.querySelector<HTMLElement>('[data-exit-fullscreen]')!.hidden = !active;
  };

  const openFocusDialog = (anchor: string) => {
    const locationInPage = document.createComment('reader position');
    const scrollTop = window.scrollY;
    reader.before(locationInPage);
    const dialog = document.createElement('dialog');
    dialog.className = 'reader-focus-dialog';
    dialog.setAttribute('aria-label', 'Full-screen reader');
    document.body.append(dialog);
    dialog.append(reader);
    focusDialog = dialog;
    dialog.addEventListener('close', () => {
      locationInPage.replaceWith(reader);
      dialog.remove();
      focusDialog = undefined;
      updateFullscreen();
      fullScreen.focus({ preventScroll: true });
      window.scrollTo(0, scrollTop);
    }, { once: true });
    dialog.showModal();
    updateFullscreen();
    fullScreen.focus({ preventScroll: true });
    if (anchor) document.getElementById(anchor)?.scrollIntoView();
  };

  fullScreen.hidden = false;
  fullScreen.addEventListener('click', async () => {
    if (focusDialog?.open) {
      focusDialog.close();
    } else if (document.fullscreenElement === reader) {
      await document.exitFullscreen();
    } else {
      const anchor = citationSelection?.options[visibleCitationIndex(citationSelection, tools)]?.dataset.anchor ?? currentAnchor();
      if (reader.requestFullscreen && document.fullscreenEnabled) {
        try {
          await reader.requestFullscreen();
          if (anchor) document.getElementById(anchor)?.scrollIntoView();
          return;
        } catch { /* Use the reading dialog when the browser cannot enter full screen. */ }
      }
      openFocusDialog(anchor);
    }
  });
  document.addEventListener('fullscreenchange', updateFullscreen);
  updateFullscreen();

  const cite = tools.querySelector<HTMLButtonElement>('[data-reader-cite]');
  const citation = reader.querySelector<HTMLDialogElement>('[data-reader-citation]');
  const selection = citationSelection;
  if (!cite || !citation || !selection) return;
  const text = citation.querySelector<HTMLTextAreaElement>('[data-citation-text]')!;
  const status = citation.querySelector<HTMLElement>('[data-citation-status]')!;
  const updateCitation = () => {
    text.value = selection.selectedOptions[0]?.dataset.citation ?? '';
    status.textContent = '';
  };
  selection.addEventListener('change', updateCitation);
  const save = tools.querySelector<HTMLButtonElement>('[data-reader-save]');
  if (save) {
    const feedback = tools.querySelector<HTMLElement>('[data-reader-save-feedback]')!;
    const saveStatus = tools.querySelector<HTMLElement>('[data-reader-save-status]')!;
    save.hidden = false;
    save.addEventListener('click', async () => {
      const visible = selection.options[visibleCitationIndex(selection, tools)];
      const target = visible?.dataset.edition ? visible : [...selection.options].find(option => option.dataset.edition);
      if (!target?.dataset.edition) return;
      const payload = new URLSearchParams({ action: 'save', edition: target.dataset.edition });
      if (save.dataset.slug && save.dataset.release) {
        payload.set('slug', save.dataset.slug);
        payload.set('release', save.dataset.release);
      } else if (target.dataset.book) {
        payload.set('book', target.dataset.book);
      }
      if (target.dataset.section) payload.set('section', target.dataset.section);
      save.disabled = true;
      feedback.hidden = false;
      saveStatus.textContent = '';
      try {
        const response = await fetch('/work/research', { method: 'POST', body: payload,
          headers: { Accept: 'application/json' }, redirect: 'manual' });
        if (!response.ok) throw new Error('The reference could not be saved. Reopen the reader and try again.');
        saveStatus.textContent = 'Reference saved.';
      } catch (error) {
        saveStatus.textContent = error instanceof Error ? error.message : 'The reference could not be saved.';
      } finally {
        save.disabled = false;
      }
    });
  }

  cite.hidden = false;
  cite.addEventListener('click', () => {
    selection.selectedIndex = visibleCitationIndex(selection, tools);
    updateCitation();
    citation.showModal();
    selection.focus();
  });
  citation.addEventListener('close', () => cite.focus({ preventScroll: true }));

  const copy = async (linkOnly: boolean) => {
    const value = linkOnly ? selection.value : selection.selectedOptions[0]?.dataset.citation ?? '';
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = linkOnly ? 'Link copied.' : 'Citation copied.';
    } catch {
      text.value = value;
      text.focus();
      text.select();
      status.textContent = 'Copy the selected text.';
    }
  };
  citation.querySelector('[data-copy-citation]')!.addEventListener('click', () => void copy(false));
  citation.querySelector('[data-copy-citation-link]')!.addEventListener('click', () => void copy(true));
}

function visibleCitationIndex(selection: HTMLSelectElement, tools: HTMLElement) {
  const anchor = decodeFragment(location.hash.slice(1));
  const toolbarBottom = tools.getBoundingClientRect().bottom;
  let best = 0;
  for (const [index, option] of [...selection.options].entries()) {
    if (!option.dataset.anchor) continue;
    const target = document.getElementById(option.dataset.anchor);
    if (target && target.getBoundingClientRect().top <= toolbarBottom + 24) best = index;
    if (option.dataset.anchor === anchor && target &&
      target.getBoundingClientRect().top >= toolbarBottom - 8 && target.getBoundingClientRect().top < innerHeight) {
      best = index;
      break;
    }
  }
  return best;
}

function decodeFragment(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

for (const reader of document.querySelectorAll<HTMLElement>('[data-publication-reader]')) enhanceReader(reader);

export {};
