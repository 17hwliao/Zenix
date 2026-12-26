import {useEffect, useId, useRef, useState} from 'react';
import {Check, ChevronDown} from 'lucide-react';

type Props<T extends string | number> = {
  label: string;
  value: T;
  options: readonly {value: T; label: string}[];
  variant?: 'segmented' | 'sheet';
  disabled?: boolean;
  onChange: (value: T) => void;
};

export default function GlassSelect<T extends string | number>({
  label, value, options, variant = 'segmented', disabled, onChange,
}: Props<T>) {
  const id = useId();
  const sheet = variant === 'sheet';
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = options.findIndex(item => item.value === value);
  useEffect(() => {
    if (!open) return;
    buttons.current[Math.max(0, selected)]?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, selected]);

  function choose(index: number) {
    if (sheet) {
      setOpen(false);
      trigger.current?.focus();
    }
    if (index !== selected && !disabled) onChange(options[index].value);
  }

  return <div className="glass-choice" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
  }}>
    <strong id={id}>{label}</strong>
    {sheet && <button type="button" ref={trigger} className="glass-trigger" aria-expanded={open}
      aria-labelledby={id + ' ' + id + '-value'} aria-controls={open ? id + '-list' : undefined}
      aria-haspopup="listbox" disabled={disabled} onClick={() => setOpen(!open)}
      onKeyDown={event => {
        if (['ArrowUp','ArrowDown'].includes(event.key)) { event.preventDefault(); setOpen(true); }
      }}>
      <span id={id + '-value'}>{options[selected]?.label ?? '请选择歌单'}</span><ChevronDown size={17}/>
    </button>}
    {(!sheet || open) && <div className={'glass-' + variant} id={id + '-list'}
      role={sheet ? 'listbox' : 'radiogroup'} aria-labelledby={id}>
      {options.map((option, index) => <button type="button" key={option.value}
        ref={button => { buttons.current[index] = button; }}
        role={sheet ? 'option' : 'radio'} aria-checked={sheet ? undefined : index === selected}
        aria-selected={sheet ? index === selected : undefined} aria-disabled={disabled}
        tabIndex={index === Math.max(0, selected) ? 0 : -1}
        onClick={() => choose(index)} onKeyDown={event => {
          const keys: Record<string, number> = {ArrowUp: index-1, ArrowLeft: index-1, ArrowDown: index+1,
            ArrowRight: index+1, Home: 0, End: options.length-1};
          if (!Object.hasOwn(keys, event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          if (disabled) return;
          const next = (keys[event.key] + options.length) % options.length;
          buttons.current[next]?.focus();
          if (!sheet) choose(next);
        }}>
        {option.label}{sheet && index === selected && <Check size={16}/>}
      </button>)}
    </div>}
  </div>;
}
