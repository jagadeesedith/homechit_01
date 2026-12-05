import { useEffect } from 'react';
import { Routes, Route, Navigate, useParams } from 'react-router-dom';
import { ChitFundProvider } from '@/context/ChitFundContext';
import { useChitFund } from '@/context/ChitFundContext';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { AppLayout } from '@/components/AppLayout';
import { LoginPage } from '@/pages/LoginPage';
import { ChitSelectionPage } from '@/pages/ChitSelectionPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { MonthlySummaryPage } from '@/pages/MonthlySummaryPage';
import { MemberHistoryPage } from '@/pages/MemberHistoryPage';
import { DistributionPage } from '@/pages/DistributionPage';
import { MemberListPage } from '@/pages/MemberListPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { DownloadCenterPage } from '@/pages/DownloadCenterPage';
import { LastMonthSettlementPage } from '@/pages/LastMonthSettlementPage';
import { OverduePage } from '@/pages/OverduePage';
import { AnalyticsPage } from '@/pages/AnalyticsPage';
import { MaturityPage } from '@/pages/MaturityPage';
import { Toaster } from '@/components/ui/sonner';

function ChitRoute({ children }: { children: React.ReactNode }) {
  const { chitId } = useParams<{ chitId: string }>();
  const { setCurrentChit } = useChitFund();

  useEffect(() => {
    if (chitId) {
      setCurrentChit(chitId);
    }
  }, [chitId, setCurrentChit]);

  useEffect(() => {
    return () => {
      setCurrentChit(null);
    };
  }, [setCurrentChit]);

  return <AppLayout>{children}</AppLayout>;
}

export default function App() {
  return (
    <ChitFundProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/download" element={<DownloadCenterPage />} />
        <Route path="/" element={<Navigate to="/chits" replace />} />
        <Route
          path="/chits"
          element={
            <ProtectedRoute>
              <ChitSelectionPage />
            </ProtectedRoute>
          }
        />

        
        <Route
          path="/chit/:chitId/dashboard"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <DashboardPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/chit/:chitId/monthly-summary"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <MonthlySummaryPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/chit/:chitId/member-history"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <MemberHistoryPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/chit/:chitId/distribution"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <DistributionPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/chit/:chitId/members"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <MemberListPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
  path="/chit/:chitId/last-month-settlement"
  element={
    <ProtectedRoute>
      <ChitRoute>
        <LastMonthSettlementPage />
      </ChitRoute>
    </ProtectedRoute>
  }
/>

<Route
  path="/chit/:chitId/last-month-settlement/admin"
  element={
    <ProtectedRoute>
      <ChitRoute>
        <LastMonthSettlementPage admin />
      </ChitRoute>
    </ProtectedRoute>
  }
/>
        <Route
          path="/chit/:chitId/settings"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <SettingsPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/chit/:chitId/overdue"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <OverduePage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/chit/:chitId/analytics"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <AnalyticsPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/chit/:chitId/maturity"
          element={
            <ProtectedRoute>
              <ChitRoute>
                <MaturityPage />
              </ChitRoute>
            </ProtectedRoute>
          }
        />
      </Routes>
      <Toaster
        position="top-center"
        richColors
        closeButton
        toastOptions={{
          classNames: {
            toast: "rounded-xl border shadow-[0_18px_40px_rgba(15,23,42,0.14)]",
            actionButton: "rounded-lg",
            cancelButton: "rounded-lg",
          },
        }}
      />
    </ChitFundProvider>
  );
}

