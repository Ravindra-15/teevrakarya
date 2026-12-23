import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { RichText } from './RichText';

const renderText = (text: string, links?: ReadonlyMap<string, string>) =>
  render(
    <MemoryRouter>
      <RichText text={text} {...(links ? { links } : {})} />
    </MemoryRouter>,
  );

describe('RichText', () => {
  it('shows *bold* as bold and keeps line breaks', () => {
    const { container } = renderText('*Today’s progress*\n• TK-1 Coupon fix');
    expect(screen.getByText('Today’s progress').tagName).toBe('STRONG');
    expect(container.textContent).toBe('Today’s progress\n• TK-1 Coupon fix');
  });

  it('links only the request keys it was allowed to cite', () => {
    renderText(
      '*Done today*\n• TK-1 Coupon fix\n• TK-9 Something else',
      new Map([['TK-1', '/board?request=TK-1']]),
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe('TK-1');
    expect(links[0]?.getAttribute('href')).toBe('/board?request=TK-1');
    expect(screen.getByText(/TK-9 Something else/)).toBeTruthy();
  });

  it('never turns model output into markup', () => {
    const { container } = renderText('<img src=x onerror=alert(1)> *<b>hi</b>*');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
