import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { LazyMotion, MotionConfig, domMax } from 'motion/react';
import { AppShell } from '@/components/AppShell';
import { PageSkeleton, ToastProvider } from '@/components/ui';
import { AppProvider, useApp } from '@/context/AppContext';
import { FridgeProvider } from '@/context/FridgeContext';
import { I18nProvider, useI18n } from '@/i18n';
import { KitProvider } from '@/kit/shared';
import { SPRINGS, useLiveReducedMotion } from '@/lib/motion';
import LandingPage from '@/pages/LandingPage';
import LoginPage from '@/pages/LoginPage';
import SetupPage from '@/pages/SetupPage';

function preloadableLazy(
  loader: () => Promise<{ default: React.ComponentType }>,
) {
  let Loaded: React.ComponentType | null = null;
  let promise: Promise<{ default: React.ComponentType }> | null = null;
  const preload = () => {
    if (!promise) {
      promise = loader().then((mod) => {
        Loaded = mod.default;
        return mod;
      });
    }
    return promise;
  };
  const LazyComp = lazy(preload);
  function RouteComponent() {
    if (Loaded) return <Loaded />;
    return <LazyComp />;
  }
  return { Component: RouteComponent, preload };
}

const homeRoute = preloadableLazy(() => import('@/pages/HomePage'));
const mealsRoute = preloadableLazy(() => import('@/pages/MealsPage'));
const mealDetailRoute = preloadableLazy(() => import('@/pages/MealDetailPage'));
const mealOrderRoute = preloadableLazy(() => import('@/pages/MealOrderPage'));
const prepRoute = preloadableLazy(() => import('@/pages/PrepPage'));
const fridgeRoute = preloadableLazy(() => import('@/pages/FridgeHostPage'));
const dishesRoute = preloadableLazy(() => import('@/pages/DishesPage'));
const statsRoute = preloadableLazy(() => import('@/pages/StatsPage'));
const meRoute = preloadableLazy(() => import('@/pages/MePage'));
const AdminPage = lazy(() => import('@/pages/AdminPage'));

const HomePage = homeRoute.Component;
const MealsPage = mealsRoute.Component;
const MealDetailPage = mealDetailRoute.Component;
const MealOrderPage = mealOrderRoute.Component;
const PrepPage = prepRoute.Component;
const FridgeHostPage = fridgeRoute.Component;
const DishesPage = dishesRoute.Component;
const StatsPage = statsRoute.Component;
const MePage = meRoute.Component;

let coreChunksWarmed = false;
function warmCoreRouteChunks(): void {
  if (coreChunksWarmed) return;
  coreChunksWarmed = true;
  // Stagger preloads in small batches so we never saturate HTTP/1.1's 6-socket
  // pool while the current page fetches its own API data and hero photos.
  void Promise.allSettled([
    mealDetailRoute.preload(),
    mealsRoute.preload(),
    homeRoute.preload(),
  ]).then(() =>
    Promise.allSettled([
      prepRoute.preload(),
      fridgeRoute.preload(),
      dishesRoute.preload(),
      statsRoute.preload(),
      meRoute.preload(),
      mealOrderRoute.preload(),
    ]),
  );
}

function RequireAuth() {
  const { loading, setupNeeded, user } = useApp();

  // Warm primary tab & detail route chunks in the background after auth settles
  // so route enter animations glide real content instead of a Suspense skeleton flash.
  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(warmCoreRouteChunks, 60);
    return () => window.clearTimeout(timer);
  }, [user]);

  if (loading) {
    return (
      <div className="gc-shell">
        <PageSkeleton />
      </div>
    );
  }
  if (setupNeeded) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <FridgeProvider>
      <Outlet />
    </FridgeProvider>
  );
}

function RequireAdmin() {
  const { loading, user } = useApp();
  if (loading) return <PageSkeleton />;
  if (!user?.isAdmin) return <Navigate to="/home" replace />;
  return <Outlet />;
}

function KitBridge({ children }: { children: React.ReactNode }) {
  const { locale } = useI18n();
  const { isDark } = useApp();
  const liveReduced = useLiveReducedMotion();

  return (
    <KitProvider
      locale={locale}
      theme={isDark ? 'dark' : 'light'}
      reducedMotion={liveReduced}
    >
      {children}
    </KitProvider>
  );
}

export default function App() {
  const liveReduced = useLiveReducedMotion();

  return (
    <LazyMotion features={domMax} strict>
      {/* Keep MotionConfig.reducedMotion="never" because framer-motion@12.43.0
          captures reducedMotionConfig only once on VisualElement mount (never updates on toggle).
          All Motion components, icons, CSS, and WAAPI subscribe live to `useLiveReducedMotion()`
          + `subscribeReducedMotion()` so bidirectional runtime toggles take effect immediately without remounting. */}
      <MotionConfig
        reducedMotion="never"
        transition={liveReduced ? { duration: 0 } : SPRINGS.snappy}
      >
        <I18nProvider>
          <AppProvider>
            <KitBridge>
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
                          path="/prep/fridge"
                          element={
                            <Suspense fallback={<PageSkeleton />}>
                              <FridgeHostPage />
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
                          path="/dishes/prep"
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
                        <Route
                          path="/stats/dining"
                          element={
                            <Suspense fallback={<PageSkeleton />}>
                              <StatsPage />
                            </Suspense>
                          }
                        />
                        <Route
                          path="/stats/notes"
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
            </KitBridge>
          </AppProvider>
        </I18nProvider>
      </MotionConfig>
    </LazyMotion>
  );
}
