/** Trims "done when" checks and drops empty ones before they are sent. */
export const cleanDoneWhen = (items: string[]) =>
  items.map((item) => item.trim()).filter((item) => item.length > 0);
