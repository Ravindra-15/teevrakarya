import { listTimeZones, timeZoneLabel } from '@teevrakarya/shared';
import { useMemo, type ComponentProps } from 'react';
import { NativeSelect } from './NativeSelect';

export function TimezoneSelect(props: Omit<ComponentProps<'select'>, 'children'>) {
  const options = useMemo(() => {
    const now = new Date();
    return listTimeZones().map((zone) => ({ value: zone, label: timeZoneLabel(zone, now) }));
  }, []);
  return (
    <NativeSelect {...props}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </NativeSelect>
  );
}
