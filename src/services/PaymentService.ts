import mongoose from "mongoose";
import CommissionModel from "../models/Commission";
import { CommissionService } from "./CommissionService";
import type { Commission } from "../types";

/**
 * Manual Cash App payouts.
 *
 * Rebuilt Nov 30, 2026. The old code in this file is deleted, not fixed:
 * it faked payouts three ways — a Square `createPayment` with a fabricated
 * `CASH_APP:<tag>` sourceId (Square has no API that pushes money to a
 * $cashtag, and createPayment charges money *in*), an Apple Pay path that
 * ignored its token, and a Stripe path that created an unconfirmed
 * PaymentIntent, returned success anyway, and then marked every pending
 * commission "paid" in MongoDB with no money moved.
 *
 * There is no API that pushes money to a Cash App $cashtag. Payouts here
 * work the way the Moonlight Mart store does: a human sends the money in
 * the Cash App app, then confirms it here with the Cash App receipt /
 * transaction id. The rules are hard-coded, not convention:
 *
 * 1. `requestManualPayout` approves pending commissions and returns the
 *    Cash App instructions. NOTHING is marked "paid" by this step.
 * 2. `confirmManualPayout` is the only path that flips a commission to
 *    "paid", and it requires a real Cash App transaction id plus the exact
 *    commission ids. It only touches commissions in "approved" status, and
 *    it marks nothing at all unless every listed commission qualifies
 *    (all-or-nothing).
 * 3. A commission in "pending" status can never become "paid" directly —
 *    it must go pending -> approved (payout requested) -> paid (confirmed).
 */
export interface ManualPayoutRequest {
  userId: string;
  cashAppTag: string;
  amount?: number;
}

export interface ManualPayoutInstructions {
  amount: number;
  method: "cashapp";
  destination: string;
  commissionIds: string[];
  status: "awaiting_manual_payment";
  instructions: string;
}

export class PaymentService {
  /**
   * Step 1 — request a payout. Approves the caller's pending commissions
   * (oldest first, up to `amount` when given) and returns exactly what a
   * human needs to send in Cash App. Commissions stay "approved", never
   * "paid", until step 2 confirms the money actually moved.
   */
  static async requestManualPayout(
    request: ManualPayoutRequest
  ): Promise<{ success: boolean; payout?: ManualPayoutInstructions; error?: string }> {
    if (!request.userId || !request.cashAppTag) {
      return { success: false, error: "User id and Cash App tag are required." };
    }

    const approval = await CommissionService.approveCommissionsForPayment(
      request.userId,
      request.amount
    );
    if (!approval.approved || approval.commissionIds.length === 0) {
      return { success: false, error: "No pending commissions to pay out." };
    }

    return {
      success: true,
      payout: {
        amount: approval.totalAmount,
        method: "cashapp",
        destination: request.cashAppTag,
        commissionIds: approval.commissionIds,
        status: "awaiting_manual_payment",
        instructions:
          `Send $${approval.totalAmount.toFixed(2)} to $${request.cashAppTag} in Cash App, ` +
          `then confirm the payout here with the Cash App receipt/transaction id. ` +
          `Nothing is marked paid until that confirmation.`,
      },
    };
  }

  /**
   * Step 2 — confirm a payout AFTER the Cash App payment was actually
   * sent. `transactionId` is the Cash App receipt/transaction id for the
   * payment — it is required, and it is stored on every commission it pays.
   * Only commissions in "approved" status for this user are touched, and
   * only if every listed id qualifies; otherwise nothing is marked paid.
   *
   * Call this only after verifying the payment in the Cash App app. There
   * is no automated check — this confirmation IS the record that money moved.
   */
  static async confirmManualPayout(
    userId: string,
    commissionIds: string[],
    transactionId: string,
    confirmedBy: string
  ): Promise<{ success: boolean; paidCount?: number; error?: string }> {
    if (!userId || !Array.isArray(commissionIds) || commissionIds.length === 0) {
      return { success: false, error: "At least one commission id is required." };
    }
    if (!transactionId || !transactionId.trim()) {
      return {
        success: false,
        error: "A Cash App receipt/transaction id is required — a payout is never marked paid without one.",
      };
    }
    if (!confirmedBy) {
      return { success: false, error: "The confirming user id is required." };
    }

    const cleanIds = [...new Set(commissionIds.map(String))];
    if (cleanIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
      return { success: false, error: "One or more commission ids are not valid." };
    }
    const qualifying = await CommissionModel.find({
      _id: { $in: cleanIds },
      userId,
      status: "approved",
    });
    if (qualifying.length !== cleanIds.length) {
      return {
        success: false,
        error:
          "Some commissions are not approved for payout (wrong user, wrong status, or unknown id). Nothing was marked paid.",
      };
    }

    await CommissionModel.updateMany(
      { _id: { $in: cleanIds }, userId, status: "approved" },
      {
        status: "paid",
        transactionId: transactionId.trim(),
        paidAt: new Date(),
      }
    );

    return { success: true, paidCount: cleanIds.length };
  }

  /**
   * Look up paid commissions by their Cash App transaction id. Manual
   * payouts have no payment-intent to query — the commission records
   * themselves are the source of truth.
   */
  static async getPayoutByTransactionId(transactionId: string): Promise<Commission[]> {
    if (!transactionId) return [];
    return CommissionModel.find({ transactionId }).sort({ createdAt: -1 });
  }
}
