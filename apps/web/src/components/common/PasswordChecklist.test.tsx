import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PasswordChecklist } from './PasswordChecklist';

describe('PasswordChecklist', () => {
  it('shows which rules are met, in words screen readers announce', () => {
    render(<PasswordChecklist password="abcDEF" />);
    const list = screen.getByRole('list', { name: 'Password requirements' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(within(list).getAllByText(/\(done\)/)).toHaveLength(2);
    expect(within(list).getAllByText(/\(missing\)/)).toHaveLength(2);
  });

  it('marks every rule done for a strong password', () => {
    render(<PasswordChecklist password="Str0ngPassword" />);
    expect(screen.queryAllByText(/\(missing\)/)).toHaveLength(0);
  });
});
