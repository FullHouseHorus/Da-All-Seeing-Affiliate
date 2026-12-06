import express, { Request, Response } from "express";
import { authMiddleware, AuthRequest } from "../middleware/auth";
import { CommissionService } from "../services/CommissionService";
import { PaymentService } from "../services/PaymentService";
import UserModel from "../models/User";

const router = express.Router();

/**
 * Get earnings summary
 */
router.get(
  "/earnings",
  authMiddleware,
  async (req: AuthRequest, res: Response) => {
    try {
      const earnings = await CommissionService.calculateUserEarnings(
        req.userId || ""
      );

      res.json({
        earnings,
      });
    } catch (error) {
      console.error("Earnings error:", error);
      res.status(500).json({ error: "Failed to fetch earnings" });
    }
  }
);

/**
 * Get commission history
 */
router.get(
  "/history",
  authMiddleware,
  async (req: AuthRequest, res: Response) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
      const offset = parseInt(req.query.offset as string) || 0;

      const history = await CommissionService.getCommissionHistory(
        req.userId || "",
        limit,
        offset
      );

      res.json({
        commissions: history,
        count: history.length,
      });
    } catch (error) {
      console.error("History error:", error);
      res.status(500).json({ error: "Failed to fetch commission history" });
    }
  }
);

/**
 * Get pending payments
 */
router.get(
  "/pending",
  authMiddleware,
  async (req: AuthRequest, res: Response) => {
    try {
      const pending = await CommissionService.getPendingPayments(
        req.userId || ""
      );

      const totalAmount = pending.reduce((sum, c) => sum + c.amount, 0);

      res.json({
        pendingPayments: pending,
        totalAmount,
      });
    } catch (error) {
      console.error("Pending error:", error);
      res.status(500).json({ error: "Failed to fetch pending payments" });
    }
  }
);

/**
 * Request a payout — manual Cash App only.
 *
 * Approves the caller's pending commissions and returns the Cash App
 * instructions (amount + $cashtag). NOTHING is paid by this step: the
 * commissions move to "approved" and stay there until someone confirms
 * the Cash App payment with its receipt id via POST /payout/confirm.
 * There is no automated payout — no API can push money to a $cashtag.
 */
router.post(
  "/payout",
  authMiddleware,
  async (req: AuthRequest, res: Response) => {
    try {
      const { amount } = req.body;

      const user = await UserModel.findById(req.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      if (!user.cashAppTag) {
        return res.status(400).json({
          error: "No Cash App tag configured. Please update your payment methods.",
        });
      }

      const result = await PaymentService.requestManualPayout({
        userId: req.userId || "",
        cashAppTag: user.cashAppTag,
        amount: typeof amount === "number" ? amount : undefined,
      });
      if (!result.success || !result.payout) {
        return res.status(400).json({ error: result.error || "Payout request failed." });
      }

      res.json({
        message: "Payout requested — NOT paid yet. Send the money in Cash App, then confirm it.",
        payout: result.payout,
      });
    } catch (error) {
      console.error("Payout error:", error);
      res.status(500).json({ error: "Failed to request payout" });
    }
  }
);

/**
 * Confirm a payout AFTER the Cash App payment was actually sent.
 * Body: { commissionIds: string[], transactionId: string }.
 * transactionId is the Cash App receipt/transaction id — required. Only
 * commissions in "approved" status for this user are marked "paid", and
 * only if every listed id qualifies; otherwise nothing is marked paid.
 */
router.post(
  "/payout/confirm",
  authMiddleware,
  async (req: AuthRequest, res: Response) => {
    try {
      const { commissionIds, transactionId } = req.body;
      const result = await PaymentService.confirmManualPayout(
        req.userId || "",
        commissionIds,
        transactionId,
        req.userId || ""
      );
      if (!result.success) {
        return res.status(400).json({ error: result.error });
      }
      res.json({
        message: "Payout confirmed.",
        paidCount: result.paidCount,
        transactionId,
      });
    } catch (error) {
      console.error("Payout confirm error:", error);
      res.status(500).json({ error: "Failed to confirm payout" });
    }
  }
);

/**
 * Check payout status — looks up commissions by their Cash App
 * transaction id. Manual payouts have no payment-intent to query; the
 * commission records are the source of truth.
 */
router.get(
  "/payout/:transactionId",
  authMiddleware,
  async (req: AuthRequest, res: Response) => {
    try {
      const commissions = await PaymentService.getPayoutByTransactionId(
        req.params.transactionId
      );
      if (commissions.length === 0) {
        return res.status(404).json({ error: "No payout found for that transaction id." });
      }
      res.json({
        transactionId: req.params.transactionId,
        status: "paid",
        paidCount: commissions.length,
        totalAmount: commissions.reduce((sum, c) => sum + c.amount, 0),
      });
    } catch (error) {
      console.error("Status check error:", error);
      res.status(500).json({ error: "Failed to check payout status" });
    }
  }
);

export default router;
