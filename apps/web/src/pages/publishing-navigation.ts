const shell = document.querySelector<HTMLElement>('[data-publishing-shell]');
const toggle = shell?.querySelector<HTMLButtonElement>('[data-publishing-rail-toggle]');

if (shell && toggle) {
  const syncWorkspaceAnchor = () => {
    if (location.pathname !== '/work') return;
    const links = shell.querySelectorAll<HTMLAnchorElement>('.workspace-rail a');
    const current = [...links].find(link => link.hash && link.hash === location.hash) ?? links[0];
    for (const link of links) {
      if (link === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  };
  syncWorkspaceAnchor();
  window.addEventListener('hashchange', syncWorkspaceAnchor);

  const update = (collapsed: boolean) => {
    shell.classList.toggle('rail-collapsed', collapsed);
    const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', label);
    toggle.querySelector('.shell-tooltip')!.textContent = label;
  };
  try { update(localStorage.getItem('treeseed-sidebar-collapsed') === 'true'); } catch { /* storage can be disabled */ }
  toggle.hidden = false;
  toggle.addEventListener('click', () => {
    const collapsed = !shell.classList.contains('rail-collapsed');
    update(collapsed);
    try { localStorage.setItem('treeseed-sidebar-collapsed', String(collapsed)); } catch { /* the control still works */ }
  });
}

export {};
