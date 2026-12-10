import { Compass } from 'lucide-react';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router';
import { ToastProvider } from './components/feedback/toast-provider.jsx';
import { AppShell } from './components/layout/app-shell.jsx';
import { Button } from './components/ui/button.jsx';
import { EmptyState } from './components/ui/states.jsx';
import { DashboardPage } from './features/dashboard/dashboard-page.jsx';
import { DeviceDetailsPage } from './features/devices/device-details-page.jsx';
import { DevicesPage } from './features/devices/devices-page.jsx';
import { LinkPage } from './features/pairing/link-page.jsx';
import { PairPage } from './features/pairing/pair-page.jsx';
import { SessionProvider } from './features/session/session-provider.jsx';
import { SettingsPage } from './features/settings/settings-page.jsx';

function NotFound() {
  const navigate = useNavigate();
  return (
    <EmptyState
      icon={Compass}
      title="Page not found"
      action={
        <Button variant="secondary" onClick={() => navigate('/')}>
          Go to dashboard
        </Button>
      }
    />
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <SessionProvider>
          <Routes>
            <Route element={<AppShell />}>
              <Route index element={<DashboardPage />} />
              <Route path="devices" element={<DevicesPage />} />
              <Route path="devices/:id" element={<DeviceDetailsPage />} />
              <Route path="pair" element={<PairPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="link" element={<LinkPage />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </SessionProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
