(() => {
  const wrap = document.querySelector('.table-wrap');
  const table = wrap?.querySelector('table');
  const rows = wrap?.querySelector('#deliveryRows');
  if (!wrap || !table || !rows) return;

  let checking = false;
  let scheduled = false;

  function checkForOverlap() {
    if (checking) return;
    checking = true;

    // Testa no layout fluido primeiro. Só ativa a rolagem se um controle ultrapassar sua célula.
    wrap.classList.remove('requires-horizontal-scroll');
    const cells = [...rows.rows].flatMap(row => [...row.cells]);
    const controls = 'input:not([type="hidden"]),select,textarea,button,.duration-badge,.time-stamp';
    const overlaps = cells.some(cell => {
      const bounds = cell.getBoundingClientRect();
      return [...cell.querySelectorAll(controls)].some(element => {
        if (!element.getClientRects().length) return false;
        const rect = element.getBoundingClientRect();
        return rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
      });
    });

    wrap.classList.toggle('requires-horizontal-scroll', overlaps);
    checking = false;
  }

  function scheduleCheck() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      checkForOverlap();
    });
  }

  let previousWidth = -1;
  new ResizeObserver(entries => {
    const width = entries[0]?.contentRect.width ?? wrap.clientWidth;
    if (Math.abs(width - previousWidth) > 1) {
      previousWidth = width;
      scheduleCheck();
    }
  }).observe(wrap);

  new MutationObserver(scheduleCheck).observe(rows, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true
  });
  window.addEventListener('resize', scheduleCheck, { passive: true });
  scheduleCheck();
})();

