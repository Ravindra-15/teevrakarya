import { listDialCodes, splitInternationalPhone } from '@teevrakarya/shared';
import { useMemo, useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { NativeSelect } from './NativeSelect';

/** Agencies: Indian mobile only, so the country code is fixed to +91. */
export function IndianPhoneInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <div className="flex">
      <span className="inline-flex items-center rounded-l-md border border-r-0 border-input bg-muted px-3 text-sm font-medium text-muted-foreground">
        +91
      </span>
      <Input
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        placeholder="98765 43210"
        maxLength={16}
        className={cn('rounded-l-none', className)}
        {...props}
      />
    </div>
  );
}

function guessCountry(): string {
  try {
    return new Intl.Locale(navigator.language).maximize().region ?? 'IN';
  } catch {
    return 'IN';
  }
}

interface InternationalPhoneInputProps {
  id: string;
  value: string | undefined;
  onChange: (value: string) => void;
  onBlur?: () => void;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

/**
 * Invited people: any country. Shows a country-code picker and the local number,
 * and reports "+971 501234567" (or "" when empty) for the server to validate.
 */
export function InternationalPhoneInput({
  id,
  value,
  onChange,
  onBlur,
  ...aria
}: InternationalPhoneInputProps) {
  const codes = useMemo(() => listDialCodes(), []);
  const [country, setCountry] = useState(
    () => splitInternationalPhone(value)?.country ?? guessCountry(),
  );
  const [national, setNational] = useState(() => splitInternationalPhone(value)?.national ?? '');

  function emit(nextCountry: string, nextNational: string) {
    const code = codes.find((entry) => entry.country === nextCountry)?.callingCode;
    const digits = nextNational.trim();
    onChange(digits && code ? `+${code} ${digits}` : '');
  }

  return (
    <div className="flex gap-2">
      <NativeSelect
        aria-label="Country code"
        value={country}
        onChange={(event) => {
          setCountry(event.target.value);
          emit(event.target.value, national);
        }}
        className="w-28 shrink-0 sm:w-36"
      >
        {codes.map((entry) => (
          <option key={entry.country} value={entry.country}>
            +{entry.callingCode} · {entry.name}
          </option>
        ))}
      </NativeSelect>
      <Input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        placeholder="Phone number"
        value={national}
        onChange={(event) => {
          setNational(event.target.value);
          emit(country, event.target.value);
        }}
        onBlur={onBlur}
        {...aria}
      />
    </div>
  );
}
