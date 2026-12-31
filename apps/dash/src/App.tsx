import { useEffect, useState, type CSSProperties } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Home } from "./pages/Home";
import { Invite } from "./pages/Invite";
import { InviteJoined } from "./pages/InviteJoined";
import { Login } from "./pages/Login";
import { LoginCallback } from "./pages/LoginCallback";
import { Dashboard } from "./pages/Dashboard";
import { GuildManagement } from "./pages/GuildManagement";
import ContainerCreator from "./pages/ContainerCreator";
import { Health } from "./pages/Health";
import { Unauthorized } from "./pages/Unauthorized";
import { NotFound } from "./pages/NotFound";
import { PrivacyPolicy } from "./pages/PrivacyPolicy";
import { TermsOfService } from "./pages/TermsOfService";
import { Footer } from "./components/Footer";
import { getHoliday, holidayIcons } from "./lib/holidayTheme";

export function App() {
  const { pathname } = useLocation();
  const [now, setNow] = useState(() => new Date());
  const [iconSeed] = useState(() => Math.floor(Math.random() * 3));
  const holiday = pathname === "/dashboard" || pathname.startsWith("/dashboard/") ? getHoliday(now) : null;
  const holidayStyle = holiday
    ? { "--holiday-icon": `"${holidayIcons[holiday][iconSeed]}"` } as CSSProperties
    : undefined;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <AuthProvider>
      <div className="flex h-screen flex-col bg-discord-dark" data-holiday={holiday ?? undefined} style={holidayStyle}>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/inv" element={<Invite />} />
        <Route path="/inv/joined" element={<InviteJoined />} />
        <Route path="/login" element={<Login />} />
        <Route path="/login/callback" element={<LoginCallback />} />
        <Route path="/health" element={<Health />} />
        <Route path="/privacy" element={<PrivacyPolicy />} />
        <Route path="/terms" element={<TermsOfService />} />
        <Route path="/unauthorized" element={<Unauthorized />} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dashboard/guilds/:guildId"
          element={
            <ProtectedRoute>
              <GuildManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dashboard/guilds/:guildId/:system"
          element={
            <ProtectedRoute>
              <GuildManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dashboard/guilds/:guildId/containers"
          element={
            <ProtectedRoute>
              <ContainerCreator />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dashboard/guilds/:guildId/containers/:id"
          element={
            <ProtectedRoute>
              <ContainerCreator />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <Footer />
      </div>
    </AuthProvider>
  );
}
