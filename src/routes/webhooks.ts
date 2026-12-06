import express, { Request, Response } from "express";
import AffiliateLinkModel from "../models/AffiliateLink";
import CommissionModel from "../models/Commission";
import { CommissionService } from "../services/CommissionService";

const router = express.Router();

/**
 * Sale webhook — the only path that creates a commission from a real sale.
 *
 * A seller (or the store's own checkout) POSTs here when an order paid
 * through an affiliate link completes. The webhook resolves the link,
 * creates a "pending" commission via CommissionService.createCommission,
 * and returns the commission id. It never marks anything "paid" — payout
 * happens later through the manual Cash App flow in PaymentService.
 *
 * Authentication: shared secret. Send it as the `x-webhook-secret` header;
 * it must match SALE_WEBHOOK_SECRET. If the secret is not configured the
 * endpoint answers 503 (fail closed — an open webhook would let anyone
 * mint commissions).
 *
 * Body:
 *   { shortCode?: string, affiliateLinkId?: string, saleAmount: number,
 *     orderId?: string, commissionRate?: number }
 * One of shortCode / affiliateLinkId is required. orderId makes delivery
 * idempotent: a redelivered webhook for the same order returns the
 * original commission instead of creating a second one.
 */
router.post("/sale", async (req: Request, res: Response) => {
  try {
    const secret = process.env.SALE_WEBHOOK_SECRET;
    if (!secret) {
      return res.status(503).json({ error: "Sale webhook is not configured." });
    }
    if (req.get("x-webhook-secret") !== secret) {
      return res.status(401).json({ error: "Invalid webhook secret." });
    }

    const { shortCode, affiliateLinkId, saleAmount, orderId, commissionRate } =
      req.body || {};
    if (typeof saleAmount !== "number" || !(saleAmount > 0)) {
      return res.status(400).json({ error: "saleAmount must be a positive number." });
    }
    if (!shortCode && !affiliateLinkId) {
      return res
        .status(400)
        .json({ error: "shortCode or affiliateLinkId is required." });
    }

    const link = shortCode
      ? await AffiliateLinkModel.findOne({ shortCode })
      : await AffiliateLinkModel.findById(affiliateLinkId);
    if (!link) {
      return res.status(404).json({ error: "Affiliate link not found." });
    }

    const rate =
      typeof commissionRate === "number" && commissionRate > 0 && commissionRate <= 1
        ? commissionRate
        : link.commissionRate || 0.1;

    const cleanOrderId =
      typeof orderId === "string" && orderId ? orderId : undefined;

    // Idempotent redelivery: the same order id never creates a second commission.
    if (cleanOrderId) {
      const existing = await CommissionModel.findOne({ orderId: cleanOrderId });
      if (existing) {
        return res.status(201).json({
          received: true,
          duplicate: true,
          commissionId: String((existing as any)._id || ""),
          amount: (existing as any).amount,
          status: (existing as any).status,
        });
      }
    }

    const commission = await CommissionService.createCommission(
      link.userId,
      String(link._id),
      saleAmount,
      rate,
      cleanOrderId
    );
    if (!commission) {
      return res.status(500).json({ error: "Failed to create commission." });
    }

    return res.status(201).json({
      received: true,
      commissionId: String((commission as any)._id || ""),
      amount: (commission as any).amount,
      status: (commission as any).status,
    });
  } catch (error) {
    console.error("Sale webhook error:", error);
    return res.status(500).json({ error: "Sale webhook failed." });
  }
});

export default router;
