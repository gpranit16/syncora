import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { UnreadProvider } from './context/UnreadContext';
import { CallProvider } from './context/CallContext';
import { MeetingProvider } from './context/MeetingContext';

const IncomingCallModal = lazy(() => import('./components/Calls/IncomingCallModal'));
const ActiveCallModal = lazy(() => import('./components/Calls/ActiveCallModal'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const MeetingPage = lazy(() =>
  import('./pages/MeetingPage').then((m) => ({ default: m.MeetingPage }))
);

const LoadingScreen: React.FC<{ message?: string }> = ({ message = 'Loading...' }) => (
  <div className="onboarding-page">
    <div className="auth-ambient" />
    <div className="onboarding-container">
      <h1>{message}</h1>
      <p className="onboarding-desc">Hang tight, we’re getting things ready.</p>
    </div>
  </div>
);

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isReady } = useAuth();
  if (!isReady) return <LoadingScreen message="Preparing your workspace..." />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

const PublicRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isReady } = useAuth();
  if (!isReady) return <LoadingScreen message="Preparing your session..." />;
  if (isAuthenticated) return <Navigate to="/" replace />;
  return <>{children}</>;
};

const AppRoutes: React.FC = () => {
  return (
    <Suspense fallback={<LoadingScreen message="Loading Syncora..." />}>
      <Routes>
        <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
        <Route path="/register" element={<PublicRoute><RegisterPage /></PublicRoute>} />
        <Route
          path="/meet/:meetingCode"
          element={
            <ProtectedRoute>
              <MeetingProvider>
                <MeetingPage />
              </MeetingProvider>
            </ProtectedRoute>
          }
        />
        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <WorkspaceProvider>
                <UnreadProvider>
                  <CallProvider>
                    <MeetingProvider>
                      <DashboardPage />
                      <IncomingCallModal />
                      <ActiveCallModal />
                    </MeetingProvider>
                  </CallProvider>
                </UnreadProvider>
              </WorkspaceProvider>
            </ProtectedRoute>
          }
        />
      </Routes>
    </Suspense>
  );
};

const App: React.FC = () => {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
};

export default App;
