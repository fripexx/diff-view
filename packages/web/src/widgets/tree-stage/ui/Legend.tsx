import { useExplore } from '@/features/explore';

/** A slab of a block in the drawing: its base is at `y`. */
function Slab({ y, height, color }: { y: number; height: number; color: string }) {
  const top = y - height;
  const left = `8,${top} 36,${top + 12} 36,${y + 12} 8,${y}`;
  const right = `36,${top + 12} 64,${top} 64,${y} 36,${y + 12}`;
  const cap = `36,${top - 12} 64,${top} 36,${top + 12} 8,${top}`;
  return (
    <>
      <g style={{ fill: `var(--${color})` }}>
        <polygon points={cap} />
        <polygon points={left} />
        <polygon points={right} />
      </g>
      <polygon points={left} opacity=".08" />
      <polygon points={right} opacity=".22" />
    </>
  );
}

const KEYS = [
  ['added', 'Нове'],
  ['changed', 'Змінене'],
  ['', 'Без змін'],
  ['removed', 'Видалене'],
  ['moved', 'Переміщене'],
] as const;

export function Legend() {
  const isDiff = useExplore((state) => state.lens === 'diff');
  const isModule = useExplore((state) => state.place.kind === 'module');
  return (
    <>
      <h3>Що означають блоки й кольори</h3>
      <div className="leg">
        {isModule ? (
          <div className="all">
            <p>
              <b>Кожен блок з гілкою</b> є файлом, його висота означає кількість рядків.
            </p>
            <p>
              <b>Блоки без гілок</b> є сусідніми модулями. У них теж можна зайти.
            </p>
          </div>
        ) : (
          <>
            <svg viewBox="0 0 112 112" role="img" aria-label="Блок із трьох частин: ui, model, api">
              <Slab y={94} height={20} color="block" />
              <Slab y={71} height={32} color={isDiff ? 'changed' : 'block'} />
              <Slab y={36} height={16} color="block" />
              <text x="70" y="88">
                ui
              </text>
              <text x="70" y="59">
                model
              </text>
              <text x="70" y="32">
                api
              </text>
            </svg>
            <div>
              <p>
                <b>Висота</b> означає кількість рядків коду.
              </p>
              <p>
                <b>Поділ</b> показує частини модуля: ui, model, api, lib.
                {isDiff && ' Жовта частина змінилася.'}
              </p>
            </div>
          </>
        )}
        <div className="keys">
          {isDiff &&
            KEYS.map(([name, title]) => (
              <span key={title}>
                <i className={`k ${name}`} />
                {title}
              </span>
            ))}
          <span>
            <i className="k pick" />
            Вибраний блок
          </span>
        </div>
      </div>
    </>
  );
}
