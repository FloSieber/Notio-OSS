"use client";

import { useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Branch } from "@radix-ui/react-dismissable-layer";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export type SelectMenuOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

export function SelectMenu({
  ariaLabel,
  value,
  options,
  onValueChange,
  multiple = false,
  placeholder = "Auswählen",
  className,
}: {
  ariaLabel: string;
  value: string | readonly string[];
  options: readonly SelectMenuOption[];
  onValueChange: (value: string | string[]) => void;
  multiple?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listId = useId();
  const selectedValues = typeof value === "string" ? [value] : value;
  const selectedOptions = options.filter((option) => selectedValues.includes(option.value));
  const triggerLabel = multiple
    ? selectedOptions.length > 1 ? `${selectedOptions.length} ausgewählt` : selectedOptions[0]?.label ?? placeholder
    : selectedOptions[0]?.label ?? placeholder;

  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
  }

  function focusOption(index: number, direction: 1 | -1) {
    if (options.length === 0) return;
    let candidate = index;
    for (let attempt = 0; attempt < options.length; attempt += 1) {
      candidate = (candidate + options.length) % options.length;
      if (!options[candidate].disabled) {
        setActiveIndex(candidate);
        optionRefs.current[candidate]?.focus();
        return;
      }
      candidate += direction;
    }
  }

  function selectOption(option: SelectMenuOption) {
    if (option.disabled) return;
    if (multiple) {
      const nextValues = selectedValues.includes(option.value)
        ? selectedValues.filter((selectedValue) => selectedValue !== option.value)
        : [...selectedValues, option.value];
      onValueChange(nextValues);
      return;
    }
    onValueChange(option.value);
    changeOpen(false);
  }

  function handleOptionKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusOption(index + 1, 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusOption(index - 1, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusOption(0, 1);
    } else if (event.key === "End") {
      event.preventDefault();
      focusOption(options.length - 1, -1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectOption(options[index]);
    }
  }

  return (
    <Popover open={open} onOpenChange={(nextOpen) => {
      if (nextOpen) {
        const selectedIndex = options.findIndex((option) => selectedValues.includes(option.value) && !option.disabled);
        const firstEnabledIndex = options.findIndex((option) => !option.disabled);
        setActiveIndex(selectedIndex >= 0 ? selectedIndex : Math.max(firstEnabledIndex, 0));
      }
      changeOpen(nextOpen);
    }}>
      <PopoverTrigger asChild>
        <button
          aria-controls={listId}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          className={`database-query-select-trigger${className ? ` ${className}` : ""}`}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && !open) {
              event.preventDefault();
              changeOpen(true);
            }
          }}
          ref={triggerRef}
          type="button"
        >
          <span>{triggerLabel}</span>
          <ChevronDown aria-hidden="true" size={13} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={`${ariaLabel} Optionen`}
        className="database-query-select-popover"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          requestAnimationFrame(() => {
            const option = optionRefs.current[activeIndex];
            if (option) option.focus();
            else document.getElementById(listId)?.focus();
          });
        }}
        side="bottom"
        sideOffset={4}
      >
        <Branch asChild>
          <div
            aria-label={`${ariaLabel} Optionen`}
            aria-multiselectable={multiple || undefined}
            className="database-query-select-listbox"
            id={listId}
            role="listbox"
            tabIndex={options.length === 0 ? 0 : -1}
          >
            {options.map((option, index) => {
              const selected = selectedValues.includes(option.value);
              return (
                <button
                  aria-selected={selected}
                  className="database-query-select-option"
                  data-active={activeIndex === index || undefined}
                  disabled={option.disabled}
                  key={option.value}
                  onClick={() => selectOption(option)}
                  onFocus={() => setActiveIndex(index)}
                  onKeyDown={(event) => handleOptionKeyDown(event, index)}
                  ref={(element) => { optionRefs.current[index] = element; }}
                  role="option"
                  tabIndex={activeIndex === index && !option.disabled ? 0 : -1}
                  type="button"
                >
                  <span>{option.label}</span>
                  {selected && <Check aria-hidden="true" size={13} />}
                </button>
              );
            })}
            {options.length === 0 && <span className="database-query-select-empty">Keine Optionen</span>}
          </div>
        </Branch>
      </PopoverContent>
    </Popover>
  );
}