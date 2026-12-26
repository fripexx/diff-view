interface SegmentedProps<T extends string> {
  label: string;
  options: { id: T; title: string }[];
  selected: T | null;
  onSelect: (id: T) => void;
}

export function Segmented<T extends string>({
  label,
  options,
  selected,
  onSelect,
}: SegmentedProps<T>) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(({ id, title }) => (
        <button key={id} aria-pressed={id === selected} onClick={() => onSelect(id)}>
          {title}
        </button>
      ))}
    </div>
  );
}
