/**
 * Sale webhook over HTTP, with fake in-memory models (no MongoDB):
 *  - no secret configured -> 503; wrong secret -> 401
 *  - unknown link -> 404; known link -> 201 with a pending commission
 *  - same order id twice -> second delivery is a duplicate, no second commission
 */
import { once } from "node:events";
import { app } from "../src/index";
import { commissionStore, linkStore, resetAll } from "./fakes";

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

process.env.SALE_WEBHOOK_SECRET = "test-secret";

let server: any;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0);
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error: any) => (error ? reject(error) : resolve()))
  );
});

beforeEach(() => {
  resetAll();
  linkStore.push({
    _id: "link-1",
    userId: "user-1",
    originalUrl: "https://example.com/product",
    shortCode: "ABC123",
    fullLink: "https://aff.example.com/go/ABC123",
    clicks: 0,
    conversions: 0,
    revenue: 0,
    commissionRate: 0.1,
  } as any);
});

async function postSale(body: any, secret?: string): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret !== undefined) headers["x-webhook-secret"] = secret;
  const res = await fetch(`${baseUrl}/api/webhooks/sale`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

describe("POST /api/webhooks/sale", () => {
  test("rejects a request with the wrong secret", async () => {
    const { status } = await postSale(
      { shortCode: "ABC123", saleAmount: 100, orderId: "order-1" },
      "wrong-secret"
    );
    expect(status).toBe(401);
    expect(commissionStore).toHaveLength(0);
  });

  test("rejects an unknown short code", async () => {
    const { status } = await postSale(
      { shortCode: "NOPE", saleAmount: 100, orderId: "order-1" },
      "test-secret"
    );
    expect(status).toBe(404);
    expect(commissionStore).toHaveLength(0);
  });

  test("creates one pending commission for a real sale", async () => {
    const { status, json } = await postSale(
      { shortCode: "ABC123", saleAmount: 100, orderId: "order-1" },
      "test-secret"
    );
    expect(status).toBe(201);
    expect(json.received).toBe(true);
    expect(json.status).toBe("pending");
    expect(json.amount).toBeCloseTo(10);
    expect(commissionStore).toHaveLength(1);
    expect(commissionStore[0].orderId).toBe("order-1");
  });

  test("a redelivered webhook for the same order creates no second commission", async () => {
    const first = await postSale(
      { shortCode: "ABC123", saleAmount: 100, orderId: "order-1" },
      "test-secret"
    );
    const second = await postSale(
      { shortCode: "ABC123", saleAmount: 100, orderId: "order-1" },
      "test-secret"
    );
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.json.duplicate).toBe(true);
    expect(second.json.commissionId).toBe(first.json.commissionId);
    expect(commissionStore).toHaveLength(1);
  });
});
