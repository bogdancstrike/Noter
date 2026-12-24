/** The Tasks view's looks. */
export const STYLE = `
.tasks { max-width: 1180px; margin: 0 auto; }
.tasks--list { max-width: 760px; }
.tasks__add { margin: 0 0 8px; }
.tasks__field, .tasks__edit.input { width: 100%; box-sizing: border-box; }
.tasks__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; margin-bottom: 12px; }
.tasks__summary { flex: 1; color: var(--text-dim); font-size: 13px; }
.tasks__filters { display: flex; gap: 2px; background: var(--bg); border: 1px solid var(--line); border-radius: var(--radius); padding: 2px; }
.tasks__filter { border: 0; background: none; font: inherit; font-size: 12px; color: var(--text-dim); padding: 3px 10px; border-radius: var(--radius); cursor: pointer; }
.tasks__filter[aria-checked="true"] { background: var(--accent-dim); color: var(--text); }
.tasks__board { display: grid; grid-template-columns: repeat(3, minmax(200px, 1fr)); gap: 12px; align-items: start; overflow-x: auto; }
.tasks__col { min-width: 0; min-height: 220px; padding: 10px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--bg); }
.tasks__col.is-over { border-color: var(--accent); background: var(--accent-dim); }
.tasks__col.is-refused { border-color: var(--danger); }
.tasks__colhead { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; font-size: 13px; font-weight: 600; }
.tasks__count { min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--panel); color: var(--text-dim); font-size: 12px; font-weight: 500; text-align: center; }
.tasks__cards { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; list-style: none; margin: 0; padding: 0; }
.tasks__card { padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); cursor: grab; }
.tasks__card:hover { border-color: var(--accent); }
.tasks__card:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.tasks__card.is-dragged { opacity: 0.4; }
.tasks__cardtop, .tasks__main { display: flex; gap: 8px; align-items: baseline; min-width: 0; }
.tasks__main { flex: 1; }
.tasks__cardfoot { display: flex; align-items: center; gap: 8px; min-height: 22px; margin-top: 4px; }
.tasks__cardfoot .tasks__where { flex: 1; max-width: none; }
.tasks__page { margin: 14px 0; }
.tasks__pagetitle { display: block; margin: 0; border: 0; background: none; font: inherit; font-weight: 600; color: var(--text); padding: 0; text-align: start; }
button.tasks__pagetitle { cursor: pointer; }
button.tasks__pagetitle:hover { color: var(--accent); }
.tasks__list { list-style: none; margin: 6px 0 0; padding: 0; }
.tasks__row { display: flex; align-items: baseline; gap: 10px; padding: 3px 0; }
.tasks__text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.is-done .tasks__text { color: var(--text-dim); text-decoration: line-through; }
.tasks__where { max-width: 40%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-dim); font-size: 12px; }
.tasks__date { white-space: nowrap; color: var(--text-dim); font-size: 12px; }
.tasks__date.is-overdue { color: var(--danger); font-weight: 600; }
.tasks__acts { display: inline-flex; gap: 2px; opacity: 0.55; }
.tasks__card:hover .tasks__acts, .tasks__card:focus-within .tasks__acts, .tasks__row:hover .tasks__acts, .tasks__row:focus-within .tasks__acts { opacity: 1; }
.tasks__act { display: inline-flex; padding: 3px; border: 0; border-radius: var(--radius); background: none; color: var(--text-dim); cursor: pointer; }
.tasks__act:hover { color: var(--accent); }
.tasks__act.tasks__delete:hover { color: var(--danger); }
.tasks__empty, .tasks__deleted { color: var(--text-dim); font-size: 13px; }
.tasks__deleted { position: sticky; top: 0; z-index: 1; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: 6px 10px; }
.tasks__undo, .tasks__more { border: 0; background: none; padding: 0; font: inherit; color: var(--accent); cursor: pointer; }
.tasks__dismiss { margin-inline-start: 12px; color: var(--text-dim); }
.tasks__more { margin-top: 8px; font-size: 12px; }
`;
