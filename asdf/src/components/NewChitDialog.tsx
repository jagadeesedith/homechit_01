import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useChitFund } from "@/context/ChitFundContext";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Coins, Loader2 } from "lucide-react";
import { toast } from "sonner";

interface NewChitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NewChitDialog({ open, onOpenChange }: NewChitDialogProps) {
  const navigate = useNavigate();
  const { createChit, setCurrentChit } = useChitFund();
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [monthlyAmount, setMonthlyAmount] = useState(2000);
  const [durationMonths, setDurationMonths] = useState(36);
  const [totalMembers, setTotalMembers] = useState(72);
  const [startMonth, setStartMonth] = useState(new Date().getMonth() + 1);
  const [startYear, setStartYear] = useState(new Date().getFullYear());
  const [interestRate, setInterestRate] = useState(2);

  const handleCreate = async () => {
    if (!name.trim()) {
      toast.error("Please enter a chit fund name");
      return;
    }

    setLoading(true);
    try {
      const chitId = await createChit(name.trim(), {
        firstMonthAmount: monthlyAmount,
        monthlyAmount,
        interestRate,
        durationMonths,
        totalMembers,
        startMonth,
        startYear,
      });

      toast.success(`Chit fund "${name.trim()}" created`);
      onOpenChange(false);
      setCurrentChit(chitId);
      navigate(`/chit/${chitId}/dashboard`);

      // Reset form
      setName("");
    } catch (error) {
      toast.error("Failed to create chit fund");
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <div className="w-8 h-8 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-lg flex items-center justify-center">
              <Coins className="w-4 h-4 text-white" />
            </div>
            Create New Chit Fund
          </DialogTitle>
          <DialogDescription>
            Set up the parameters for your new chit fund.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="chit-name">Chit Fund Name</Label>
            <Input
              id="chit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Chit 2025, Family Fund, etc."
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="monthly">Monthly Amount (₹)</Label>
              <Input
                id="monthly"
                type="number"
                value={monthlyAmount}
                onChange={(e) => setMonthlyAmount(Number(e.target.value))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="duration">Duration (months)</Label>
              <Input
                id="duration"
                type="number"
                value={durationMonths}
                onChange={(e) => setDurationMonths(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="members">Total Members</Label>
              <Input
                id="members"
                type="number"
                value={totalMembers}
                onChange={(e) => setTotalMembers(Number(e.target.value))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="interest">Interest Rate (%)</Label>
              <Input
                id="interest"
                type="number"
                step="0.1"
                value={interestRate}
                onChange={(e) => setInterestRate(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="startMonth">Start Month</Label>
              <select
                id="startMonth"
                value={startMonth}
                onChange={(e) => setStartMonth(Number(e.target.value))}
                className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((m, i) => (
                  <option key={i} value={i + 1}>{m}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="startYear">Start Year</Label>
              <Input
                id="startYear"
                type="number"
                value={startYear}
                onChange={(e) => setStartYear(Number(e.target.value))}
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Creating...
              </>
            ) : (
              "Create Chit Fund"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
