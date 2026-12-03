import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../config/supabase.js", () => ({
  supabase: {
    from: vi.fn(),
  },
}));

import { supabase } from "../config/supabase.js";
import offerRoutes from "../routes/offerRoutes.js";
import { makeToken } from "./helpers/testApp.js";

const buildOffersApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/offers", offerRoutes);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({
      success: false,
      message: error.message || "Something went wrong",
    });
  });
  return app;
};

const chainable = (result) => {
  const chain = {
    select: vi.fn(() => chain),
    update: vi.fn(() => chain),
    delete: vi.fn(() => chain),
    insert: vi.fn(() => Promise.resolve(result)),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    order: vi.fn(() => chain),
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    single: vi.fn(() => Promise.resolve(result)),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
};

describe("Offers Update API (PUT /api/offers/:id)", () => {
  const app = buildOffersApp();
  const sellerId = "seller-uuid-001";
  const offerId = "offer-uuid-001";
  const productA = "prod-uuid-a";
  const productB = "prod-uuid-b";
  const productC = "prod-uuid-c";

  const existingOffer = {
    id: offerId,
    seller_id: sellerId,
    offer_name: "Festive Sale",
    offer_description: "Old description",
    discount_type: "percentage",
    discount_value: 10,
    scope: "select_products",
    start_date: "2026-12-01T00:00:00.000Z",
    end_date: "2026-12-31T23:59:59.000Z",
    is_active: true,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires seller authentication", async () => {
    const res = await request(app).put(`/api/offers/${offerId}`).send({});
    expect(res.status).toBe(401);
  });

  it("returns 404 when offer does not exist or belongs to another seller", async () => {
    supabase.from.mockImplementation(() => chainable({ data: null, error: null }));

    const res = await request(app)
      .put(`/api/offers/${offerId}`)
      .set("Authorization", makeToken({ application_id: sellerId }))
      .send({ offerName: "Updated" });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Offer not found");
  });

  it("updates offer details, discount, and adds newly created Product C while removing Product B", async () => {
    const insertedRows = [];
    const updatedRow = {
      ...existingOffer,
      offer_name: "Winter Sale",
      offer_description: "Updated description",
      discount_type: "fixed",
      discount_value: 150,
    };

    let offersCallCount = 0;
    let offerProductsCallCount = 0;

    supabase.from.mockImplementation((table) => {
      if (table === "offers") {
        offersCallCount += 1;
        if (offersCallCount === 1) return chainable({ data: existingOffer, error: null });
        if (offersCallCount === 2) return chainable({ data: [existingOffer], error: null });
        return chainable({ data: updatedRow, error: null });
      }
      if (table === "offer_products") {
        offerProductsCallCount += 1;
        if (offerProductsCallCount === 1) {
          return chainable({
            data: [
              { offer_id: offerId, product_id: productA },
              { offer_id: offerId, product_id: productB },
            ],
            error: null,
          });
        }
        if (offerProductsCallCount === 2) {
          return chainable({ data: null, error: null });
        }
        return {
          insert: vi.fn((rows) => {
            insertedRows.push(...rows);
            return Promise.resolve({ error: null });
          }),
        };
      }
      if (table === "seller_products") {
        return chainable({ data: [{ id: productA }, { id: productC }], error: null });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await request(app)
      .put(`/api/offers/${offerId}`)
      .set("Authorization", makeToken({ application_id: sellerId }))
      .send({
        offerName: "Winter Sale",
        description: "Updated description",
        discountType: "fixed",
        discountValue: 150,
        scope: "select_products",
        productIds: [productA, productC],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.offerName).toBe("Winter Sale");
    expect(res.body.data.discountType).toBe("fixed");
    expect(res.body.data.discountValue).toBe(150);
    expect(res.body.data.productIds).toEqual([productA, productC]);
    expect(insertedRows).toEqual([
      { offer_id: offerId, product_id: productA },
      { offer_id: offerId, product_id: productC },
    ]);
  });

  it("rejects products not owned by the authenticated seller", async () => {
    supabase.from.mockImplementation((table) => {
      if (table === "offers") return chainable({ data: existingOffer, error: null });
      if (table === "offer_products") {
        return chainable({ data: [{ offer_id: offerId, product_id: productA }], error: null });
      }
      if (table === "seller_products") {
        return chainable({ data: [{ id: productA }], error: null });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await request(app)
      .put(`/api/offers/${offerId}`)
      .set("Authorization", makeToken({ application_id: sellerId }))
      .send({
        scope: "select_products",
        productIds: [productA, "foreign-product-id"],
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("do not belong to your seller account");
  });

  it("rejects adding a product that is already in another active offer", async () => {
    const otherActiveOffer = {
      id: "other-offer-uuid",
      scope: "select_products",
      is_active: true,
      end_date: "2026-12-31T23:59:59.000Z",
    };
    let offersCallCount = 0;
    let offerProductsCallCount = 0;

    supabase.from.mockImplementation((table) => {
      if (table === "offers") {
        offersCallCount += 1;
        if (offersCallCount === 1) return chainable({ data: existingOffer, error: null });
        return chainable({ data: [existingOffer, otherActiveOffer], error: null });
      }
      if (table === "seller_products") {
        return chainable({ data: [{ id: productA }, { id: productC }], error: null });
      }
      if (table === "offer_products") {
        offerProductsCallCount += 1;
        if (offerProductsCallCount === 1) {
          return chainable({ data: [{ offer_id: offerId, product_id: productA }], error: null });
        }
        return chainable({ data: [{ product_id: productC }], error: null });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await request(app)
      .put(`/api/offers/${offerId}`)
      .set("Authorization", makeToken({ application_id: sellerId }))
      .send({
        scope: "select_products",
        productIds: [productA, productC],
      });

    expect(res.status).toBe(409);
    expect(res.body.message).toContain("already in another active offer");
  });
});
