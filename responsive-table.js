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
    wrap.classList.remove('requires-horizontal-scroll');

    const selectors = 'input:not([type="hidden"]),select,textarea,button,.duration-badge,.time-stamp';
    const overlaps = [...rows.rows].some(row => {
      const controls = [...row.cells].flatMap((cell, cellIndex) =>
        [...cell.querySelectorAll(selectors)]
          .filter(element => element.getClientRects().length)
          .map(element => ({ cellIndex, rect: element.getBoundingClientRect() }))
      );

      return controls.some((first, index) => controls.slice(index + 1).some(second => {
        if (first.cellIndex === second.cellIndex) return false;
        const horizontal = Math.min(first.rect.right, second.rect.right) - Math.max(first.rect.left, second.rect.left);
        const vertical = Math.min(first.rect.bottom, second.rect.bottom) - Math.max(first.rect.top, second.rect.top);
        return horizontal > 2 && vertical > 2;
      }));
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
