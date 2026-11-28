// フォームの 1 項目（x_username 以外）。値は親が持つ。
import { Checkbox, Fieldset, RadioGroup, Select, Textarea, TextField } from '../../index';
import type { FieldType, FormField } from './logic';

export interface FieldInputProps {
  field: FormField;
  value: string | string[] | undefined;
  error?: string;
  onChange: (value: string | string[]) => void;
}

const INPUT_TYPES: ReadonlySet<FieldType> = new Set(['text', 'email', 'tel', 'number', 'date']);

export function FieldInput({ field, value, error, onChange }: FieldInputProps) {
  const text = typeof value === 'string' ? value : '';
  const options = field.options ?? [];
  const common = { label: field.label, required: field.required, error };

  switch (field.type) {
    case 'textarea':
      return <Textarea {...common} name={field.name} value={text} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
    case 'select':
      return (
        <Select
          {...common}
          name={field.name}
          value={text}
          placeholder="選択してください"
          options={options.map((o) => ({ value: o, label: o }))}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'radio':
      return (
        <RadioGroup
          {...common}
          name={field.name}
          value={text}
          inline={field.columns === 2}
          options={options.map((o) => ({ value: o, label: o }))}
          onChange={onChange}
        />
      );
    case 'checkbox': {
      const picked = Array.isArray(value) ? value : [];
      return (
        <Fieldset {...common} role="group" inline={field.columns === 2}>
          {options.map((o) => (
            <Checkbox
              key={o}
              name={field.name}
              value={o}
              label={o}
              checked={picked.includes(o)}
              onChange={(e) => onChange(e.target.checked ? [...picked, o] : picked.filter((p) => p !== o))}
            />
          ))}
        </Fieldset>
      );
    }
    default: {
      const type = INPUT_TYPES.has(field.type) ? field.type : 'text';
      return (
        <TextField
          {...common}
          name={field.name}
          type={type}
          inputMode={type === 'tel' ? 'tel' : type === 'number' ? 'decimal' : undefined}
          autoComplete={type === 'email' ? 'email' : type === 'tel' ? 'tel' : undefined}
          value={text}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    }
  }
}
