import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.js';
import { api, type AuthUser } from './lib/api.js';
import type { CollectorStatusInfo } from './lib/format.js';
import { ExplorePage } from './pages/ExplorePage.js';
import { GroupsPage } from './pages/GroupsPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { TvWallPage } from './pages/TvWallPage.js';

function AuthenticatedShell() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hasUsers, setHasUsers] = useState(true);
  const [collector, setCollector] = useState<CollectorStatusInfo | null>(null);

  const loadMe = useCallback(async () => {
    try {
      const res = await api.getMe();
      setUser(res.user);
      setHasUsers(res.hasUsers);
      setCollector(res.collector);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setCollector(null);
  };

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-meta-surface-soft text-sm font-medium text-meta-steel">
        Đang tải...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        hasUsers={hasUsers}
        onAuthenticated={(u) => {
          setUser(u);
          setHasUsers(true);
          void loadMe();
        }}
      />
    );
  }

  return (
    <Layout user={user} collector={collector} onLogout={() => void handleLogout()}>
      <Routes>
        <Route path="/" element={<ExplorePage />} />
        <Route path="/groups" element={<GroupsPage />} />
        <Route path="/settings" element={<SettingsPage user={user} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* TV wall uses TV token, never requires user login cookie */}
        <Route path="/tv" element={<TvWallPage />} />
        <Route path="/*" element={<AuthenticatedShell />} />
      </Routes>
    </BrowserRouter>
  );
}
