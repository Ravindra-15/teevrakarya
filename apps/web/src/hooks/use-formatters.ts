import { formatDate, formatDateTime, formatINR } from '@teevrakarya/shared';
import { useMemo } from 'react';
import { useAuth } from '@/features/auth/use-auth';
import { browserTimeZone } from '@/lib/navigation';

/** Dates in the viewer's own timezone (IST by default), money in INR. */
export function useFormatters() {
  const { user } = useAuth();
  const timeZone = user?.timezone ?? browserTimeZone();
  return useMemo(
    () => ({
      timeZone,
      date: (value: string | Date) => formatDate(value, timeZone),
      dateTime: (value: string | Date) => formatDateTime(value, timeZone),
      inr: formatINR,
    }),
    [timeZone],
  );
}
