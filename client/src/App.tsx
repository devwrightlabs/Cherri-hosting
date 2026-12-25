import { lazy, Suspense } from 'react';
import { Navigate, RouterProvider, createBrowserRouter } from 'react-router-dom';
import { PiSDKProvider } from './providers/PiSDKProvider';
import { FeatureFlagsProvider } from './providers/FeatureFlagsProvider';
import { AuthProvider } from './providers/AuthProvider';
import { ToastProvider } from './components/ui/Toast';
import Landing from './pages/Landing';
import Dashboard from './pages/Dashboard';
import Projects from './pages/Projects';
import Deploy from './pages/Deploy';
import Templates from './pages/Templates';
import Pricing from './pages/Pricing';
import Account from './pages/Account';
import Billing from './pages/Billing';
import ProjectDetail from './pages/ProjectDetail';
import Analytics from './pages/Analytics';
import InviteAccept from './pages/InviteAccept';
import DeploymentLogs from './pages/DeploymentLogs';
import { SupportDetail } from './pages/Support';
import OperatorReview from './pages/OperatorReview';
import FullstackStarters from './pages/FullstackStarters';
import { TermsPage, PrivacyPage, RefundsPage } from './pages/Legal';
import NotFound from './pages/NotFound';

const AdminFeatures = lazy(() => import('./pages/AdminFeatures'));
import RouteError from './pages/RouteError';
import ProtectedRoute from './components/ProtectedRoute';
import SupportRoute from './components/SupportRoute';
import RouteChrome from './components/RouteChrome';

const router = createBrowserRouter([
  {
    element: <RouteChrome />,
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <Landing /> },
      { path: '/pricing', element: <Pricing /> },
      {
        path: '/admin/features',
        element: (
          <Suspense
            fallback={
              <main id="main" tabIndex={-1} className="min-h-[100dvh] bg-[#0F1117]" role="status">
                Loading feature flags…
              </main>
            }
          >
            <AdminFeatures />
          </Suspense>
        ),
      },
      { path: '/terms', element: <TermsPage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/refunds', element: <RefundsPage /> },
      { path: '/refund', element: <RefundsPage /> },
      { path: '/new', element: <Navigate to="/deploy" replace /> },
      {
        path: '/account',
        element: (
          <ProtectedRoute>
            <Account />
          </ProtectedRoute>
        ),
      },
      {
        path: '/billing',
        element: (
          <ProtectedRoute>
            <Billing />
          </ProtectedRoute>
        ),
      },
      {
        path: '/dashboard',
        element: (
          <ProtectedRoute>
            <Dashboard />
          </ProtectedRoute>
        ),
      },
      {
        path: '/projects',
        element: (
          <ProtectedRoute>
            <Projects />
          </ProtectedRoute>
        ),
      },
      {
        path: '/analytics',
        element: (
          <ProtectedRoute>
            <Analytics />
          </ProtectedRoute>
        ),
      },
      {
        path: '/invites/:token',
        element: <InviteAccept />,
      },
      {
        path: '/projects/:id',
        element: (
          <ProtectedRoute>
            <ProjectDetail />
          </ProtectedRoute>
        ),
      },
      {
        path: '/projects/:id/deployments/:deploymentId',
        element: (
          <ProtectedRoute>
            <DeploymentLogs />
          </ProtectedRoute>
        ),
      },
      {
        path: '/starters',
        element: (
          <ProtectedRoute>
            <FullstackStarters />
          </ProtectedRoute>
        ),
      },
      {
        path: '/deploy',
        element: (
          <ProtectedRoute>
            <Deploy />
          </ProtectedRoute>
        ),
      },
      {
        path: '/templates',
        element: (
          <ProtectedRoute>
            <Templates />
          </ProtectedRoute>
        ),
      },
      {
        path: '/operator/review',
        element: (
          <ProtectedRoute>
            <OperatorReview />
          </ProtectedRoute>
        ),
      },
      {
        path: '/support',
        element: <SupportRoute />,
      },
      {
        path: '/support/:id',
        element: (
          <ProtectedRoute>
            <SupportDetail />
          </ProtectedRoute>
        ),
      },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

export default function App() {
  return (
    <PiSDKProvider>
      <AuthProvider>
        <FeatureFlagsProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </FeatureFlagsProvider>
      </AuthProvider>
    </PiSDKProvider>
  );
}
