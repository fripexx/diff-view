import {
  useCallback,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefCallback,
  type ToggleEvent,
} from 'react';

const WIDTH = 320;

interface TriggerProps {
  ref: RefCallback<HTMLButtonElement>;
  popoverTarget: string;
  'aria-haspopup': 'dialog';
}

interface PopoverProps {
  label: string;
  trigger: (props: TriggerProps) => ReactNode;
  children: (close: () => void) => ReactNode;
  onOpen?: () => void;
}

/** A menu under its button. It never leaves the window, and is rendered only while open. */
export function Popover({ label, trigger, children, onOpen }: PopoverProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [isOpen, setOpen] = useState(false);
  const setButton = useCallback<RefCallback<HTMLButtonElement>>((element) => {
    button.current = element;
  }, []);

  const place = (event: ToggleEvent): void => {
    if (event.newState !== 'open' || !button.current || !popover.current) return;
    const box = button.current.getBoundingClientRect();
    const width = Math.min(WIDTH, innerWidth - 16);
    const left = Math.max(8, Math.min(box.left, innerWidth - width - 8));
    popover.current.style.top = `${box.bottom + 4}px`;
    popover.current.style.left = `${left}px`;
    setOpen(true);
  };
  const toggled = (event: ToggleEvent): void => {
    if (event.newState === 'open') onOpen?.();
    else setOpen(false);
  };

  return (
    <>
      {trigger({ ref: setButton, popoverTarget: id, 'aria-haspopup': 'dialog' })}
      <div
        ref={popover}
        id={id}
        className="pop"
        popover="auto"
        role="dialog"
        aria-label={label}
        onBeforeToggle={place}
        onToggle={toggled}
      >
        {isOpen && children(() => popover.current?.hidePopover())}
      </div>
    </>
  );
}
