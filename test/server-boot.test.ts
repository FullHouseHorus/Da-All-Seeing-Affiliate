/**
 * Server boot smoke test: the app builds, listens, and answers /health
 * without a database connection. (startServer itself still needs MongoDB
 * to run the full server — this test covers the HTTP layer only.)
 */
import { once } from "node:events";
import { app } from "../src/index";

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

describe("server boot", () => {
  test("GET /health returns ok", async () => {
    const server = app.listen(0);
    await once(server, "listening");
    try {
      const baseUrl = `http://127.0.0.1:${server.address().port}`;
      const res = await fetch(`${baseUrl}/health`);
      expect(res.status).toBe(200);
      expect((await res.json()).status).toBe("ok");
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error: any) => (error ? reject(error) : resolve()))
      );
    }
  });

  test("sale webhook answers 503 when no secret is configured", async () => {
    delete process.env.SALE_WEBHOOK_SECRET;
    const server = app.listen(0);
    await once(server, "listening");
    try {
      const baseUrl = `http://127.0.0.1:${server.address().port}`;
      const res = await fetch(`${baseUrl}/api/webhooks/sale`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shortCode: "ABC123", saleAmount: 100 }),
      });
      expect(res.status).toBe(503);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error: any) => (error ? reject(error) : resolve()))
      );
    }
  });
});
