import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { LazyMotion, MotionConfig, domMax } from 'motion/react';
import { AppShell } from '@/components/AppShell';
import { PageSkeleton, ToastProvider } from '@/components/ui';
import { AppProvider, useApp } from '@/context/AppContext';
import { I18nProvider } from '@/i18n';
import { SPRINGS } from '@/lib/motion';
import LandingPage from '@/pages/LandingPage';
import LoginPage from '@/pages/LoginPage';
import SetupPage from '@/pages/SetupPage';

const HomePage = lazy(() => import('@/pages/HomePage'));
const MealsPage = lazy(() => import('@/pages/MealsPage'));
const MealDetailPage = lazy(() => import('@/pages/MealDetailPage'));
const MealOrderPage = lazy(() => import('@/pages/MealOrderPage'));
const PrepPage = lazy(() => import('@/pages/PrepPage'));
const DishesPage = lazy(() => import('@/pages/DishesPage'));
const StatsPage = lazy(() => import('@/pages/StatsPage'));
const MePage = lazy(() => import('@/pages/MePage'));
const AdminPage = lazy(() => import('@/pages/AdminPage'));

function RequireAuth() {
  const { loading, setupNeeded, user } = useApp();
  if (loading) {
    return (
      <div className="gc-shell">
        <PageSkeleton />
      </div>
    );
  }
  if (setupNeeded) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to="/login" replace />;
  return <Outlet />;
}

function RequireAdmin() {
  const { loading, user } = useApp();
  if (loading) return <PageSkeleton />;
  if (!user?.isAdmin) return <Navigate to="/home" replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user" transition={SPRINGS.snappy}>
        <I18nProvider>
          <AppProvider>
            <ToastProvider>
              <BrowserRouter>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/setup" element={<SetupPage />} />
                  <Route path="/login" element={<LoginPage />} />

                  <Route element={<RequireAuth />}>
                    <Route element={<AppShell />}>
                      <Route
                        path="/home"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <HomePage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="/meals"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <MealsPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="/meals/:id"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <MealDetailPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="/meals/:id/order"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <MealOrderPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="/prep"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <PrepPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="/dishes"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <DishesPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="/stats"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <StatsPage />
                          </Suspense>
                        }
                      />
                      <Route path="/wall" element={<Navigate to="/stats" replace />} />
                      <Route
                        path="/me"
                        element={
                          <Suspense fallback={<PageSkeleton />}>
                            <MePage />
                          </Suspense>
                        }
                      />
                      <Route element={<RequireAdmin />}>
                        <Route
                          path="/admin"
                          element={
                            <Suspense fallback={<PageSkeleton />}>
                              <AdminPage />
                            </Suspense>
                          }
                        />
                      </Route>
                    </Route>
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
            </ToastProvider>
          </AppProvider>
        </I18nProvider>
      </MotionConfig>
    </LazyMotion>
  );
}
