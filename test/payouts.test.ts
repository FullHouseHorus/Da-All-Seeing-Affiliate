/**
 * Payout rules, proved with fake in-memory models (no MongoDB):
 *  - requesting a payout approves commissions but NEVER marks them paid
 *  - confirming without a Cash App receipt id marks nothing paid
 *  - confirming with a receipt id marks ONLY the listed approved
 *    commissions paid, and stores the receipt id on each
 *  - a pending (never approved) commission can never become paid
 *  - the sale webhook creates a commission once per order id
 */
import { CommissionService } from "../src/services/CommissionService";
import { PaymentService } from "../src/services/PaymentService";
import {
  commissionStore,
  linkStore,
  resetAll,
} from "./fakes";

jest.mock("../src/models/Commission", () => {
  const fakes = require("./fakes");
  return { __esModule: true, default: fakes.makeModel(fakes.commissionStore) };
});
jest.mock("../src/models/AffiliateLink", () => {
  const fakes = require("./fakes");
  return { __esModule: true, default: fakes.makeModel(fakes.linkStore) };
});
jest.mock("../src/models/User", () => {
  const fakes = require("./fakes");
  return { __esModule: true, default: fakes.makeModel(fakes.userStore) };
});
jest.mock("../src/models/Referral", () => {
  const fakes = require("./fakes");
  return { __esModule: true, default: fakes.makeModel(fakes.referralStore) };
});

const USER = "user-1";
const LINK = "link-1";

function seedLink(): void {
  linkStore.push({
    _id: LINK,
    userId: USER,
    originalUrl: "https://example.com/product",
    shortCode: "ABC123",
    fullLink: "https://aff.example.com/go/ABC123",
    clicks: 0,
    conversions: 0,
    revenue: 0,
    commissionRate: 0.1,
  } as any);
}

async function seedPending(amounts: number[]): Promise<string[]> {
  const ids: string[] = [];
  for (const amount of amounts) {
    const c = await CommissionService.createCommission(USER, LINK, amount * 10, 0.1);
    ids.push(String((c as any)._id));
  }
  return ids;
}

describe("manual Cash App payouts", () => {
  beforeEach(() => {
    resetAll();
    seedLink();
  });

  test("requesting a payout approves commissions but marks nothing paid", async () => {
    const ids = await seedPending([5, 10]); // $5.00 + $10.00 pending
    const result = await PaymentService.requestManualPayout({
      userId: USER,
      cashAppTag: "handtohandblackpower",
    });

    expect(result.success).toBe(true);
    expect(result.payout?.status).toBe("awaiting_manual_payment");
    expect(result.payout?.amount).toBeCloseTo(15);
    expect(result.payout?.destination).toBe("handtohandblackpower");
    expect(result.payout?.commissionIds.sort()).toEqual(ids.sort());

    // Approved — and nothing is paid.
    const paid = commissionStore.filter((c) => c.status === "paid");
    expect(paid).toHaveLength(0);
    expect(commissionStore.every((c) => c.status === "approved")).toBe(true);
  });

  test("confirming without a receipt id marks nothing paid", async () => {
    const ids = await seedPending([10]);
    await PaymentService.requestManualPayout({ userId: USER, cashAppTag: "handtohandblackpower" });

    const result = await PaymentService.confirmManualPayout(USER, ids, "", USER);
    expect(result.success).toBe(false);
    expect(commissionStore.every((c) => c.status !== "paid")).toBe(true);
  });

  test("confirming with a receipt id pays ONLY the listed approved commissions", async () => {
    const [first, second] = await seedPending([10, 20]);
    await PaymentService.requestManualPayout({ userId: USER, cashAppTag: "handtohandblackpower" });

    const result = await PaymentService.confirmManualPayout(
      USER,
      [first],
      "CA-RECEIPT-123",
      "admin-1"
    );
    expect(result.success).toBe(true);
    expect(result.paidCount).toBe(1);

    const paidOne = commissionStore.find((c) => c._id === first);
    expect(paidOne?.status).toBe("paid");
    expect(paidOne?.transactionId).toBe("CA-RECEIPT-123");
    expect(paidOne?.paidAt).toBeTruthy();

    const stillApproved = commissionStore.find((c) => c._id === second);
    expect(stillApproved?.status).toBe("approved");
  });

  test("a pending commission can never jump straight to paid", async () => {
    const ids = await seedPending([10]);
    // No payout request: commissions are still "pending".
    const result = await PaymentService.confirmManualPayout(
      USER,
      ids,
      "CA-RECEIPT-999",
      "admin-1"
    );
    expect(result.success).toBe(false);
    expect(commissionStore[0].status).toBe("pending");
  });

  test("confirming another user's commissions marks nothing paid", async () => {
    const ids = await seedPending([10]);
    await PaymentService.requestManualPayout({ userId: USER, cashAppTag: "handtohandblackpower" });

    const result = await PaymentService.confirmManualPayout(
      "someone-else",
      ids,
      "CA-RECEIPT-123",
      "admin-1"
    );
    expect(result.success).toBe(false);
    expect(commissionStore.every((c) => c.status !== "paid")).toBe(true);
  });
});

describe("sale webhook commission creation", () => {
  beforeEach(() => {
    resetAll();
    seedLink();
  });

  test("createCommission creates one pending commission per order id", async () => {
    const first = await CommissionService.createCommission(USER, LINK, 100, 0.1, "order-1");
    const second = await CommissionService.createCommission(USER, LINK, 100, 0.1, "order-1");

    expect(commissionStore).toHaveLength(1);
    expect(String((first as any)._id)).toBe(String((second as any)._id));
    expect(commissionStore[0].status).toBe("pending");
    expect(commissionStore[0].amount).toBeCloseTo(10);
    expect(commissionStore[0].orderId).toBe("order-1");
  });
});
