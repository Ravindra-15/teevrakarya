import { LogoMark } from '@/components/brand/Logo';

export function FullPageLoader() {
  return (
    <div className="flex min-h-dvh items-center justify-center" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <LogoMark className="size-10 animate-pulse" />
        <span className="text-sm text-muted-foreground">Loading Teevrakarya…</span>
      </div>
    </div>
  );
}
