import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { appRoutes } from './App';

vi.mock('./providers/AuthProvider', () => ({
  useAuth: () => ({
    user: null,
    isAuthenticated: false,
    isLoading: false,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refreshUser: vi.fn(),
  }),
}));

vi.mock('./components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), toast: vi.fn() }),
  ToastProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('./lib/api', async () => {
  const actual = await vi.importActual<typeof import('./lib/api')>('./lib/api');
  return {
    ...actual,
    billingApi: {
      pricing: () => Promise.reject(new Error('offline')),
      quote: () => Promise.reject(new Error('offline')),
      requestRefund: () => Promise.reject(new Error('offline')),
    },
    subscriptionsApi: {
      ...actual.subscriptionsApi,
      current: () => Promise.resolve({ data: { subscription: null, user: null } }),
    },
  };
});

function renderPath(path: string) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  return render(<RouterProvider router={router} />);
}

describe('public pricing and legal pages', () => {
  it('shows the catalog Pro price on the homepage, not 44 π', async () => {
    renderPath('/');
    expect(await screen.findByRole('heading', { name: 'Pro' })).toBeInTheDocument();
    expect(screen.getByText('$35')).toBeInTheDocument();
    expect(screen.getByText('$143')).toBeInTheDocument();
    expect(screen.getByText('$350')).toBeInTheDocument();
    expect(screen.queryByText(/44\s*π/)).not.toBeInTheDocument();
    expect(screen.queryByText(/10 Pi/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/soon/i)).not.toBeInTheDocument();
  });

  it('shows the same dollar anchors on /pricing without a sign-in wall', async () => {
    renderPath('/pricing');
    expect(await screen.findByRole('heading', { name: 'Pro' })).toBeInTheDocument();
    expect(screen.getByText('pegged to $35 · paid in Pi')).toBeInTheDocument();
    expect(screen.getByText('pegged to $143 · paid in Pi')).toBeInTheDocument();
    expect(screen.getByText('pegged to $350 · paid in Pi')).toBeInTheDocument();
    expect(screen.queryByText(/44\s*π/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Soon$/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Refunds' })).toHaveAttribute('href', '/refunds');
    expect(screen.getByRole('link', { name: 'Support' })).toHaveAttribute('href', '/support');
  });

  it('renders terms, privacy, refunds, and support without auth', async () => {
    const pages: Array<[string, string]> = [
      ['/terms', 'Terms of Service'],
      ['/privacy', 'Privacy Policy'],
      ['/refunds', 'Refund Policy'],
      ['/support', 'Support'],
    ];
    for (const [path, heading] of pages) {
      const view = renderPath(path);
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Terms' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Refunds' })).toBeInTheDocument();
      expect(screen.queryByText(/sign in to view/i)).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('explains how to cancel and request a refund before sign-in', async () => {
    renderPath('/refunds');
    expect(await screen.findByRole('heading', { name: 'How to cancel' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'How to request a refund' })).toBeInTheDocument();
    expect(screen.getByText(/\$35 per month/)).toBeInTheDocument();
    expect(screen.getByText(/\$143 per month/)).toBeInTheDocument();
    expect(screen.getByText(/\$350 per month/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Request a refund')).not.toBeInTheDocument();
  });
});
