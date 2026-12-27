import type { CSSProperties } from 'react';
import { DEAD_TITLES } from '@/entities/review';
import { useExplore } from '@/features/explore';
import { isInRows, type Direction } from '@/shared/scheme';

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

const LINES = [
  ['var(--ink-soft)', 'імпорт', ''],
  ['var(--added)', 'новий', ''],
  ['var(--removed)', 'прибраний', 'da'],
  ['var(--moved)', 'переміщення', 'da'],
  ['var(--violation)', 'порушення', ''],
] as const;

const heat = (level: number): CSSProperties =>
  ({ '--k': `var(--heat-${level})` }) as CSSProperties;

function DeadLegend() {
  return (
    <div className="leg wide">
      <p>
        <b>Тупик</b> є кодом, до якого не можна дійти від app. Решта бліда.
      </p>
      <p>
        <b>Риска на кінці лінії</b> стоїть там, де ланцюжок обривається: далі цей код ніхто не
        використовує.
      </p>
      <div className="keys">
        {([3, 2, 1] as const).map((level) => (
          <span key={level}>
            <i className="k heat" style={heat(level)} />
            {DEAD_TITLES[level]}
          </span>
        ))}
        <span>
          <i className="k heat maybe" style={heat(3)} />
          Можливо, не тупик
        </span>
      </div>
    </div>
  );
}

const WAYS: Record<Direction, string> = {
  right: 'зліва направо',
  left: 'справа наліво',
  down: 'згори вниз',
  up: 'знизу вгору',
};

function SchemeLegend() {
  const { direction, weight } = useExplore((state) => state.scheme);
  const inRows = isInRows(direction);
  const lanes = inRows ? 'рядки' : 'стовпці';
  return (
    <>
      <h3>Як читати схему</h3>
      <div className="leg wide">
        <p>
          <b>Кожна картка</b> є модулем. {inRows ? 'Рядки' : 'Стовпці'} йдуть {WAYS[direction]} від
          верхнього шару до нижнього. Довгий шар{' '}
          {inRows ? 'переноситься на новий рядок' : 'стоїть у кілька рядів поруч'}. Напрямок
          змінюється в меню «Вигляд».
        </p>
        <p>
          <b>Лінія</b> веде {WAYS[direction]}, від того, хто імпортує, до того, від кого він залежить.
          Порушення позначено червоним.
        </p>
        <p>
          <b>shared</b> розкрито: ui, api, lib та інші папки поводяться як шари, а їхні елементи як
          модулі. Число праворуч показує, скільки модулів використовують елемент. Звичайні лінії до
          shared зʼявляються, коли вибрати або навести картку чи елемент.
        </p>
        <p>
          <b>Подвійне натискання</b> відкриває модуль або елемент shared: {lanes} стають його
          папками, картки файлами, а сусіди стоять по краях. Те саме на файлі показує його код.
        </p>
        <p>
          <b>Опис</b> узято з першого абзацу README.md модуля. Курсивом написано там, де README
          немає.
        </p>
        {weight && (
          <p>
            <b>Висота картки</b> показує кількість рядків коду. Картка вдвічі вища, коли коду
            вчетверо більше. Елементи shared менші за картки вдвічі, а сусідні модулі всередині
            модуля мають однакову висоту.
          </p>
        )}
        <p>
          <b>Смужка ліворуч</b> показує, що зробила гілка: зелена нове, жовта змінене, синя
          переміщене. Прибране обведено пунктиром, а червона рамка означає порушення.
        </p>
        <div className="keys">
          {LINES.map(([color, title, style]) => (
            <span className="ln" key={title} style={{ '--e': color } as CSSProperties}>
              <i className={style} />
              {title}
            </span>
          ))}
        </div>
        <p className="soft">Схему малює React Flow (MIT).</p>
      </div>
    </>
  );
}

export function Legend() {
  const isDead = useExplore((state) => state.lens === 'dead');
  return (
    <>
      {isDead && <DeadLegend />}
      <ViewLegend />
    </>
  );
}

function ViewLegend() {
  const isScheme = useExplore((state) => state.view === 'scheme');
  const isDiff = useExplore((state) => state.lens === 'diff');
  const isModule = useExplore((state) => state.place.kind === 'module');
  if (isScheme) return <SchemeLegend />;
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
