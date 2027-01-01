for (const list of document.querySelectorAll<HTMLOListElement>('[data-homepage-order]')) {
  let dragged: HTMLLIElement | null = null;

  function move(row: HTMLLIElement, target: HTMLLIElement, after: boolean) {
    if (row === target) return;
    if (after) target.after(row);
    else target.before(row);
  }

  function rowAt(target: EventTarget | null) {
    const row = target instanceof Element ? target.closest<HTMLLIElement>('li') : null;
    return row?.parentElement === list ? row : null;
  }

  function dropAt(clientY: number, target: EventTarget | null) {
    const other = rowAt(target);
    if (!dragged || !other) return;
    const bounds = other.getBoundingClientRect();
    move(dragged, other, clientY > bounds.top + bounds.height / 2);
  }

  function clearDrag() {
    dragged?.removeAttribute('data-dragging');
    dragged = null;
  }

  for (const handle of list.querySelectorAll<HTMLButtonElement>('[data-homepage-handle]')) {
    const row = rowAt(handle)!;
    handle.hidden = false;
    handle.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      const neighbor = down ? row.nextElementSibling : row.previousElementSibling;
      if (neighbor instanceof HTMLLIElement) {
        move(row, neighbor, down);
        handle.focus();
      }
    });
    handle.addEventListener('dragstart', event => {
      if (!event.dataTransfer) return;
      dragged = row;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', handle.getAttribute('aria-label') ?? '');
      row.setAttribute('data-dragging', '');
    });
    handle.addEventListener('dragend', clearDrag);
    handle.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' || !event.isPrimary) return;
      handle.setPointerCapture(event.pointerId);
      dragged = row;
      row.setAttribute('data-dragging', '');
    });
    handle.addEventListener('pointerup', event => {
      if (event.pointerType === 'mouse' || !event.isPrimary) return;
      dropAt(event.clientY, document.elementFromPoint(event.clientX, event.clientY));
      clearDrag();
    });
    handle.addEventListener('lostpointercapture', clearDrag);
  }

  list.addEventListener('dragover', event => {
    if (!dragged || !rowAt(event.target)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  });
  list.addEventListener('drop', event => {
    if (!dragged) return;
    event.preventDefault();
    dropAt(event.clientY, event.target);
    clearDrag();
  });
}

export {};
