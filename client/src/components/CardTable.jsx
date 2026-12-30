import { useLayoutEffect, useRef } from 'react';

/**
 * A table that phones show as cards: one card per row, with the column name above each value.
 * The names come from the header row, so every page only describes its table once.
 */
export default function CardTable({ children, dense = false }) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const table = ref.current;
    const names = [...table.querySelectorAll('thead th')].map((th) =>
      th.classList.contains('actions-col') ? '' : th.textContent.trim()
    );
    // Phones lay the rows out as blocks, which hides from screen readers that this is a table.
    table.setAttribute('role', 'table');
    for (const row of table.querySelectorAll('tbody tr, tfoot tr')) {
      row.setAttribute('role', 'row');
      let column = 0;
      for (const cell of row.cells) {
        cell.setAttribute('role', 'cell');
        cell.dataset.label = names[column] || '';
        cell.classList.toggle('card-actions', names[column] === '');
        column += cell.colSpan;
      }
    }
  });

  return (
    <table ref={ref} className={`table cards${dense ? ' cards-dense' : ''}`}>
      {children}
    </table>
  );
}
