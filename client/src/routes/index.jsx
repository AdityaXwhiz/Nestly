import { Suspense, lazy } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import { Layout } from '../components/layout/Layout.jsx';
import { Home } from '../pages/Home.jsx';
import { GuestRoute, ProtectedRoute, RoleRoute } from './Guards.jsx';
import { ErrorBoundary } from '../components/common/ErrorBoundary.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';

// Route-level code splitting: non-Home pages (including Leaflet maps, Booking Builder,
// Trips, and role dashboards) load on demand to keep initial JS fast.
const BrowseProperties = lazy(() =>
  import('../pages/BrowseProperties.jsx').then((m) => ({ default: m.BrowseProperties })),
);
const PropertyDetail = lazy(() =>
  import('../pages/PropertyDetail.jsx').then((m) => ({ default: m.PropertyDetail })),
);
const HostProfile = lazy(() =>
  import('../pages/HostProfile.jsx').then((m) => ({ default: m.HostProfile })),
);
const BrowseServices = lazy(() =>
  import('../pages/BrowseServices.jsx').then((m) => ({ default: m.BrowseServices })),
);
const ServiceDetail = lazy(() =>
  import('../pages/ServiceDetail.jsx').then((m) => ({ default: m.ServiceDetail })),
);
const EventPlanner = lazy(() =>
  import('../pages/EventPlanner.jsx').then((m) => ({ default: m.EventPlanner })),
);
const Favorites = lazy(() =>
  import('../pages/Favorites.jsx').then((m) => ({ default: m.Favorites })),
);
const Account = lazy(() =>
  import('../pages/Account.jsx').then((m) => ({ default: m.Account })),
);
const Messages = lazy(() =>
  import('../pages/Messages.jsx').then((m) => ({ default: m.Messages })),
);
const AboutPage = lazy(() =>
  import('../pages/StaticPages.jsx').then((m) => ({ default: m.AboutPage })),
);
const HowItWorksPage = lazy(() =>
  import('../pages/StaticPages.jsx').then((m) => ({ default: m.HowItWorksPage })),
);
const HelpPage = lazy(() =>
  import('../pages/StaticPages.jsx').then((m) => ({ default: m.HelpPage })),
);
const TermsPage = lazy(() =>
  import('../pages/StaticPages.jsx').then((m) => ({ default: m.TermsPage })),
);
const PrivacyPage = lazy(() =>
  import('../pages/StaticPages.jsx').then((m) => ({ default: m.PrivacyPage })),
);
const Login = lazy(() =>
  import('../pages/Login.jsx').then((m) => ({ default: m.Login })),
);
const Register = lazy(() =>
  import('../pages/Register.jsx').then((m) => ({ default: m.Register })),
);
const BookingStepper = lazy(() =>
  import('../pages/BookStepper/BookingStepper.jsx').then((m) => ({ default: m.BookingStepper })),
);
const OrderStatus = lazy(() =>
  import('../pages/OrderStatus.jsx').then((m) => ({ default: m.OrderStatus })),
);
const OrdersList = lazy(() =>
  import('../pages/OrdersList.jsx').then((m) => ({ default: m.OrdersList })),
);
const HostProperties = lazy(() =>
  import('../pages/HostProperties.jsx').then((m) => ({ default: m.HostProperties })),
);
const HostPropertyForm = lazy(() =>
  import('../pages/HostPropertyForm.jsx').then((m) => ({ default: m.HostPropertyForm })),
);
const ProviderServices = lazy(() =>
  import('../pages/ProviderServices.jsx').then((m) => ({ default: m.ProviderServices })),
);
const AdminConsole = lazy(() =>
  import('../pages/AdminConsole.jsx').then((m) => ({ default: m.AdminConsole })),
);
const NotFound = lazy(() =>
  import('../pages/NotFound.jsx').then((m) => ({ default: m.NotFound })),
);

function RouteFallback() {
  return (
    <div className="container" style={{ paddingBlock: '2.5rem' }} aria-busy="true" aria-label="Loading page">
      <Skeleton variant="text" height={36} style={{ maxWidth: 320, marginBottom: '1rem' }} />
      <Skeleton variant="card" height={260} />
    </div>
  );
}

function withSuspense(element) {
  return <Suspense fallback={<RouteFallback />}>{element}</Suspense>;
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    errorElement: (
      <Layout>
        <ErrorBoundary />
      </Layout>
    ),
    children: [
      { index: true, element: <Home /> },
      { path: 'properties', element: withSuspense(<BrowseProperties />) },
      { path: 'properties/:id', element: withSuspense(<PropertyDetail />) },
      { path: 'hosts/:id', element: withSuspense(<HostProfile />) },
      { path: 'services', element: withSuspense(<BrowseServices />) },
      { path: 'services/:id', element: withSuspense(<ServiceDetail />) },
      { path: 'plan', element: withSuspense(<EventPlanner />) },

      // Static informational pages
      { path: 'about', element: withSuspense(<AboutPage />) },
      { path: 'how-it-works', element: withSuspense(<HowItWorksPage />) },
      { path: 'help', element: withSuspense(<HelpPage />) },
      { path: 'terms', element: withSuspense(<TermsPage />) },
      { path: 'privacy', element: withSuspense(<PrivacyPage />) },

      // Guest-only auth pages
      {
        element: <GuestRoute />,
        children: [
          { path: 'login', element: withSuspense(<Login />) },
          { path: 'register', element: withSuspense(<Register />) },
        ],
      },

      // Any authenticated user routes
      {
        element: <ProtectedRoute />,
        children: [
          { path: 'favorites', element: withSuspense(<Favorites />) },
          { path: 'account', element: withSuspense(<Account />) },
          { path: 'messages', element: withSuspense(<Messages />) },
        ],
      },

      // Customer-only routes
      {
        element: <RoleRoute allowedRoles={['CUSTOMER']} />,
        children: [{ path: 'book/:id', element: withSuspense(<BookingStepper />) }],
      },

      // Orders (Customer or Admin)
      {
        element: <RoleRoute allowedRoles={['CUSTOMER', 'ADMIN']} />,
        children: [
          { path: 'orders', element: withSuspense(<OrdersList />) },
          { path: 'orders/:id', element: withSuspense(<OrderStatus />) },
        ],
      },

      // Host-only routes
      {
        element: <RoleRoute allowedRoles={['HOST']} />,
        children: [
          { path: 'host/properties', element: withSuspense(<HostProperties />) },
          { path: 'host/properties/new', element: withSuspense(<HostPropertyForm />) },
          { path: 'host/properties/:id', element: withSuspense(<HostPropertyForm />) },
        ],
      },

      // Provider-only routes
      {
        element: <RoleRoute allowedRoles={['PROVIDER']} />,
        children: [{ path: 'provider/services', element: withSuspense(<ProviderServices />) }],
      },

      // Admin-only routes
      {
        element: <RoleRoute allowedRoles={['ADMIN']} />,
        children: [{ path: 'admin', element: withSuspense(<AdminConsole />) }],
      },

      // Catch-all 404
      { path: '*', element: withSuspense(<NotFound />) },
    ],
  },
]);
