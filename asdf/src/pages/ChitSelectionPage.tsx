import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useChitFund } from "@/context/ChitFundContext";
import { Coins, Plus, Users, IndianRupee, LogOut, Loader2, AlertTriangle, Trash2 } from "lucide-react";
import { NewChitDialog } from "@/components/NewChitDialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatINR } from "@/lib/utils";
import { hasFlatData, migrateFlatDataToChit } from "@/lib/migrateToMultiChit";
import { auth } from "@/lib/firebase";
import type { Chit } from "@/types";
import { toast } from "sonner";

export function ChitSelectionPage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { state, loadChits, getChitSummary, setCurrentChit, deleteChit } = useChitFund();
  const [summaries, setSummaries] = useState<Record<string, { memberCount: number; totalCollected: number }>>({});
  const [showNewChit, setShowNewChit] = useState(false);
  const [loadingSummaries, setLoadingSummaries] = useState(false);
  const [hasLegacyData, setHasLegacyData] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    loadChits();
  }, [loadChits]);

  useEffect(() => {
    const checkLegacyData = async () => {
      const currentUser = auth.currentUser;
      if (!currentUser || state.chits.length > 0) return;
      const hasData = await hasFlatData(currentUser.uid);
      setHasLegacyData(hasData);
    };
    checkLegacyData();
  }, [state.chits]);

  const handleMigrate = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setMigrating(true);
    try {
      const chitId = await migrateFlatDataToChit(
        currentUser.uid,
        `Chit ${new Date().getFullYear()}`,
      );
      toast.success("Data migrated successfully!");
      setHasLegacyData(false);
      await loadChits();
      setCurrentChit(chitId);
      navigate(`/chit/${chitId}/dashboard`);
    } catch (error) {
      console.error(error);
      toast.error("Migration failed. See console for details.");
    } finally {
      setMigrating(false);
    }
  };

  useEffect(() => {
    if (state.chits.length === 0) return;

    const loadSummaries = async () => {
      setLoadingSummaries(true);
      const results: Record<string, { memberCount: number; totalCollected: number }> = {};
      for (const chit of state.chits) {
        results[chit.id] = await getChitSummary(chit.id);
      }
      setSummaries(results);
      setLoadingSummaries(false);
    };

    loadSummaries();
  }, [state.chits, getChitSummary]);

  const handleOpenChit = (chitId: string) => {
    setCurrentChit(chitId);
    navigate(`/chit/${chitId}/dashboard`);
  };

  const handleDeleteChit = async () => {
    if (!deleteConfirmId) return;
    setDeleting(true);
    try {
      await deleteChit(deleteConfirmId);
      toast.success("Chit fund deleted");
      setDeleteConfirmId(null);
      await loadChits();
    } catch (error) {
      console.error(error);
      toast.error("Failed to delete chit fund");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900">
      {/* Header */}
      <div className="border-b border-white/10 bg-white/5">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-xl flex items-center justify-center shadow-lg">
              <Coins className="w-5 h-5 text-white" />
            </div>
            <span className="text-lg font-semibold text-white">Chit Fund Manager</span>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 text-sm text-blue-300">
              <div className="w-6 h-6 bg-blue-600/30 rounded-full flex items-center justify-center">
                <span className="text-xs text-blue-200 font-medium">
                  {user?.displayName?.charAt(0)?.toUpperCase() ?? "A"}
                </span>
              </div>
              <span className="hidden sm:inline">{user?.displayName ?? "Admin"}</span>
            </div>
            <button
              onClick={logout}
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-white/60 hover:text-white hover:bg-white/10 transition-all"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </div>

      {/* Title */}
      <div className="max-w-7xl mx-auto px-6 pt-12 pb-8">
        <h1 className="text-3xl font-bold text-white tracking-tight">My Chit Funds</h1>
        <p className="text-blue-300 mt-2 text-sm">Select a chit fund to open its dashboard</p>
      </div>

      {/* Migration Banner */}
      {hasLegacyData && (
        <div className="max-w-7xl mx-auto px-6 pb-6">
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-semibold text-amber-200">Legacy Data Detected</h3>
                <p className="text-amber-300/70 text-sm mt-1">
                  We found existing chit fund data in the old format. Migrate it to the new multi-chit format to continue managing it.
                </p>
                <button
                  onClick={handleMigrate}
                  disabled={migrating}
                  className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 text-white font-semibold text-sm hover:from-amber-700 hover:to-orange-700 transition-all disabled:opacity-50"
                >
                  {migrating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Migrating...
                    </>
                  ) : (
                    "Migrate to New Format"
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Card Grid */}
      <div className="max-w-7xl mx-auto px-6 pb-16">
        {loadingSummaries && state.chits.length > 0 ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 text-blue-400 animate-spin" />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {/* Existing Chit Cards */}
            {state.chits.map((chit) => {
              const summary = summaries[chit.id];
              return (
                <ChitCard
                  key={chit.id}
                  chit={chit}
                  memberCount={summary?.memberCount ?? chit.memberCount}
                  totalCollected={summary?.totalCollected ?? chit.totalCollected}
                  onOpen={() => handleOpenChit(chit.id)}
                  onDelete={() => setDeleteConfirmId(chit.id)}
                />
              );
            })}

            {/* New Chit Card */}
            <button
              onClick={() => setShowNewChit(true)}
              className="group relative h-[220px] rounded-2xl border-2 border-dashed border-white/20 bg-white/5 hover:bg-white/10 hover:border-blue-500/50 transition-all duration-300 flex flex-col items-center justify-center gap-3"
            >
              <div className="w-14 h-14 rounded-xl bg-blue-600/20 group-hover:bg-blue-600/30 flex items-center justify-center transition-all">
                <Plus className="w-7 h-7 text-blue-400 group-hover:text-blue-300 transition-colors" />
              </div>
              <span className="text-lg font-semibold text-white/60 group-hover:text-white/90 transition-colors">
                New Chit
              </span>
              <span className="text-xs text-blue-400/60 group-hover:text-blue-400 transition-colors">
                Create a new chit fund
              </span>
            </button>
          </div>
        )}

        {/* Empty State */}
        {!loadingSummaries && state.chits.length === 0 && (
          <div className="text-center py-20">
            <div className="w-20 h-20 mx-auto bg-white/5 rounded-2xl flex items-center justify-center mb-6">
              <Coins className="w-10 h-10 text-white/30" />
            </div>
            <h2 className="text-xl font-semibold text-white/70 mb-2">No chit funds yet</h2>
            <p className="text-blue-300/60 text-sm mb-8 max-w-md mx-auto">
              Create your first chit fund to start managing members, payments, and distributions.
            </p>
            <button
              onClick={() => setShowNewChit(true)}
              className="inline-flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-semibold rounded-xl hover:from-blue-700 hover:to-indigo-700 transition-all shadow-lg hover:shadow-xl"
            >
              <Plus className="w-5 h-5" />
              Create Your First Chit
            </button>
          </div>
        )}
      </div>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteConfirmId} onOpenChange={(open) => !open && setDeleteConfirmId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Chit Fund?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete this chit fund and all its members, payments, and distributions. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteChit}
              disabled={deleting}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              {deleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <NewChitDialog open={showNewChit} onOpenChange={setShowNewChit} />
    </div>
  );
}

function ChitCard({
  chit,
  memberCount,
  totalCollected,
  onOpen,
  onDelete,
}: {
  chit: Chit;
  memberCount: number;
  totalCollected: number;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const createdYear = chit.createdDate ? new Date(chit.createdDate).getFullYear() : "-";

  return (
    <div className="group relative rounded-2xl border border-white/10 bg-white/5 hover:bg-white/10 transition-all duration-300 overflow-hidden">
      {/* Delete button - visible on hover */}
      <button
        onClick={(e) => { e.stopPropagation(); onDelete(); }}
        className="absolute top-3 right-3 z-10 w-8 h-8 rounded-lg bg-red-500/80 hover:bg-red-500 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
        title="Delete chit fund"
      >
        <Trash2 className="w-4 h-4 text-white" />
      </button>

      <div className="p-6 space-y-4">
        {/* Top section */}
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-white group-hover:text-blue-300 transition-colors">
              {chit.name}
            </h3>
            <p className="text-xs text-blue-400/70 mt-1">{createdYear}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600/30 to-indigo-600/30 flex items-center justify-center">
            <Coins className="w-5 h-5 text-white/70" />
          </div>
        </div>

        {/* Stats */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-blue-300/70 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              Members
            </span>
            <span className="text-white font-semibold">{memberCount}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-blue-300/70 flex items-center gap-1.5">
              <IndianRupee className="w-3.5 h-3.5" />
              Collected
            </span>
            <span className="text-white font-semibold">{formatINR(totalCollected)}</span>
          </div>
        </div>

        {/* Open Button */}
        <button
          onClick={onOpen}
          className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm font-semibold hover:from-blue-700 hover:to-indigo-700 transition-all shadow-lg hover:shadow-xl"
        >
          Open
        </button>
      </div>
    </div>
  );
}
