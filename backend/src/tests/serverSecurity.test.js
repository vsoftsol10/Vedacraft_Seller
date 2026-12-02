import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";
import { apiNotFound, apiRateLimiter, errorHandler, securityHeaders } from "../middlewares/serverSecurity.js";

describe("Server Security & Error Handling", () => {
  const createTestServer = () => {
    const app = express();
    app.disable("x-powered-by");
    app.use(securityHeaders);
    app.use("/api", apiRateLimiter);

    app.get("/api/ok", (_req, res) => res.json({ success: true }));
    app.get("/api/unhandled-error", () => {
      throw new Error("relation \"secret_table\" does not exist");
    });
    app.get("/api/client-error", () => {
      throw Object.assign(new Error("Invalid product filter."), { status: 400 });
    });
    app.get("/api/product-dup", () => {
      throw Object.assign(new Error("duplicate key value violates unique constraint \"seller_products_sku_key\""), { code: "23505" });
    });
    app.get("/api/other-dup", () => {
      throw Object.assign(new Error("duplicate key value violates unique constraint \"offers_name_key\""), { code: "23505" });
    });
    app.get("/api/multer-size", () => {
      throw Object.assign(new Error("File too large"), { name: "MulterError", code: "LIMIT_FILE_SIZE" });
    });

    app.use("/api", apiNotFound);
    app.use(errorHandler);
    return app;
  };

  it("applies security headers and disables x-powered-by", async () => {
    const app = createTestServer();
    const res = await request(app).get("/api/ok");

    expect(res.status).toBe(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(res.headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
    expect(res.headers["ratelimit"]).toBeDefined();
  });

  it("returns JSON 404 for unknown /api routes", async () => {
    const app = createTestServer();
    const res = await request(app).get("/api/does-not-exist");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: "Not found" });
  });

  it("masks unexpected 500 error messages from clients", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = createTestServer();
    const res = await request(app).get("/api/unhandled-error");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, message: "Something went wrong" });
  });

  it("preserves explicit 4xx error messages", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = createTestServer();
    const res = await request(app).get("/api/client-error");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, message: "Invalid product filter." });
  });

  it("distinguishes product SKU/ID 23505 conflicts from other 23505 conflicts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = createTestServer();

    const prodRes = await request(app).get("/api/product-dup");
    expect(prodRes.status).toBe(409);
    expect(prodRes.body.message).toBe("Duplicate SKU or Product ID");

    const otherRes = await request(app).get("/api/other-dup");
    expect(otherRes.status).toBe(409);
    expect(otherRes.body.message).toBe("A conflicting record already exists.");
  });

  it("maps MulterError file size failures to 400", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = createTestServer();
    const res = await request(app).get("/api/multer-size");

    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Uploaded file exceeds size limit.");
  });
});
