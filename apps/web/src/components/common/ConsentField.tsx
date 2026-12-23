import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import { Link } from 'react-router';
import { Checkbox } from '@/components/ui/checkbox';

/** DPDP consent: an explicit, unticked checkbox with a link to the privacy notice. */
export function ConsentField<T extends FieldValues>({
  control,
  name,
  error,
}: {
  control: Control<T>;
  name: Path<T>;
  error?: string;
}) {
  return (
    <div className="grid gap-2">
      <div className="flex items-start gap-3">
        <Controller
          control={control}
          name={name}
          render={({ field }) => (
            <Checkbox
              id="consent"
              checked={field.value === true}
              onCheckedChange={(checked) => field.onChange(checked === true)}
              onBlur={field.onBlur}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'consent-error' : undefined}
              className="mt-0.5"
            />
          )}
        />
        <label htmlFor="consent" className="text-sm leading-relaxed text-muted-foreground">
          I agree to the{' '}
          <Link
            to="/privacy"
            target="_blank"
            className="font-medium text-primary underline underline-offset-4"
          >
            privacy notice
          </Link>{' '}
          and allow Teevrakarya to use my details to run my account, as described there.
        </label>
      </div>
      {error ? (
        <p id="consent-error" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
